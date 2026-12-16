import { AnimationClip, Matrix4, Vector3, VectorKeyframeTrack, type KeyframeTrack, type Object3D } from 'three'
import type { StudioModel } from './ModelLoader'
import type { Transform } from './PropTypes'

/**
 * A Director can stage a miniature or an inverted reflection on Bip001.scale.
 * Retargeting intentionally keeps the recipient's limb lengths. Isolate this
 * uniform transform so it applies once to the entire performer, including
 * attached meshes, while IK and contact operate in the normal body space.
 */
export function isolateCastScale(clip: AnimationClip) {
  const track = clip.tracks.find(t => t.name === 'Bip001.scale')
  if (!track || track.getValueSize() !== 3) return { clip }
  const values = track.values
  let changed = false
  for (let i = 0; i < values.length; i += 3) {
    const x = values[i], y = values[i + 1], z = values[i + 2]
    if (![x, y, z].every(Number.isFinite) || Math.max(x, y, z) - Math.min(x, y, z) > .0001) return { clip }
    if (Math.abs(x - 1) > .0001) changed = true
  }
  if (!changed) return { clip }
  const normalized = new VectorKeyframeTrack(track.name, [0], [1, 1, 1])
  return { clip: new AnimationClip(clip.name, clip.duration, clip.tracks.map(t => t === track ? normalized : t)), scale: track }
}

export function scaleAt(track: KeyframeTrack, time: number) {
  const times = track.times, values = track.values
  let lo = 0, hi = times.length - 1
  if (time <= times[0]) return values[0]
  if (time >= times[hi]) return values[hi * 3]
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (times[mid] <= time) lo = mid
    else hi = mid
  }
  const f = (time - times[lo]) / (times[hi] - times[lo])
  return values[lo * 3] + f * (values[hi * 3] - values[lo * 3])
}

const stature = new WeakMap<StudioModel, number>()
export function bindHeight(model: StudioModel) {
  const cached = stature.get(model)
  if (cached !== undefined) return cached
  const head = model.root.getObjectByName('Bip001_Head')
  const foot = model.root.getObjectByName('Bip001_L_Foot')
  const top = head && model.rest.get(head)?.restWorldPos
  const bottom = foot && model.rest.get(foot)?.restWorldPos
  const height = top && bottom ? top.distanceTo(bottom) : 0
  stature.set(model, height)
  return height
}

// Keep students at their own heights. A giant's scene is authored in a
// different scale, so match that scale around the moving hip, never the origin.
export function storyScale(actor: StudioModel, driver: StudioModel) {
  if (actor === driver) return 1
  const height = bindHeight(actor)
  const ratio = height > 1e-5 ? bindHeight(driver) / height : 1
  return ratio >= 4 && Number.isFinite(ratio) ? ratio : 1
}

const inverse = new Matrix4(), offset = new Vector3()
export function scaleAroundRoot(group: Object3D, root: Object3D, placement: Transform, scale: number) {
  group.updateWorldMatrix(true, false)
  root.getWorldPosition(offset).applyMatrix4(inverse.copy(group.matrixWorld).invert())
  group.scale.fromArray(placement.scale)
  offset.multiply(group.scale).applyQuaternion(group.quaternion)
  group.position.fromArray(placement.position).addScaledVector(offset, 1 - scale)
  group.scale.multiplyScalar(scale)
  group.updateMatrixWorld(true)
}
