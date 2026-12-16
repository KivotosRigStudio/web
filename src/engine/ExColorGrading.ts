import {
  DataTexture, GLSL3, HalfFloatType, LinearFilter, Mesh, NoBlending, OrthographicCamera,
  RawShaderMaterial, RedFormat, Scene, UnsignedByteType, Vector4, WebGLRenderTarget,
  DataUtils, type BufferGeometry, type WebGLRenderer,
} from 'three'
import lutBuilder from '../data/jpExGradingProgram.json' with { type: 'json' }
import pipeline from '../data/jpExRenderPipeline.json' with { type: 'json' }
import { sampleCurve, type PostFrame } from './ExLighting'

const size = pipeline.colorGradingLutSize

function curve(ramp: boolean, values?: (x: number) => number) {
  const data = Uint16Array.from({ length: 128 }, (_, i) => DataUtils.toHalfFloat(values ? values(i / 128) : ramp ? i / 128 : 0.5))
  const texture = new DataTexture(data, 128, 1, RedFormat, HalfFloatType)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

function rgb(value: unknown, fallback: number, w = 0) {
  const c = value as { r?: number; g?: number; b?: number } | undefined
  return new Vector4(c?.r ?? fallback, c?.g ?? fallback, c?.b ?? fallback, w)
}

function linear(channel: number) {
  if (channel <= 0.04045) return channel / 12.92
  return channel < 1 ? ((channel + 0.055) / 1.055) ** 2.4 : channel ** 2.2
}

export class ExColorGrading {
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private ramp = curve(true)
  private flat = curve(false)
  private curves = new Map<string, DataTexture>()
  private table = new WebGLRenderTarget(size * size, size, {
    type: UnsignedByteType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false,
  })
  private last = ''
  private uniform(values: number[]) { return { value: new Vector4().fromArray(values) } }
  private uniforms = {
    _GlobalMipBias: this.uniform([0, 1, 0, 0]),
    _Lut_Params: this.uniform([size, 0.5 / (size * size), 0.5 / size, size / (size - 1)]),
    _ColorBalance: this.uniform([1, 0.9999993, 1.000003, 0]),
    _ChannelMixerRed: this.uniform([1, 0, 0, 0]), _ChannelMixerGreen: this.uniform([0, 1, 0, 0]),
    _ChannelMixerBlue: this.uniform([0, 0, 1, 0]), _Lift: this.uniform([0, 0, 0, 0]),
    _Gamma: this.uniform([1, 1, 1, 0]), _Gain: this.uniform([1, 1, 1, 0]),
    _Shadows: this.uniform([1, 1, 1, 0]), _Midtones: this.uniform([1, 1, 1, 0]),
    _Highlights: this.uniform([1, 1, 1, 0]), _ShaHiLimits: this.uniform([0, 0.3, 0.55, 1]),
    _ColorFilter: this.uniform([1, 1, 1, 0]), _HueSatCon: this.uniform([0, 1, 1, 0]),
    _SplitShadows: this.uniform([0.5, 0.5, 0.5, 0]), _SplitHighlights: this.uniform([0.5, 0.5, 0.5, 0]),
    _CurveMaster: { value: this.ramp }, _CurveRed: { value: this.ramp },
    _CurveGreen: { value: this.ramp }, _CurveBlue: { value: this.ramp },
    _CurveHueVsHue: { value: this.flat }, _CurveHueVsSat: { value: this.flat },
    _CurveLumVsSat: { value: this.flat }, _CurveSatVsSat: { value: this.flat },
  }
  private material = new RawShaderMaterial({
    glslVersion: GLSL3, name: 'Hidden/Universal Render Pipeline/LutBuilderLdr',
    uniforms: this.uniforms, depthTest: false, depthWrite: false, blending: NoBlending,
    vertexShader: 'precision highp float; in vec3 position; out vec2 v1; void main(){v1=position.xy*.5+.5;gl_Position=vec4(position,1.);}',
    fragmentShader: lutBuilder,
  })
  constructor(geometry: BufferGeometry) {
    const mesh = new Mesh(geometry, this.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
  }
  render(renderer: WebGLRenderer, frame: PostFrame) {
    if (!frame.color && !frame.split && !frame.curves && !frame.ranges && !frame.mixer) return null
    const c = frame.color ?? {}, split = frame.split ?? {}, u = this.uniforms
    const filter = rgb(c.colorFilter, 1)
    u._ColorFilter.value.set(linear(filter.x), linear(filter.y), linear(filter.z), 0)
    u._HueSatCon.value.set(Number(c.hueShift ?? 0) / 360,
      1 + Number(c.saturation ?? 0) / 100, 1 + Number(c.contrast ?? 0) / 100, 0)
    u._SplitShadows.value.copy(rgb(split.shadows, 0.5, Number(split.balance ?? 0) / 100))
    u._SplitHighlights.value.copy(rgb(split.highlights, 0.5))
    const ranges = frame.ranges ?? {}, mixer = frame.mixer ?? {}
    for (const [key, target] of [['shadows', u._Shadows], ['midtones', u._Midtones],
      ['highlights', u._Highlights]] as const) {
      const v = ranges[key] as Record<string, number> | undefined
      const weight = (v?.w ?? 0) * ((v?.w ?? 0) < 0 ? 1 : 4)
      const channel = (x: number) => Math.max(0, linear(x) + weight)
      target.value.set(channel(v?.x ?? 1), channel(v?.y ?? 1), channel(v?.z ?? 1), 0)
    }
    u._ShaHiLimits.value.set(Number(ranges.shadowsStart ?? 0), Number(ranges.shadowsEnd ?? 0.3),
      Number(ranges.highlightsStart ?? 0.55), Number(ranges.highlightsEnd ?? 1))
    for (const [channel, target] of [['red', u._ChannelMixerRed], ['green', u._ChannelMixerGreen],
      ['blue', u._ChannelMixerBlue]] as const) {
      const coefficient = (input: string) => Number(mixer[channel + 'Out' + input + 'In']
        ?? (input.toLowerCase() === channel ? 100 : 0)) / 100
      target.value.set(coefficient('Red'), coefficient('Green'), coefficient('Blue'), 0)
    }
    const curveFields = ['Master', 'Red', 'Green', 'Blue', 'HueVsHue', 'HueVsSat', 'LumVsSat', 'SatVsSat'] as const
    for (const field of curveFields) {
      const encoded = frame.curves?.[field[0].toLowerCase() + field.slice(1)]
      const target = u[`_Curve${field}`]
      if (typeof encoded === 'string') {
        let texture = this.curves.get(encoded)
        if (!texture) {
          const { keys, zero } = JSON.parse(encoded) as { keys: Parameters<typeof sampleCurve>[0]; zero: number }
          texture = curve(false, x => keys.length ? sampleCurve(keys, x) : zero)
          this.curves.set(encoded, texture)
        }
        target.value = texture
      } else target.value = ['Master', 'Red', 'Green', 'Blue'].includes(field) ? this.ramp : this.flat
    }
    const key = JSON.stringify([u._ColorFilter.value, u._HueSatCon.value, u._SplitShadows.value,
      u._SplitHighlights.value, frame.ranges, frame.mixer, frame.curves])
    if (key !== this.last) {
      const previous = renderer.getRenderTarget()
      try {
        renderer.setRenderTarget(this.table)
        renderer.render(this.scene, this.camera)
        this.last = key
      } finally { renderer.setRenderTarget(previous) }
    }
    return this.table.texture
  }
  dispose() {
    this.material.dispose()
    this.table.dispose()
    this.ramp.dispose()
    this.flat.dispose()
    for (const texture of this.curves.values()) texture.dispose()
  }
}
