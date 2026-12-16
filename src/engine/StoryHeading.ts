import { Quaternion, Vector3, type AnimationClip, type KeyframeTrack, type Object3D } from 'three'
import type { StudioModel } from './ModelLoader'
import { storyTime, type RecastCamera, type StoryClip } from './RecastTrack'

const cache = new WeakMap<RecastCamera, { yaw: Float32Array; starts: Set<number> }>()
const delta = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))

/** Filter each cut in both directions. An orbit should not snap 180 degrees
 * when the actor looks straight down, or spin when it crosses -pi. */
export function smoothHeading(values: Float32Array, starts: Set<number>, fps: number) {
  const limit = 4 / fps, mix = 1 - Math.exp(-1 / (.13 * fps))
  const step = (from: number, to: number) => {
    const turn = delta(values[from], values[to]) * mix
    values[to] = values[from] + Math.min(limit, Math.max(-limit, turn))
  }
  for (let i = values.length - 1; i > 0; i--) if (!starts.has(i)) step(i, i - 1)
  for (let i = 1; i < values.length; i++) if (!starts.has(i)) step(i - 1, i)
}

type Interpolated = KeyframeTrack & { createInterpolant(): { evaluate(t: number): ArrayLike<number> } }

/** Sample only rotations along the original head's parent chain. Do this
 * once per take without posing the live rig, stepping cloth or loading
 * another model. Cache the angles, never a reference to the actor. */
function angles(driver: StudioModel, clip: AnimationClip, camera: RecastCamera, source: StoryClip) {
  const tracks = new Map(clip.tracks.map(t => [t.name, t as Interpolated]))
  const chain = []
  for (let bone: Object3D | null = driver.headAnchor ?? null; bone; bone = bone.parent) {
    const rest = driver.rest.get(bone)
    if (!rest) break
    chain.unshift({ bind: rest.restLocalQuat, sample: tracks.get(bone.name + '.quaternion')?.createInterpolant() })
  }
  const { values, cuts } = camera
  const fps = source.fps
  const yaw = new Float32Array(Math.ceil(clip.duration * fps) + 1)
  const starts = new Set<number>()
  const head = new Quaternion(), q = new Quaternion(), axis = new Vector3()
  let previous = -1
  for (let i = 0; i < yaw.length; ++i) {
    const t = Math.min(i / fps, clip.duration)
    const index = Math.min(values.length / 10 - 1, Math.floor(storyTime(source, t) * fps + 1e-6))
    for (let j = previous + 1; j <= index; ++j) {
      if (cuts.has(j)) starts.add(i)
    }
    previous = index
    head.identity()
    for (const { bind, sample } of chain)
      head.multiply(sample ? q.fromArray(sample.evaluate(t)) : bind)
    const face = driver.facingYaw(head)
    axis.set(0, 0, 1).applyQuaternion(q.fromArray(values, index * 10 + 3))
    yaw[i] = Math.atan2(axis.x * .65 + Math.sin(face), axis.z * .65 + Math.cos(face))
  }
  smoothHeading(yaw, starts, fps)
  return { yaw, starts }
}

export function storyHeading(driver: StudioModel, clip: AnimationClip,
  camera: RecastCamera, source: StoryClip, time: number) {
  if (!driver.headAnchor || !clip.tracks.length) return
  let result = cache.get(camera)
  if (!result) {
    result = angles(driver, clip, camera, source)
    cache.set(camera, result)
  }
  const { yaw, starts } = result
  const frame = Math.max(0, Math.min(yaw.length - 1, time * source.fps))
  // A time of 980 / 60 rounds back to 979.9999999999999. Match the
  // scenery and lens on the incoming tick rather than holding one more.
  const tick = Math.round(frame)
  if (Math.abs(frame - tick) <= 1e-6) return yaw[tick]
  const i = Math.floor(frame)
  return i + 1 === yaw.length || starts.has(i + 1) ? yaw[i]
    : yaw[i] + (frame - i) * delta(yaw[i], yaw[i + 1])
}
