import {
  BufferGeometry, Color, HalfFloatType, Matrix4, Mesh, PerspectiveCamera, RawShaderMaterial,
  Scene, SRGBColorSpace, WebGLRenderTarget, type WebGLRenderer,
} from 'three'
import type { Rect } from './exportSpec'

/** Camera001 feeds _MainTex. While Camera is active it projects the original glitch quad back to the screen. */
export class ExGlitchCamera {
  private readonly texture = new WebGLRenderTarget(1, 1, { type: HalfFloatType })
  private readonly source = new PerspectiveCamera()
  readonly view = new PerspectiveCamera(60, 1, 0.5, 2)
  readonly scene = new Scene()
  private readonly world = new Matrix4().makeScale(2.37355113, 1.15470052, 1).setPosition(0, 0, -0.926)
  readonly mask: number
  private readonly scale: number

  constructor(
    shot: string,
    private readonly track: { fps: number; active: [number, number][] },
    private readonly material: RawShaderMaterial,
    geometry: BufferGeometry,
  ) {
    this.scale = shot === '10013' ? 0.5 : 1
    this.mask = shot === '10013' ? 16777216 : 16785664
    const plane = new Mesh(geometry, material)
    plane.frustumCulled = false
    this.scene.add(plane)
    this.scene.background = new Color().setRGB(0.192156866, 0.301960796, 0.474509805, SRGBColorSpace)
  }

  active(time: number) {
    const frame = time * this.track.fps + 1e-5
    return this.track.active.some(([start, end]) => frame >= start && frame < end)
  }

  render(
    renderer: WebGLRenderer, scene: Scene, main: PerspectiveCamera, crop: Rect,
    viewport: { width: number; height: number }, time: number,
    prepare: (camera: PerspectiveCamera, mask: number) => void,
  ) {
    const canvas = renderer.domElement
    const width = Math.max(1, Math.round(canvas.width * crop.width / viewport.width * this.scale))
    const height = Math.max(1, Math.round(canvas.height * crop.height / viewport.height * this.scale))
    this.texture.setSize(width, height)
    this.source.copy(main)
    this.source.clearViewOffset()
    this.source.aspect = crop.width / crop.height
    this.source.updateProjectionMatrix()
    this.source.updateMatrixWorld()
    const previous = renderer.getRenderTarget()
    try {
      prepare(this.source, this.mask)
      renderer.setRenderTarget(this.texture)
      renderer.render(scene, this.source)
    } finally {
      renderer.setRenderTarget(previous)
    }
    this.view.setViewOffset(crop.width, crop.height, -crop.x, -crop.y, viewport.width, viewport.height)
    const u = this.material.uniforms
    u._MainTex.value = this.texture.texture
    u.hlslcc_mtx4x4unity_ObjectToWorld.value.set(this.world.elements)
    u.hlslcc_mtx4x4unity_MatrixVP.value.set(this.view.projectionMatrix.elements)
    u._Time.value.set(time / 20, time, time * 2, time * 3)
    this.material.uniformsNeedUpdate = true
  }

  dispose() {
    this.texture.dispose()
    this.scene.clear()
  }
}
