import { fetchExAsset, loadExImage } from '../services/exAssetLoading'
import { jpAssets } from '../services/jpAssets'
import {
  BufferGeometry,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  RawShaderMaterial,
  Scene,
  Texture,
  TextureLoader,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three'
import { applyUnitySampler } from './ExUnityTexture'
import shaderIndex from '../data/jpExPostShaders.json' with { type: 'json' }
import type { PostClip, PostFrame } from './ExLighting'

type Family = keyof typeof shaderIndex
const index: Record<Family, Record<string, string>> = shaderIndex
const programs = new Map<string, string>()
const masks = new Map<string, Texture>()
const pending = new Map<string, Promise<void>>()
const base = jpAssets.camera
const families: Record<string, Family[]> = {
  mxBlur: ['KawaseFrag', 'GaussianFragH', 'GaussianFragV', 'RadialFrag'],
  mxGlitch: ['MXGlitch'],
  mxThreshold: ['MXUberPost'],
  mxInverse: ['MXUberPost'],
  mxVignette: ['MXUberPost'],
  mxChromatic: ['MXUberPost'],
}
function prepare(key: string, load: () => Promise<void>) {
  if (!pending.has(key))
    pending.set(
      key,
      load().catch((error) => {
        pending.delete(key)
        throw error
      }),
    )
  return pending.get(key)!
}
export async function loadMXPost(clips: PostClip[]) {
  const work = new Set<Promise<void>>()
  for (const clip of clips) {
    for (const family of families[clip.kind] ?? []) {
      for (const id of Object.values(index[family])) {
        work.add(
          prepare(id, async () => {
            const response = await fetchExAsset(base + 'post/' + id + '.frag')
            if (!response.ok) throw Error('effectLoadFailed')
            programs.set(id, await response.text())
          }),
        )
      }
    }
    const mask = clip.params.maskTexture?.sampler
    const maskKey = clip.params.maskTexture?.v
    if (mask?.file && typeof maskKey === 'string')
      work.add(
        prepare(maskKey, async () => {
          const texture = await loadExImage(new TextureLoader(), base + mask.file)
          texture.flipY = false
          await applyUnitySampler(texture, mask, base)
          masks.set(maskKey, texture)
        }),
      )
  }
  await Promise.all(work)
}
// Story volumes can be played before any EX shader pack is loaded.
const storyKawase = `
precision highp float;
uniform sampler2D stageImage, maskImage;
uniform vec4 stageCrop, _BlurParams;
in vec2 studioUV;
out vec4 outColor;
void main(){
  vec2 uv=(studioUV-stageCrop.xy)/stageCrop.zw;
  vec2 halfPixel=.5/vec2(textureSize(stageImage,0));
  vec2 lower=stageCrop.xy+halfPixel;
  vec2 edge=max(lower,stageCrop.xy+stageCrop.zw-halfPixel);
  vec2 d=vec2(_BlurParams.w)/vec2(textureSize(stageImage,0));
  vec4 base=texture(stageImage,studioUV);
  vec4 blur=(texture(stageImage,clamp(studioUV+d,lower,edge))+
             texture(stageImage,clamp(studioUV-d,lower,edge))+
             texture(stageImage,clamp(studioUV+vec2(d.x,-d.y),lower,edge))+
             texture(stageImage,clamp(studioUV+vec2(-d.x,d.y),lower,edge)))*.25;
  float mask=_BlurParams.z>0. ? smoothstep(.18,.67,length(uv-_BlurParams.xy)) : texture(maskImage,uv).r;
  outColor=any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))) ? base : mix(base,blur,mask);
}`
const vertexShader = `
precision highp float;
in vec3 position;
out highp vec2 studioUV;
void main(){studioUV=position.xy*.5+.5;gl_Position=vec4(position,1.);}`
const number = (values: PostFrame[string], field: string, fallback = 0) =>
  typeof values[field] === 'number' ? (values[field] as number) : fallback
const vector = (values: PostFrame[string], field: string) => {
  const v = values[field]
  return v && typeof v === 'object' ? v : {}
}
const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

export class ExMXPost {
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private mesh: Mesh<BufferGeometry, RawShaderMaterial | RawShaderMaterial[]>
  private materials = new Map<string, RawShaderMaterial>()
  private targets: WebGLRenderTarget[] = []
  private vectors = Object.fromEntries(
    [
      'stageCrop',
      '_Time',
      '_ScreenParams',
      '_GlobalMipBias',
      '_BlitTexture_TexelSize',
      '_BlurParams',
      '_BlurShakePower',
      '_BlurJitterParams',
      '_GlitchParamsA',
      '_GlitchParamsB',
      '_ThresholdParams',
      '_ThresholColorA',
      '_ThresholColorB',
      '_ChromaticAberrationParams',
      '_VignetteColor',
      '_VignetteParamsA',
      '_VignetteParamsB',
    ].map((name) => [name, { value: new Vector4() }]),
  ) as Record<string, { value: Vector4 }>
  private uniforms = {
    ...this.vectors,
    stageImage: { value: null as Texture | null },
    maskImage: { value: null as Texture | null },
  }
  constructor(geometry: BufferGeometry) {
    this.mesh = new Mesh<BufferGeometry, RawShaderMaterial | RawShaderMaterial[]>(geometry, [])
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }
  render(
    renderer: WebGLRenderer,
    input: WebGLRenderTarget,
    frame: PostFrame,
    crop: Vector4,
    time: number,
    storyMask?: Texture,
  ) {
    const u = this.vectors
    const width = input.width * crop.z,
      height = input.height * crop.w
    u.stageCrop.value.copy(crop)
    u._Time.value.set(time / 20, time, 2 * time, 3 * time)
    u._GlobalMipBias.value.set(0, 1, 0, 0)
    u._ScreenParams.value.set(width, height, 1 + 1 / width, 1 + 1 / height)
    u._BlitTexture_TexelSize.value.set(1 / width, 1 / height, width, height)
    let source = input,
      next = 0
    const draw = (family: Family, keywords: string[]) => {
      const id = family === 'KawaseFrag' && frame.mxBlur?.storyBlur ? 'storyKawase' : index[family][keywords.sort().join(' ')]
      let material = this.materials.get(id)
      if (!material) {
        const fragmentShader = id === 'storyKawase' ? storyKawase : programs.get(id)
        if (!fragmentShader)
          throw Error('Missing JP post-processing shader ' + family + ' ' + keywords.join(' '))
        material = new RawShaderMaterial({
          glslVersion: GLSL3,
          vertexShader,
          fragmentShader,
          uniforms: this.uniforms,
          depthWrite: false,
          depthTest: false,
          blending: NoBlending,
        })
        this.materials.set(id, material)
      }
      const target = (this.targets[next] ??= new WebGLRenderTarget(input.width, input.height, {
        type: HalfFloatType,
        depthBuffer: false,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
      }))
      target.setSize(input.width, input.height)
      this.uniforms.stageImage.value = source.texture
      this.mesh.material = material
      material.uniformsNeedUpdate = true
      renderer.setRenderTarget(target)
      renderer.render(this.scene, this.camera)
      source = target
      next = 1 - next
    }
    const glitch = frame.mxGlitch ?? {},
      mode = number(glitch, 'mode')
    const displacement = number(glitch, 'displacement'),
      amount = number(glitch, 'amount')
    if (displacement > 0 && (!mode || amount > 0)) {
      u._GlitchParamsA.value.set(
        displacement,
        clamp01(number(glitch, 'threshold')),
        amount,
        number(glitch, 'noiseSpeed', 1),
      )
      u._GlitchParamsB.value.set(
        number(glitch, 'shakePower'),
        clamp01(number(glitch, 'activeRatio', 1)),
        0,
        0,
      )
      draw(
        'MXGlitch',
        mode
          ? ['_MX_POST_GLITCH_CHROMATIC_ABERRATION']
          : number(glitch, 'horizontalMode')
            ? []
            : ['_MX_POST_GLITCH_VERTICAL'],
      )
    }
    const blur = frame.mxBlur ?? {},
      power = number(blur, 'blurPower')
    if (power > 0) {
      const keys: string[] = []
      if (number(blur, 'mode')) {
        const center = vector(blur, 'center'),
          shake = number(blur, 'shakePower'),
          jitter = number(blur, 'jitterPower', 0.1)
        u._BlurParams.value.set(center.x ?? 0.5, center.y ?? 0.5, number(blur, 'startline'), power)
        u._BlurShakePower.value.set(shake, 0, 0, 0)
        u._BlurJitterParams.value.set(
          number(blur, 'jitterScale', 100),
          number(blur, 'jitterSharpness', 5),
          number(blur, 'jitterIntensity', 3),
          jitter,
        )
        if (number(blur, 'useShakeAnimation') && shake > 0) keys.push('_MX_POST_BLUR_DISTORION_ANIM')
        if (number(blur, 'useJitter') && jitter > 0) keys.push('_MX_POST_BLUR_RADIAL_HQ')
        draw('RadialFrag', keys)
      } else {
        this.uniforms.maskImage.value =
          storyMask ?? (typeof blur.maskTexture === 'string' ? (masks.get(blur.maskTexture) ?? null) : null)
        const center = vector(blur, 'center')
        u._BlurParams.value.set(center.x ?? .5, center.y ?? .5, blur.radialFallback ? 1 : 0, power)
        if (this.uniforms.maskImage.value) keys.push('_MX_POST_BLUR_USE_MASKTEX')
        if (number(blur, 'quality')) {
          draw('GaussianFragH', keys)
          draw('GaussianFragV', keys)
        } else draw('KawaseFrag', keys)
      }
    }
    const threshold = frame.mxThreshold ?? {},
      vignette = frame.mxVignette ?? {},
      chromatic = frame.mxChromatic ?? {}
    const vi = number(vignette, 'intensity'),
      ci = number(chromatic, 'intensity'),
      ti = number(threshold, 'intensity')
    const inverse = number(frame.mxInverse ?? {}, 'use')
    if (vi > 0 || ci > 0 || ti > 0 || inverse) {
      const keys: string[] = []
      const center = vector(vignette, 'center'),
        color = vector(vignette, 'color')
      const blend = vector(threshold, 'blend'),
        a = vector(threshold, 'colorA'),
        b = vector(threshold, 'colorB')
      const angle = (number(chromatic, 'direction') * Math.PI) / 180
      u._ChromaticAberrationParams.value.set(Math.cos(angle), Math.sin(angle), ci, 0)
      u._ThresholdParams.value.set(
        blend.x ?? number(threshold, 'min'),
        blend.y ?? number(threshold, 'max', 1),
        ti,
        0,
      )
      u._ThresholColorA.value.set(a.r ?? 1, a.g ?? 1, a.b ?? 1, a.a ?? 1)
      u._ThresholColorB.value.set(b.r ?? 0, b.g ?? 0, b.b ?? 0, b.a ?? 1)
      u._VignetteColor.value.set(color.r ?? 0, color.g ?? 0, color.b ?? 0, color.a ?? 1)
      u._VignetteParamsA.value.set(
        center.x ?? 0.5,
        center.y ?? 0.5,
        3 * vi,
        5 * number(vignette, 'smoothness', 0.2),
      )
      u._VignetteParamsB.value.set(number(vignette, 'rounded') ? width / height : 1, 0, 0, 0)
      if (inverse) keys.push('_USE_INVERSE')
      if (ti > 0) keys.push('_USE_THRESHOLD')
      if (ci > 0) {
        keys.push('_USE_CHROMATIC_ABERRATION')
        if (number(chromatic, 'mode')) keys.push('_CHROMATIC_ABERRATION_DIR')
      }
      if (vi > 0 && number(vignette, 'blend') === 1) keys.push('_VIGNETTE_ADDTIVE')
      if (vi > 0 && number(vignette, 'blend') === 2) keys.push('_VIGNETTE_ALPHABLEND')
      draw('MXUberPost', keys)
    }
    return source
  }
  dispose() {
    for (const target of this.targets) target.dispose()
    for (const material of this.materials.values()) material.dispose()
  }
}
