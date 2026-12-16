import {
  CustomBlending, OneFactor, OneMinusSrcAlphaFactor, GLSL3, HalfFloatType, LinearFilter, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial,
  Scene, Vector4, WebGLRenderTarget,
  type BufferGeometry, type Texture, type WebGLRenderer,
} from 'three'
import pipeline from '../data/jpExRenderPipeline.json' with { type: 'json' }

import shaders from '../data/jpExFinalBloomPrograms.json' with { type: 'json' }

const settings = pipeline.finalBloom
export function gammaToLinear(x: number) {
  if (x <= 0.04045) return x / 12.92
  return x < 1 ? ((x + 0.055) / 1.055) ** 2.4 : x ** 2.2
}
export function bloomLevels(width: number, height: number, frame?: Vector4) {
  const ratio = Math.min(1, Math.max(-1, settings.anamorphicRatio))
  const w = Math.max(1, Math.floor(width / (2 - Math.max(0, -ratio))))
  const h = Math.max(1, Math.floor(height / (2 - Math.max(0, ratio))))
  const spread = Math.log2(Math.max(1, w * (frame?.z ?? 1), h * (frame?.w ?? 1))) + Math.min(10, settings.diffusion) - 10
  const whole = Math.floor(spread)
  return { w, h, count: Math.min(16, Math.max(1, whole)), scale: 0.5 + spread - whole }
}

const vertexShader = `
precision highp float;
in vec3 position;
out highp vec4 v1;
void main(){vec2 uv=position.xy*.5+.5;v1=vec4(uv,uv);gl_Position=vec4(position,1.);}`

// The client composites in linear light onto an sRGB display surface.
// Encode explicitly for the editor's canvas and RGBA export surfaces.
const displayEncoding = `
void main() {
  compositeLinear();
  highp vec3 rgb = max(o0.rgb,vec3(0.));
  o0.rgb = mix(rgb*12.92,1.055*pow(rgb,vec3(1./2.4))-.055,step(vec3(.0031308),rgb));
}`
function target(w: number, h: number) {
  return new WebGLRenderTarget(w, h, { type: HalfFloatType, minFilter: LinearFilter,
    magFilter: LinearFilter, depthBuffer: false, stencilBuffer: false })
}

export class ExFinalBloom {
  private camera = new OrthographicCamera()
  private scene = new Scene()
  private down: WebGLRenderTarget[] = []
  private up: WebGLRenderTarget[] = []
  private uniforms = {
    _MainTex: { value: null as Texture | null }, _BloomTex: { value: null as Texture | null },
    _GlobalMipBias: { value: new Vector4(0, 1, 0, 0) },
    _MainTex_TexelSize: { value: new Vector4() }, _BloomTex_TexelSize: { value: new Vector4() },
    _Params: { value: new Vector4(gammaToLinear(settings.clamp), 0, 0, 0) },
    _Threshold: { value: new Vector4() }, _SampleScale: { value: new Vector4() },
    _Bloom_Settings: { value: new Vector4(0, settings.enabled ? 2 ** (settings.intensity / 10) - 1 : 0, 0, 0) },
    _Bloom_Color: { value: new Vector4().fromArray(settings.color.map(gammaToLinear)) },
  }
  private materials = shaders.map((fragment, pass) => new RawShaderMaterial({
    name: 'Hidden/MXFinalBloom ' + pass, glslVersion: GLSL3, vertexShader,
    fragmentShader: pass === 4 ? fragment.replace('void main()', 'void compositeLinear()') + displayEncoding : fragment,
    uniforms: this.uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false,
  }))
  private mesh: Mesh<BufferGeometry, RawShaderMaterial>
  constructor(geometry: BufferGeometry) {
    this.mesh = new Mesh(geometry, this.materials[0])
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
    const t = gammaToLinear(settings.threshold), knee = t * settings.softKnee + 1e-5
    this.uniforms._Threshold.value.set(t, t - knee, 2 * knee, 0.25 / knee)
  }
  render(renderer: WebGLRenderer, source: WebGLRenderTarget, destination: WebGLRenderTarget | null, frame?: Vector4, overlay = false) {
    const { count, w, h, scale } = bloomLevels(source.width, source.height, frame)
    let width = w, height = h
    let previous = source
    const u = this.uniforms
    u._SampleScale.value.x = u._Bloom_Settings.value.x = scale
    const draw = (pass: number, out: WebGLRenderTarget | null, main: WebGLRenderTarget, bloom?: WebGLRenderTarget) => {
      u._MainTex.value = main.texture
      u._MainTex_TexelSize.value.set(1/main.width, 1/main.height, main.width, main.height)
      u._BloomTex.value = bloom?.texture ?? null
      if (bloom) u._BloomTex_TexelSize.value.set(1/bloom.width, 1/bloom.height, bloom.width, bloom.height)
      this.mesh.material = this.materials[pass]
      this.mesh.material.uniformsNeedUpdate = true
      renderer.setRenderTarget(out)
      renderer.render(this.scene, this.camera)
    }
    for (let i = 0; i < count; i++) {
      const level = this.down[i] ??= target(width, height)
      level.setSize(width, height)
      draw(i ? 2 : 1, level, previous)
      previous = level
      width = Math.max(1, width >> 1)
      height = Math.max(1, height >> 1)
    }
    for (let i = count - 2; i >= 0; i--) {
      const high = this.down[i], out = this.up[i] ??= target(high.width, high.height)
      out.setSize(high.width, high.height)
      draw(3, out, previous, high)
      previous = out
    }
    const composite = this.materials[4], autoClear = renderer.autoClear
    if (overlay) {
      // The isolated HDR transition already contains premultiplied particles and
      // additive glow. Preserve the studio camera wherever their contribution is zero.
      composite.transparent = true
      composite.blending = CustomBlending
      composite.blendSrc = OneFactor
      composite.blendDst = OneMinusSrcAlphaFactor
      renderer.autoClear = false
    }
    try { draw(4, destination, source, previous) }
    finally {
      composite.transparent = false
      composite.blending = NoBlending
      renderer.autoClear = autoClear
    }
  }
  dispose() {
    for (const level of [...this.up, ...this.down]) level.dispose()
    for (const material of this.materials) material.dispose()
  }
}
