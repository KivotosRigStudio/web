import {
  GLSL3, HalfFloatType, LinearFilter, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial,
  Scene, Vector4, WebGLRenderTarget, type BufferGeometry, type DepthTexture, type PerspectiveCamera,
  type Texture, type WebGLRenderer,
} from 'three'
import fragments from '../data/jpExDepthPrograms.json' with { type: 'json' }
import type { PostFrame } from './ExLighting'

type Pass = keyof typeof fragments
const vertexShader = `
precision highp float; in vec3 position; out highp vec2 v1;
void main(){v1=position.xy*.5+.5;gl_Position=vec4(position,1.);}`

function target(count = 1) {
  return new WebGLRenderTarget(1, 1, {
    count, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false,
  })
}

export class ExDepthOfField {
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private mesh: Mesh<BufferGeometry, RawShaderMaterial | RawShaderMaterial[]>
  private materials = new Map<Pass, RawShaderMaterial>()
  private coc = target()
  private ping = target()
  private pong = target()
  private gaussianPrefilter = target(2)
  private composite = target()
  private kernel = new Float32Array(42 * 4)
  private previousKernel: number[] = []
  private uniforms = {
    _GlobalMipBias: { value: new Vector4(0, 1, 0, 0) },
    _RTHandleScale: { value: new Vector4(1, 1, 1, 1) },
    _ZBufferParams: { value: new Vector4() }, _CoCParams: { value: new Vector4() },
    _BokehConstants: { value: new Vector4() }, _BokehKernel: { value: this.kernel },
    _SourceSize: { value: new Vector4() }, _BlitTexture_TexelSize: { value: new Vector4() },
    _DownSampleScaleFactor: { value: new Vector4(.5, .5, 2, 2) },
    _CameraDepthTexture: { value: null as DepthTexture | null },
    _BlitTexture: { value: null as Texture | null }, _ColorTexture: { value: this.ping.texture },
    _FullCoCTexture: { value: this.coc.texture }, _HalfCoCTexture: { value: this.gaussianPrefilter.textures[0] },
    _DofTexture: { value: this.ping.texture },
  }

  constructor(geometry: BufferGeometry) {
    this.mesh = new Mesh(geometry, [])
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  private prepareKernel(radius: number, aspect: number, blades: number, curvature: number, rotation: number) {
    const params = [radius, aspect, blades, curvature, rotation]
    if (params.every((value, index) => value === this.previousKernel[index])) return
    this.previousKernel = params
    let offset = 0
    const sector = 2 * Math.PI / blades
    for (let ring = 1; ring <= 3; ring++) {
      const radial = (ring + 1 / 7) / (3 + 1 / 7)
      for (let i = 0; i < 7 * ring; i++) {
        const phi = i * 2 * Math.PI / (7 * ring)
        const local = phi - sector * Math.floor(phi / sector + .5)
        const r = radial * (Math.cos(sector / 2) / Math.cos(local)) ** (1 - curvature) * radius
        const angle = phi - rotation * Math.PI / 180, x = r * Math.cos(angle)
        // The acquired D3D kernel measures vertical displacements from the top.
        this.kernel.set([x, -r * Math.sin(angle), r, x * aspect], offset)
        offset += 4
      }
    }
  }

  render(renderer: WebGLRenderer, source: WebGLRenderTarget, depth: DepthTexture,
    camera: PerspectiveCamera, dof: PostFrame[string] | undefined, frame?: Vector4) {
    if (!dof || (dof.mode !== 1 && dof.mode !== 2)) return source
    const get = (key: string, fallback: number) => typeof dof[key] === 'number' ? dof[key] as number : fallback
    const w = source.width, h = source.height
    const halfW = Math.max(1, Math.floor(w / 2)), halfH = Math.max(1, Math.floor(h / 2))
    const u = this.uniforms
    this.coc.setSize(w, h)
    this.composite.setSize(w, h)
    this.ping.setSize(halfW, halfH)
    this.pong.setSize(halfW, halfH)
    u._CameraDepthTexture.value = depth
    u._SourceSize.value.set(w, h, 1 / w, 1 / h)
    u._ZBufferParams.value.set(1 - camera.far / camera.near, camera.far / camera.near,
      1 / camera.far - 1 / camera.near, 1 / camera.near)
    const draw = (pass: Pass, input: Texture, output: WebGLRenderTarget, width: number, height: number) => {
      let mat = this.materials.get(pass)
      if (!mat) {
        mat = new RawShaderMaterial({ name: pass, glslVersion: GLSL3, vertexShader, fragmentShader: fragments[pass],
          uniforms: u, depthWrite: false, depthTest: false, blending: NoBlending, toneMapped: false })
        this.materials.set(pass, mat)
      }
      u._BlitTexture.value = input
      u._BlitTexture_TexelSize.value.set(1 / width, 1 / height, width, height)
      mat.uniformsNeedUpdate = true
      this.mesh.material = mat
      renderer.setRenderTarget(output)
      renderer.render(this.scene, this.camera)
    }
    if (dof.mode === 2) {
      const focus = get('focusDistance', 10), focalMm = get('focalLength', 50), focalM = focalMm / 1000
      // The cut-in is projected into the editor's safe frame. Its bokeh radius
      // scales with that frame when presenting a 720p camera image at preview size.
      const frameHeight = h * (frame?.w ?? 1)
      const radius = Math.min(.05, 14 / (frame ? Math.max(720, frameHeight) : h)) * frameHeight / h
      const aspect = halfH / halfW
      u._CoCParams.value.set(focus, focalMm / get('aperture', 5.6) * focalM / (focus - focalM), radius, aspect)
      u._BokehConstants.value.set(2 / h, 4 / h, 0, 0)
      this.prepareKernel(radius, aspect, get('bladeCount', 5), get('bladeCurvature', 1), get('bladeRotation', 0))
      draw('Bokeh Depth Of Field CoC', source.texture, this.coc, w, h)
      draw('Bokeh Depth Of Field Prefilter', source.texture, this.ping, w, h)
      draw('Bokeh Depth Of Field Blur', this.ping.texture, this.pong, halfW, halfH)
      draw('Bokeh Depth Of Field Post Blur', this.pong.texture, this.ping, halfW, halfH)
      draw('Bokeh Depth Of Field Composite', source.texture, this.composite, w, h)
    } else {
      const start = get('gaussianStart', 10), hq = !!dof.highQualitySampling
      u._CoCParams.value.set(start, Math.max(start, get('gaussianEnd', 30)), Math.min(2, get('gaussianMaxRadius', 1) * halfW * (frame?.z ?? 1) / 1080), 0)
      this.gaussianPrefilter.setSize(halfW, halfH)
      draw('Gaussian Depth Of Field CoC', source.texture, this.coc, w, h)
      draw(hq ? 'Gaussian Depth Of Field Prefilter HQ' : 'Gaussian Depth Of Field Prefilter',
        source.texture, this.gaussianPrefilter, w, h)
      draw('Gaussian Depth Of Field Blur Horizontal', this.gaussianPrefilter.textures[1], this.pong, halfW, halfH)
      draw('Gaussian Depth Of Field Blur Vertical', this.pong.texture, this.ping, halfW, halfH)
      draw(hq ? 'Gaussian Depth Of Field Composite HQ' : 'Gaussian Depth Of Field Composite',
        source.texture, this.composite, w, h)
    }
    return this.composite
  }

  dispose() {
    for (const t of [this.coc, this.ping, this.pong, this.gaussianPrefilter, this.composite]) t.dispose()
    for (const mat of this.materials.values()) mat.dispose()
  }
}
