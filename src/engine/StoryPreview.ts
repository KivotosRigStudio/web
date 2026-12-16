import { Vector3, type Object3D, type PerspectiveCamera } from 'three'
import type { StudioModel } from './ModelLoader'
import { bindHeight } from './RecastScale'
import type { Slot } from '../store/useStudioStore'

export const shoulderTake = 'story/np0206-cutin-a-05'

/** The camera passes just behind the second actor in the tatami room.
 * Widen the gap for a substituted silhouette without moving either actor.
 * Apply after sampling the lens, so the correction cannot accumulate. */
export function frameShoulder(camera: PerspectiveCamera, actor: Slot, action?: string) {
  if (action !== shoulderTake || !actor.recast || actor.recast.camera?.original ||
      (actor.actor === actor.recast.originalActor && (!actor.headActor || actor.headActor === actor.actor))) return
  camera.translateX(.16).translateY(.03).translateZ(.12)
}

const focus = new Vector3(), axis = new Vector3(), scale = new Vector3()

/** An isolated role can be behind the scene camera, below the studio floor,
 * or a passenger in a vehicle. Use the posed head and the recipient's bind
 * height so moving a limb does not zoom the lens. No previous frame needed. */
export function frameStoryRole(camera: PerspectiveCamera, model: StudioModel, group: Object3D, heading?: number) {
  if (!model.headAnchor) return
  const height = bindHeight(model) * Math.abs(group.getWorldScale(scale).y)
  if (!(height > 1e-5) || !Number.isFinite(height)) return
  model.headAnchor.getWorldPosition(focus)
  focus.y -= .15 * height
  const yaw = heading === undefined ? model.facingYaw() : heading + group.rotation.y
  axis.set(Math.sin(yaw), .18, Math.cos(yaw))
  const distance = height * 3.35
  camera.position.copy(focus).addScaledVector(axis.normalize(), distance)
  camera.lookAt(focus)
  camera.fov = 38
  camera.near = Math.max(.01, distance - height * 1.15)
  camera.far = Math.max(camera.far, distance + 24 * height)
  camera.updateProjectionMatrix()
}

/** Only a solo follow shot needs a presentation mark. The source edits
 * sometimes park a character under the set, behind a door or inside the
 * second machine. Keep the authored motion and the original camera intact.
 * Coordinates below are world units relative to an unmodified slot. */
export function previewMark(clip: string, hip: Vector3, time = 0): [number, number, number] | undefined {
  if (/^A(?:09|10)_00_Cutin_EN0012$/i.test(clip)) return [0, 2.9, 14]
  if (clip === 'B01_00_Cutin_CH0336') return [0, 1.64, .07]
  if (clip === 'CH0258_Hina_vs_Hoshino_02' && hip.z > 3.32) {
    const step = Math.min(1, (hip.z - 3.32) / 5.55)
    return [-step, 0, -step]
  }
  // At these boundaries the source moves the waiting rig many metres in
  // one tick. Pin only that translation to the adjacent in-shot root key.
  if (clip === 'CH0258_Hina_vs_Hoshino_2Cutscene_06' && time > 160 / 60)
    return [-1.1581 - hip.x, .4491 - hip.y, .3881 - hip.z]
  if (/^CH0258_Hina_vs_Hoshino_2Cutscene_(?:0[7-9]|1[0-3])$/i.test(clip) && hip.x < -15) {
    // The train enters from below the rails. Reuse the partner's platform
    // mark across the rise, preserving the small drift along the carriage.
    return [18.5, hip.y < -1 ? 2.15 : .65, -3.37]
  }
  if (clip === 'CH0222_Cutin_B_01_03' && time > 286 / 60) return [0, .3832 - hip.y, 0]
  if (clip === 'CH0222_Cutin_B_01_04') return [0, 8.72, 0]
  if (clip === 'CH0222_Cutin_B_02_08' && time < 10 / 60) return [0, .4514 - hip.y, -.8237 - hip.z]
  if (/^CH0222_Cutin_B_02_(?:08|09|10)$/i.test(clip)) return [0, 1.67, 0]
  if (/^CH0222_Cutin_B_03_0[1-4]$/i.test(clip)) return [0, 0, 1.8]
  if (/^NP0229_Cutin_B_02_0[79]$/i.test(clip)) return [0, .85, 0]
}

const hip = new Vector3()
export function placeStoryRole(group: Object3D, model: StudioModel, clip: string, time: number) {
  const root = model.root.getObjectByName('Bip001_Pelvis')
  if (!root) return
  root.getWorldPosition(hip).sub(group.position)
  const mark = previewMark(clip, hip, time)
  if (mark) group.position.add(hip.fromArray(mark))
}
