import { AnimationClip, Vector3, VectorKeyframeTrack, type KeyframeTrack, type Object3D } from 'three'
import type { StudioModel } from './ModelLoader'
import type { Transform } from './PropTypes'
import { canonicalBoneName } from './RigDefinition'

/**
 * A Director can stage a miniature or an inverted reflection on Bip001.scale.
 * Retargeting intentionally keeps the recipient's limb lengths. Isolate this
 * uniform transform so it applies once to the entire performer, including
 * attached meshes, while IK and contact operate in the normal body space.
 */
export function isolateCastScale(clip: AnimationClip) {
  const tracks = clip.tracks.filter(t => t.name.endsWith('.scale') && canonicalBoneName(t.name.slice(0, -6)) === 'bip001')
  if (tracks.length !== 1) return { clip }
  const track = tracks[0], stride = track.getValueSize(), cubic = stride === 9 && factory(track).isInterpolantFactoryMethodGLTFCubicSpline
  if (!track.times.length || (stride !== 3 && !cubic)) return { clip }
  const values = track.values
  let changed = false
  for (let i = 0; i < values.length; i += 3) {
    const x = values[i], y = values[i + 1], z = values[i + 2]
    if (![x, y, z].every(Number.isFinite) || Math.max(x, y, z) - Math.min(x, y, z) > .0001) return { clip }
    // At a cubic key the middle vector is its value, the other two are velocities.
    if (Math.abs(x - (cubic && i % 9 !== 3 ? 0 : 1)) > .0001) changed = true
  }
  if (!changed) return { clip }
  const normalized = new VectorKeyframeTrack(track.name, [0], [1, 1, 1])
  return { clip: new AnimationClip(clip.name, clip.duration, clip.tracks.map(t => t === track ? normalized : t), clip.blendMode), scale: track }
}

// GLTFLoader installs its per-track cubic factory; using its actual interpolant
// preserves STEP, linear and cubic timing through both playback and backwards seeks.
type ScaleSampler = {evaluate(time: number): ArrayLike<number>}
type Factory = (() => ScaleSampler) & {isInterpolantFactoryMethodGLTFCubicSpline?: boolean}
const factory = (track: KeyframeTrack) => (track as KeyframeTrack & {createInterpolant: Factory}).createInterpolant
const samplers = new WeakMap<KeyframeTrack, ScaleSampler>()
export function scaleAt(track: KeyframeTrack, time: number) {
  let sampler = samplers.get(track)
  if (!sampler) { sampler = factory(track).call(track); samplers.set(track, sampler) }
  return sampler.evaluate(time)[0]
}

const stature = new WeakMap<StudioModel, number>()
export function bindHeight(model: StudioModel) {
  const cached = stature.get(model)
  if (cached !== undefined) return cached
  const joints = new Map<string, Object3D | null>()
  for (const node of model.rest.keys()) {
    const key = canonicalBoneName(node.name)
    if (/^bip001_(?:head|pelvis|[lr]_foot)$/.test(key)) joints.set(key, joints.has(key) ? null : node)
  }
  const head = joints.get('bip001_head'), pelvis = joints.get('bip001_pelvis')
  const feet = [joints.get('bip001_l_foot'), joints.get('bip001_r_foot')].filter((n): n is Object3D => !!n)
  const heightAlong = (end: Object3D, base: Object3D) => {
    let d = 0
    for (let n = end; n !== base;) {
      if (!n.parent) return 0
      const here = model.rest.get(n)?.restWorldPos, next = model.rest.get(n.parent)?.restWorldPos
      if (!here || !next) return 0
      d += here.distanceTo(next)
      n = n.parent
    }
    return d
  }
  let height = 0
  if (head && feet.length) {
    if (pelvis) {
      // The authored rest can be seated, kneeling or on a vehicle; a direct
      // head-to-foot chord is not a useful proportion in those poses.
      const torso = heightAlong(head, pelvis)
      const legs = feet.map(foot => heightAlong(foot, pelvis)).filter(n => n > 0)
      if (torso && legs.length) height = torso + legs.reduce((a,b) => a+b,0) / legs.length
    } else if (!joints.has('bip001_pelvis')) {
      // A stripped rig may only contain the end markers; never combine duplicate rigs.
      const top = model.rest.get(head)!.restWorldPos
      const sameRig = feet.filter(f => f.parent === head.parent)
      if (sameRig.length) height = sameRig.reduce((sum,f) => sum + top.distanceTo(model.rest.get(f)!.restWorldPos),0)/sameRig.length
    }
  }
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

const offset = new Vector3()
export function scaleAroundRoot(group: Object3D, root: Object3D, placement: Transform, scale: number) {
  // Work in local matrices even when the previous stage scaled the whole cast
  // to exactly zero. Inverting that previous world matrix loses the hip pivot.
  offset.set(0,0,0)
  for (let n: Object3D | null = root; n !== group; n = n.parent) {
    if (!n) return
    if (n.matrixAutoUpdate) n.updateMatrix()
    offset.applyMatrix4(n.matrix)
  }
  group.scale.fromArray(placement.scale)
  offset.multiply(group.scale).applyQuaternion(group.quaternion)
  group.position.fromArray(placement.position).addScaledVector(offset, 1 - scale)
  group.scale.multiplyScalar(scale)
  group.updateMatrixWorld(true)
}
