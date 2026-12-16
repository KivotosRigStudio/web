import {
  GLSL3, HalfFloatType, Matrix4, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial, Scene,
  Vector4, WebGLRenderTarget, type BufferGeometry, type DepthTexture, type PerspectiveCamera,
  type Texture, type WebGLRenderer,
} from 'three'
import shaders from '../data/jpExMotionPrograms.json' with { type: 'json' }
import type { PostFrame } from './ExLighting'

const vertexShader = `
precision highp float; in vec3 position; out highp vec4 v1;
void main(){vec2 uv=position.xy*.5+.5;v1=vec4(uv.x,1.-uv.y,uv);gl_Position=vec4(position,1.);}`
const quality = ['Camera Motion Blur - Low Quality', 'Camera Motion Blur - Medium Quality', 'Camera Motion Blur - High Quality'] as const
// The native shader reads [0,1] hardware depth and reconstructs in clip space.
// The editor's OpenGL inverse VP expects [-1,1].
const depthToClip = new Matrix4().set(1,0,0,0, 0,1,0,0, 0,0,2,-1, 0,0,0,1)

export class ExCameraMotionBlur {
  private target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private mesh: Mesh<BufferGeometry, RawShaderMaterial | RawShaderMaterial[]>
  private materials = new Map<number, RawShaderMaterial>()
  private uniforms = {
    motionSettings: { value: new Vector4() },
    _GlobalMipBias: { value: new Vector4(0, 1, 0, 0) },
    _RTHandleScale: { value: new Vector4(1, 1, 1, 1) },
    _SourceSize: { value: new Vector4() }, _CameraDepthTexture_TexelSize: { value: new Vector4() },
    unity_MatrixInvVP: { value: new Matrix4() }, _ViewProjM: { value: new Matrix4() },
    _PrevViewProjM: { value: new Matrix4() },
    _BlitTexture: { value: null as Texture | null }, _CameraDepthTexture: { value: null as DepthTexture | null },
  }
  constructor(geometry: BufferGeometry) {
    this.mesh = new Mesh(geometry, [])
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }
  render(renderer: WebGLRenderer, input: WebGLRenderTarget, depth: DepthTexture, camera: PerspectiveCamera,
    previous: PerspectiveCamera | undefined, motion: PostFrame[string] | undefined) {
    if (!previous || !motion || !Number(motion.intensity)) return input
    const level = Math.min(2, Math.max(0, Math.round(Number(motion.quality ?? 0))))
    let material = this.materials.get(level)
    const u = this.uniforms
    if (!material) {
      material = new RawShaderMaterial({ name: quality[level], glslVersion: GLSL3, vertexShader,
        fragmentShader: shaders[quality[level]], uniforms: u, depthTest: false, depthWrite: false,
        blending: NoBlending, toneMapped: false })
      this.materials.set(level, material)
    }
    const w = input.width, h = input.height
    this.target.setSize(w, h)
    camera.updateMatrixWorld()
    previous.updateMatrixWorld()
    u.unity_MatrixInvVP.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse).multiply(depthToClip)
    u._ViewProjM.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    u._PrevViewProjM.value.multiplyMatrices(previous.projectionMatrix, previous.matrixWorldInverse)
    u._SourceSize.value.set(w, h, 1 / w, 1 / h)
    u._CameraDepthTexture_TexelSize.value.set(1 / w, 1 / h, w, h)
    u.motionSettings.value.set(Number(motion.intensity), Number(motion.clamp ?? .05), 0, 0)
    u._BlitTexture.value = input.texture
    u._CameraDepthTexture.value = depth
    this.mesh.material = material
    material.uniformsNeedUpdate = true
    renderer.setRenderTarget(this.target)
    renderer.render(this.scene, this.camera)
    return this.target
  }
  dispose() {
    this.target.dispose()
    for (const material of this.materials.values()) material.dispose()
  }
}
