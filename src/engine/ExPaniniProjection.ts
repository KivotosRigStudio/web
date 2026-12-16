import {
  HalfFloatType, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial, Scene,
  Vector2, Vector4, WebGLRenderTarget, type BufferGeometry, type PerspectiveCamera, type WebGLRenderer,
} from 'three'
import type { PostFrame } from './ExLighting'

// Universal RP PaniniProjection.shader maps a ray through the projection cylinder
// back onto the source camera plane. Distortion and clipping use cut-in coordinates.
const fragmentShader = `
precision highp float;
uniform sampler2D image;
uniform vec4 cameraRect, params;
uniform vec2 texel;
varying vec2 uv;
void main() {
  vec2 local = (uv - cameraRect.xy) / cameraRect.zw;
  if (any(lessThan(local, vec2(0.))) || any(greaterThan(local, vec2(1.)))) {
    gl_FragColor = texture2D(image, uv);
    return;
  }
  vec2 ray = (2. * local - 1.) * params.xy * params.w;
  float distance = params.z;
  float viewDist = 1. + distance;
  float squared = ray.x * ray.x + viewDist * viewDist;
  float intersection = distance * ray.x;
  float depth = (viewDist * sqrt(squared - intersection * intersection) - intersection * ray.x) / squared;
  vec2 projected = ray * ((depth + distance) / (depth * viewDist));
  vec2 coord = cameraRect.xy + (projected / params.xy * .5 + .5) * cameraRect.zw;
  gl_FragColor = texture2D(image, clamp(coord, cameraRect.xy + texel * .5, cameraRect.xy + cameraRect.zw - texel * .5));
}`

export class ExPaniniProjection {
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
  private uniforms = {
    image: { value: null as WebGLRenderTarget['texture'] | null },
    params: { value: new Vector4() }, cameraRect: { value: new Vector4() }, texel: { value: new Vector2() },
  }
  private material = new RawShaderMaterial({
    uniforms: this.uniforms, fragmentShader,
    vertexShader: 'precision highp float; attribute vec3 position; varying vec2 uv; void main() {uv=position.xy*.5+.5; gl_Position=vec4(position,1.);}',
    blending: NoBlending, depthTest: false, depthWrite: false, toneMapped: false,
  })

  constructor(geometry: BufferGeometry) {
    const mesh = new Mesh(geometry, this.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
  }

  render(renderer: WebGLRenderer, source: WebGLRenderTarget, camera: PerspectiveCamera, crop: Vector4,
    settings: PostFrame[string]) {
    const distance = Number(settings.distance)
    const y = Math.tan(camera.fov * Math.PI / 360)
    const x = y * (source.width * crop.z) / (source.height * crop.w)
    const fit = (1 + distance) / (1 + distance * Math.sqrt(1 + x * x))
    this.uniforms.params.value.set(x, y, distance, 1 + (fit - 1) * Number(settings.cropToFit ?? 1))
    this.uniforms.cameraRect.value.copy(crop)
    this.uniforms.texel.value.set(1 / source.width, 1 / source.height)
    this.uniforms.image.value = source.texture
    this.target.setSize(source.width, source.height)
    renderer.setRenderTarget(this.target)
    renderer.render(this.scene, this.camera)
    return this.target
  }

  dispose() {
    this.target.dispose()
    this.material.dispose()
  }
}
