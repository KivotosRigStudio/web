import type { ExGrabPass } from './ExGrabPass'
import { ExEntrance } from './ExEntrance'
import {
  HalfFloatType,
  BufferGeometry,
  Color,
  DepthTexture,
  Float32BufferAttribute,
  Mesh,
  OrthographicCamera,
  RawShaderMaterial,
  RGBFormat,
  RGBAFormat,
  Scene,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  UnsignedInt101111Type,
  UnsignedIntType,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three'
import type { Rect, Viewport } from './exportSpec'
import type { PostFrame } from './ExLighting'
import { ExCameraMotionBlur } from './ExCameraMotionBlur'
import { ExPaniniProjection } from './ExPaniniProjection'
import { ExDepthOfField } from './ExDepthOfField'
import { ExMXPost } from './ExMXPost'
import { ExSceneBloom } from './ExSceneBloom'
import { ExFinalBloom } from './ExFinalBloom'
import { ExColorGrading } from './ExColorGrading'
import { filmGrainFrame } from './ExFilmGrain'
import pipeline from '../data/jpExRenderPipeline.json' with { type: 'json' }

const fragment = `
precision highp float;
uniform sampler2D image, coverage;
uniform vec4 crop, lens, axes, vignette, vignetteColor, chroma;
uniform vec2 pixels;
uniform vec4 bloomTint, grain;
uniform sampler2D sceneBloom, cameraFrameBloom;
uniform bool useCameraFrameBloom;
uniform sampler2D gradeTable, grainImage;
uniform float gradeSize, useGrade;

uniform float exposure, opaque;
varying vec2 coord;
vec2 distort(vec2 p) {
  if (lens.x == 0.) return p;
  p=(p-.5)/max(.01,lens.y)+.5;
  vec2 d=axes.xy*(p-axes.zw);
  float r=length(d);
  if (r<.00001) return p;
  float k=lens.x>0. ? tan(r*lens.z)/(r*lens.w) : atan(r*lens.w)/(r*lens.z);
  return p + d*(k-1.);
}
vec2 sourceUV(vec2 p) { return crop.xy+crop.zw*distort(p); }
void main(){
  vec2 p=(coord-crop.xy)/crop.zw;
  vec2 uv=sourceUV(p);
  vec4 c=texture2D(image,uv);
  if(chroma.x>0.){
    vec2 r=2.*p-1.;
    vec2 delta=chroma.y==0. ? -r*dot(r,r)*chroma.x*.05/3. : chroma.zw*chroma.x*.01667;
    c.g=texture2D(image,sourceUV(p+delta)).g;
    c.b=texture2D(image,sourceUV(p+2.*delta)).b;
  }
  vec3 linear=c.rgb;
  if(bloomTint.w>0.){
    vec2 localUV=(uv-crop.xy)/crop.zw;
    bool inside=all(greaterThanEqual(p,vec2(0.)))&&all(lessThanEqual(p,vec2(1.)));
    vec3 glow=useCameraFrameBloom && inside ? texture2D(cameraFrameBloom,localUV).rgb : texture2D(sceneBloom,uv).rgb;
    linear+=glow*bloomTint.rgb*bloomTint.w;
  }
  if(vignette.z>0.){
    vec2 d=abs(distort(p)-vignette.xy)*vignette.z;
    d.x*=vignetteColor.a;
    float w=pow(clamp(1.-dot(d,d),0.,1.),vignette.w);
    linear*=mix(vignetteColor.rgb,vec3(1.),w);
  }
  linear=max(linear*exp2(exposure),vec3(0.));
  if(useGrade>0.){
    // JP UberPost preserves each channel's HDR excess when applying its 2D LDR strip.
    vec3 cell=min(linear,vec3(1.))*(gradeSize-1.);
    float tile=floor(cell.b);
    vec2 uv=(vec2(tile*gradeSize+cell.r,cell.g)+.5)/vec2(gradeSize*gradeSize,gradeSize);
    vec3 low=texture2D(gradeTable,uv).rgb;
    vec3 high=texture2D(gradeTable,uv+vec2(1./gradeSize,0.)).rgb;
    linear=max(linear,vec3(1.))*mix(low,high,fract(cell.b));
  }
  float luma=dot(linear,vec3(.2126,.7152,.0722));
  if(grain.x>0.){
    float noise=2.*texture2D(grainImage,p*crop.zw*pixels/512.+grain.zw).r-1.;
    linear+=linear*noise*grain.x*(1.-sqrt(max(0.,luma))*grain.y);
  }
  linear=max(linear,vec3(0.));
  // Depth-of-field and motion blur can write 1 to alpha even in clear pixels.
  gl_FragColor=vec4(linear,opaque>0. ? 1. : texture2D(coverage,uv).a);
}`
export class ExPostProcessing {
  private readonly entrance = new ExEntrance()
  private readonly returnClear = new Color()
  private target?: WebGLRenderTarget
  private supportsPackedHDR?: boolean
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private size = new Vector2()
  private geometry = new BufferGeometry()
  private mx = new ExMXPost(this.geometry)
  private cameraMotion = new ExCameraMotionBlur(this.geometry)
  private depthOfField = new ExDepthOfField(this.geometry)
  private panini?: ExPaniniProjection
  private grading = new ExColorGrading(this.geometry)
  private cameraFrameBloom?: ExSceneBloom
  private sceneBloom = new ExSceneBloom(this.geometry)
  private finalBloom = new ExFinalBloom(this.geometry)
  private cameraColor?: WebGLRenderTarget
  private uniforms = {
    image: { value: null as WebGLRenderTarget['texture'] | null },
    coverage: { value: null as WebGLRenderTarget['texture'] | null },
    crop: { value: new Vector4() },
    lens: { value: new Vector4() },
    axes: { value: new Vector4() },
    vignette: { value: new Vector4() },
    vignetteColor: { value: new Vector4() },
    chroma: { value: new Vector4() },
    gradeTable: { value: null as WebGLRenderTarget['texture'] | null },
    gradeSize: { value: pipeline.colorGradingLutSize },
    useGrade: { value: 0 },
    useCameraFrameBloom: { value: false },
    cameraFrameBloom: { value: null as WebGLRenderTarget['texture'] | null },
    sceneBloom: { value: null as WebGLRenderTarget['texture'] | null },
    bloomTint: { value: this.sceneBloom.tintIntensity },
    grain: { value: new Vector4() },
    grainImage: { value: null as WebGLRenderTarget['texture'] | null },
    pixels: { value: this.size },
    exposure: { value: 0 },
    opaque: { value: 0 },
  }
  private material = new RawShaderMaterial({
    uniforms: this.uniforms,
    depthTest: false,
    depthWrite: false,
    fragmentShader: fragment,
    vertexShader:
      'precision highp float; attribute vec3 position; varying vec2 coord; void main(){coord=position.xy*.5+.5;gl_Position=vec4(position,1.);}',
  })
  constructor() {
    this.geometry.setAttribute(
      'position',
      new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    )
    const mesh = new Mesh(this.geometry, this.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
  }
  render(
    renderer: WebGLRenderer,
    scene: Scene,
    cam: PerspectiveCamera,
    frame: PostFrame,
    crop: Rect,
    view: Viewport,
    native: boolean,
    opaque: boolean,
    time = 0,
    previous?: PerspectiveCamera,
    shot?: string,
    grab?: ExGrabPass,
    capture?: WebGLRenderTarget,
    returning?: { shot: string; time: number; snapshot?: WebGLRenderTarget },
    storyMask?: import('three').Texture,
  ) {
    if (!native && !returning) {
      renderer.render(scene, cam)
      return
    }
    renderer.getDrawingBufferSize(this.size)
    const w = capture?.width ?? this.size.x, h = capture?.height ?? this.size.y
    const samples = Math.min(4, renderer.capabilities.maxSamples)
    if (this.supportsPackedHDR === undefined) {
      const gl = renderer.getContext()
      this.supportsPackedHDR = renderer.extensions.has('EXT_color_buffer_float')
        && 'getInternalformatParameter' in gl
        && (samples === 0 || (gl.getInternalformatParameter(
          gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES,
        ) as Int32Array | null)?.includes(samples) === true)
    }
    // The JP pipeline uses a 32-bit HDR buffer for its opaque camera. Captures
    // and transparent studio backgrounds can require an alpha channel.
    const packed = this.supportsPackedHDR && opaque && native && !capture && !returning
    const type = packed ? UnsignedInt101111Type : HalfFloatType
    if (!this.target || this.target.texture.type !== type) {
      this.target?.dispose()
      this.target = new WebGLRenderTarget(w, h, {
        format: packed ? RGBFormat : RGBAFormat, type, samples,
      })
      this.target.depthTexture = new DepthTexture(w, h, UnsignedIntType)
    } else this.target.setSize(w, h)
    const u = this.uniforms,
      get = (kind: string, name: string, fallback: number) => {
        const v = frame[kind]?.[name]
        return typeof v === 'number' ? v : fallback
      }
    const point = (kind: string, name: string) => {
      const v = frame[kind]?.[name]
      return typeof v === 'object' && v ? v : {}
    }
    u.crop.value.set(
      crop.x / view.width,
      1 - (crop.y + crop.height) / view.height,
      crop.width / view.width,
      crop.height / view.height,
    )
    const dist = get('distortion', 'intensity', 0),
      theta = (Math.min(160, 1.6 * Math.max(1, 100 * Math.abs(dist))) * Math.PI) / 180
    const center = point('distortion', 'center')
    u.lens.value.set(dist, get('distortion', 'scale', 1), theta, 2 * Math.tan(theta / 2))
    u.axes.value.set(
      Math.max(0.0001, get('distortion', 'xMultiplier', 1)),
      Math.max(0.0001, get('distortion', 'yMultiplier', 1)),
      center.x ?? 0.5,
      center.y ?? 0.5,
    )
    const v = point('vignette', 'center'),
      col = point('vignette', 'color')
    u.vignette.value.set(
      v.x ?? 0.5,
      v.y ?? 0.5,
      get('vignette', 'intensity', 0) * 3,
      get('vignette', 'smoothness', 0.2) * 5,
    )
    u.vignetteColor.value.set(
      col.r ?? 0,
      col.g ?? 0,
      col.b ?? 0,
      get('vignette', 'rounded', 0) ? crop.width / crop.height : 1,
    )
    const angle = (get('chromatic', 'direction', 0) * Math.PI) / 180
    u.chroma.value.set(
      get('chromatic', 'intensity', 0),
      get('chromatic', 'mode', 0),
      Math.cos(angle),
      Math.sin(angle),
    )
    u.opaque.value = Number(opaque)
    u.exposure.value = get('color', 'postExposure', 0)
    const grain = frame.grain && filmGrainFrame(get('grain', 'type', 0), time)
    u.grainImage.value = grain?.texture ?? null
    u.grain.value.set(grain ? 4 * get('grain', 'intensity', 0) : 0,
      get('grain', 'response', 0.8), grain?.x ?? 0, grain?.y ?? 0)
    this.cameraColor ??= new WebGLRenderTarget(w, h, { type: HalfFloatType, depthBuffer: false })
    this.cameraColor.setSize(w, h)
    const prev = renderer.getRenderTarget()
    try {
      if (returning) {
        renderer.render(scene, cam)
        const alpha = renderer.getClearAlpha()
        renderer.getClearColor(this.returnClear)
        renderer.setRenderTarget(this.target)
        try {
          renderer.setClearColor(0, 0)
          renderer.clear()
          this.entrance.render(renderer, returning.shot, returning.time, crop, view, returning.snapshot?.texture)
        } finally { renderer.setClearColor(this.returnClear, alpha) }
        this.finalBloom.render(renderer, this.target, prev, u.crop.value, true)
        return
      }
      renderer.setRenderTarget(this.target)
      renderer.render(scene, cam)
      grab?.render(renderer, cam, this.target)
      if (shot) this.entrance.render(renderer, shot, time, crop, view)
      const mxColor = this.mx.render(renderer, this.target, frame, u.crop.value, time, storyMask)
      const depth = this.target.depthTexture!
      const focused = this.depthOfField.render(renderer, mxColor, depth, cam, frame.dof, u.crop.value)
      let color = this.cameraMotion.render(renderer, focused, depth, cam, previous, frame.motion)
      if (Number(frame.panini?.distance) > 0 && crop.width > 0 && crop.height > 0) {
        this.panini ??= new ExPaniniProjection(this.geometry)
        color = this.panini.render(renderer, color, cam, u.crop.value, frame.panini)
      }
      u.image.value = color.texture
      u.coverage.value = this.target.texture
      const hasMargins = crop.width < view.width - .5 || crop.height < view.height - .5
      const cameraCrop = u.crop.value
      u.sceneBloom.value = this.sceneBloom.render(renderer, color, frame.bloom,
        !hasMargins && h < 720 ? cameraCrop : undefined)
      u.useCameraFrameBloom.value = !!u.sceneBloom.value && hasMargins && crop.width > 0 && crop.height > 0
      if (u.useCameraFrameBloom.value) {
        this.cameraFrameBloom ??= new ExSceneBloom(this.geometry)
        u.cameraFrameBloom.value = this.cameraFrameBloom.render(renderer, color, frame.bloom, cameraCrop)
      }
      u.gradeTable.value = this.grading.render(renderer, frame)
      u.useGrade.value = Number(!!u.gradeTable.value)
      // Capture uses the source camera's half-resolution target and temporarily disables final bloom.
      renderer.setRenderTarget(capture ?? this.cameraColor)
      renderer.render(this.scene, this.camera)
      if (!capture) this.finalBloom.render(renderer, this.cameraColor, prev, cameraCrop)
    } finally {
      renderer.setRenderTarget(prev)
    }
  }
  dispose() {
    this.entrance.dispose()
    this.target?.dispose()
    this.cameraColor?.dispose()
    this.mx.dispose()
    this.depthOfField.dispose()
    this.cameraMotion.dispose()
    this.panini?.dispose()
    this.grading.dispose()
    this.finalBloom.dispose()
    this.sceneBloom.dispose()
    this.cameraFrameBloom?.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }
}
