import { Object3D, OrthographicCamera, Scene, type Texture, type WebGLRenderer } from 'three'
import { ExTransitionScreen, transitionDuration } from './ExTransitionScreen'
import { ExEffects } from './ExEffects'
import { exEntranceForShot } from './ExEntranceAssets'
import type { Rect } from './exportSpec'

/** The foreground of the game's camera-fitted TransitionA prefabs, in the cut-in's safe frame. */
export class ExEntrance {
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera()
  private readonly mount = new Object3D()
  private readonly screen = new ExTransitionScreen()
  private readonly effects = new ExEffects()

  constructor() {
    this.mount.scale.x = -1
    this.camera.position.z = 10
    this.camera.updateMatrixWorld()
    this.scene.add(this.effects.group, this.screen.mesh)
  }

  render(renderer: WebGLRenderer, shot: string, time: number, crop: Rect, view: { width: number; height: number }, snapshot?: Texture) {
    const id = exEntranceForShot(shot)
    if (!id || time < 0 || time >= transitionDuration || crop.width <= 0 || crop.height <= 0) return
    // The original fit component sizes the authored Root to the camera. Render into
    // the existing HDR target without clipping the editor margins or writing scene depth.
    const height = id === 'entry-support' ? 5.74805546 : 6.69148874
    const width = height * 16 / 9
    const left = -width / 2 - width * crop.x / crop.width
    const top = height / 2 + height * crop.y / crop.height
    this.camera.left = left
    this.camera.right = left + width * view.width / crop.width
    this.camera.top = top
    this.camera.bottom = top - height * view.height / crop.height
    this.camera.near = .01
    this.camera.far = 100
    this.camera.updateProjectionMatrix()
    this.screen.sample(snapshot, time, crop, view)
    this.effects.update(id, time, this.camera, this.mount)
    if (!this.effects.group.visible && !this.screen.mesh.visible) return
    const clear = renderer.autoClear
    try {
      renderer.autoClear = false
      renderer.render(this.scene, this.camera)
    } finally {
      renderer.autoClear = clear
    }
  }

  dispose() { this.screen.dispose(); this.effects.dispose() }
}
