import {
  GLSL3, HalfFloatType, LinearFilter, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial,
  RGBFormat, Scene, Vector4, WebGLRenderTarget, type BufferGeometry, type Texture, type WebGLRenderer,
} from 'three'
import shaders from '../data/jpExSceneBloomPrograms.json' with { type: 'json' }
import type { PostFrame } from './ExLighting'
import { gammaToLinear } from './ExFinalBloom'

type Pass = keyof typeof shaders
const vertexShader = `
precision highp float; in vec3 position; out highp vec2 v1; uniform vec4 inputRect;
void main(){v1=inputRect.xy+inputRect.zw*(position.xy*.5+.5);gl_Position=vec4(position,1.);}`

export class ExSceneBloom {
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera()
  private readonly materials = new Map<Pass, RawShaderMaterial>()
  private readonly down: WebGLRenderTarget[] = []
  private readonly up: WebGLRenderTarget[] = []
  private readonly mesh: Mesh<BufferGeometry, RawShaderMaterial>
  readonly tintIntensity = new Vector4()
  private readonly uniforms = {
    inputRect: { value: new Vector4(0, 0, 1, 1) },
    _GlobalMipBias: { value: new Vector4(0, 1, 0, 0) },
    _RTHandleScale: { value: new Vector4(1, 1, 1, 1) },
    _Params: { value: new Vector4() },
    _BlitTexture_TexelSize: { value: new Vector4() },
    _BlitTexture: { value: null as Texture | null },
    _SourceTexLowMip: { value: null as Texture | null },
  }

  constructor(geometry: BufferGeometry) {
    for (const pass of Object.keys(shaders) as Pass[]) {
      this.materials.set(pass, new RawShaderMaterial({
        name: pass, vertexShader, glslVersion: GLSL3, fragmentShader: shaders[pass], uniforms: this.uniforms,
        depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false,
      }))
    }
    this.mesh = new Mesh(geometry, this.materials.get('Bloom Prefilter')!)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  render(renderer: WebGLRenderer, source: WebGLRenderTarget, bloom: PostFrame[string] | undefined, crop?: Vector4) {
    this.tintIntensity.set(0, 0, 0, 0)
    if (!bloom || typeof bloom.intensity !== 'number' || bloom.intensity <= 0) return null
    const get = (key: string, fallback: number) => typeof bloom[key] === 'number' ? bloom[key] as number : fallback
    const tint = typeof bloom.tint === 'object' && bloom.tint ? bloom.tint : {}
    const r = gammaToLinear(tint.r ?? 1), g = gammaToLinear(tint.g ?? 1), b = gammaToLinear(tint.b ?? 1)
    const luma = .2126729 * r + .7151522 * g + .072175 * b
    if (luma > 0) this.tintIntensity.set(r / luma, g / luma, b / luma, bloom.intensity)
    else this.tintIntensity.set(1, 1, 1, bloom.intensity)
    const threshold = gammaToLinear(get('threshold', .9))
    this.uniforms._Params.value.set(.05 + .9 * get('scatter', .7), get('clamp', 65472), threshold, threshold * .5)
    // The JP default volume uses the half-resolution Gaussian chain, limited to six levels.
    // Use the whole camera frame for the blur pyramid. A preview panel can
    // expose only a small rectangle of the editor's extended camera image.
    const widthPx = crop ? source.width * crop.z : source.width
    const heightPx = crop ? source.height * crop.w : source.height
    const scale = crop ? Math.max(1, 720 / heightPx) : 1
    const limit = renderer.capabilities.maxTextureSize
    let width = Math.max(1, Math.min(limit, Math.floor(widthPx * scale / 2)))
    let height = Math.max(1, Math.min(limit, Math.floor(heightPx * scale / 2)))
    const levels = Math.max(1, Math.min(6, Math.floor(Math.log2(Math.max(width, height))) - 1))
    const level = (list: WebGLRenderTarget[], i: number) => {
      const target = list[i] ??= new WebGLRenderTarget(width, height, {
        format: RGBFormat, internalFormat: 'R11F_G11F_B10F', type: HalfFloatType, minFilter: LinearFilter,
        magFilter: LinearFilter, depthBuffer: false, stencilBuffer: false,
      })
      target.setSize(width, height)
      return target
    }
    const draw = (pass: Pass, input: WebGLRenderTarget, output: WebGLRenderTarget, low?: WebGLRenderTarget) => {
      if (crop && pass === 'Bloom Prefilter') this.uniforms.inputRect.value.copy(crop)
      else this.uniforms.inputRect.value.set(0, 0, 1, 1)
      this.uniforms._BlitTexture.value = input.texture
      this.uniforms._BlitTexture_TexelSize.value.set(1 / input.width, 1 / input.height, input.width, input.height)
      this.uniforms._SourceTexLowMip.value = low?.texture ?? null
      this.mesh.material = this.materials.get(pass)!
      this.mesh.material.uniformsNeedUpdate = true
      renderer.setRenderTarget(output)
      renderer.render(this.scene, this.camera)
    }
    let previous = level(this.down, 0)
    draw('Bloom Prefilter', source, previous)
    for (let i = 1; i < levels; i++) {
      width = Math.max(1, width >> 1)
      height = Math.max(1, height >> 1)
      const horizontal = level(this.up, i), vertical = level(this.down, i)
      draw('Bloom Blur Horizontal', previous, horizontal)
      draw('Bloom Blur Vertical', horizontal, vertical)
      previous = vertical
    }
    for (let i = levels - 2; i >= 0; i--) {
      const high = this.down[i]
      width = high.width
      height = high.height
      const dest = level(this.up, i)
      draw('Bloom Upsample', high, dest, previous)
      previous = dest
    }
    return previous.texture
  }

  dispose() {
    for (const target of [...this.down, ...this.up]) target?.dispose()
    for (const material of this.materials.values()) material.dispose()
  }
}
