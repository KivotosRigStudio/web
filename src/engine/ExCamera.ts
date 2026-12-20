import { fetchExAsset } from '../services/exAssetLoading'
import { jpAssets } from '../services/jpAssets'
import { PerspectiveCamera, Quaternion, Vector3, type Object3D } from 'three'
import cuts from '../data/exCameraCuts.json' with { type: 'json' }
import type { Rect } from './exportSpec'
import { ExDirectorCamera, type DirectorCameraData } from './ExDirectorCamera'
import { readExData } from './ExPerformance'

export { exShot, firstExShot } from './ExSequence'
import type { Shot } from './ExSequence'

const loaded = new Map<Shot, Float32Array>()
const pending = new Map<Shot, Promise<void>>()
const directors = new WeakMap<Shot, ExDirectorCamera>()

export async function loadDirectorCamera(shot: Shot, signal: AbortSignal) {
  if (directors.has(shot)) return
  const data = await readExData<DirectorCameraData>('camera', shot.id, signal)
  directors.set(shot, new ExDirectorCamera(data))
}

export function isExShotLoaded(shot: Shot) {
  return directors.has(shot) || loaded.has(shot)
}

export function loadExShot(shot: Shot): Promise<void> {
  if (loaded.has(shot)) return Promise.resolve()
  const existing = pending.get(shot)
  if (existing) return existing
  const request = fetchExAsset(jpAssets.camera + shot.id + '.bin')
    .then(async (response) => {
      if (!response.ok) throw new Error('cameraLoadFailed')
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength !== (Math.round(shot.duration * shot.fps) + 1) * (shot.stride ?? 8) * 4)
        throw new Error('cameraLoadFailed')
      const values = new Float32Array(bytes)
      if (!values.every(Number.isFinite)) throw new Error('cameraLoadFailed')
      loaded.set(shot, values)
    })
    .finally(() => pending.delete(shot))
  pending.set(shot, request)
  return request
}

type CutSide = 'left' | 'right'
type ChannelCut = CutSide | { side: CutSide; keys: number[][] }
type CameraCut = { position?: ChannelCut; rotation?: ChannelCut; fov?: ChannelCut }
const cutFrames = cuts as Record<string, Record<number, CameraCut>>
type Samples = Float32Array | number[]

/** Bracket the requested time using only samples on the visible side of a Director cut. */
function cutRange(cut: ChannelCut, values: Float32Array, a: number, b: number, blend: number) {
  const side = typeof cut === 'string' ? cut : cut.side
  const base = side === 'left' ? a : b
  let from: Samples = values
  let fromIndex = base
  let fromTick = 0
  let to: Samples = values
  let toIndex = base
  let toTick = 32
  if (typeof cut !== 'string') {
    const tick = blend * 32
    for (const key of cut.keys) {
      if (key[0] > tick) {
        to = key
        toIndex = 1
        toTick = key[0]
        break
      }
      from = key
      fromIndex = 1
      fromTick = key[0]
    }
    // Between the last measured subframe and the discontinuity, stay on its measured side.
    if (side === 'right' && from === values) {
      from = to
      fromIndex = toIndex
    }
    if (side === 'left' && to === values) {
      to = from
      toIndex = fromIndex
    }
  }
  return { from, fromIndex, to, toIndex, mix: (blend * 32 - fromTick) / (toTick - fromTick) }
}

export class ExCamera {
  readonly camera = new PerspectiveCamera()
  private next = new Vector3()
  private nextRotation = new Quaternion()
  private groupRotation = new Quaternion()
  sample(shot: Shot, time: number, group: Object3D, crop: Rect, width: number, height: number,
    track?: { values: Float32Array; cuts: ReadonlySet<number> }) {
    if (!crop.width || !crop.height) return
    const director = !track && directors.get(shot)
    if (director) {
      const camera = director.sample(this.camera, time)
      group.localToWorld(camera.position)
      camera.quaternion.premultiply(group.getWorldQuaternion(this.groupRotation))
      camera.setViewOffset(crop.width, crop.height, -crop.x, -crop.y, width, height)
      return camera
    }
    const values = track?.values ?? loaded.get(shot)
    if (!values) return
    const stride = shot.stride ?? 8
    const last = values.length / stride - 1
    const rawFrame = Math.min(last, Math.max(0, time * shot.fps))
    // A time produced as tick / fps can fall a few ulps short of its hard cut.
    const tick = Math.round(rawFrame)
    const frame = Math.abs(rawFrame - tick) <= 2 * Number.EPSILON * Math.max(1, rawFrame) ? tick : rawFrame
    const first = Math.floor(frame)
    const blend = track?.cuts.has(first + 1) ? 0 : frame - first
    const a = first * stride,
      b = Math.min(last, first + 1) * stride
    const camera = this.camera
    camera.position.fromArray(values, a).lerp(this.next.fromArray(values, b), blend)
    camera.quaternion.fromArray(values, a + 3).slerp(this.nextRotation.fromArray(values, b + 3), blend)
    camera.fov = values[a + 7] + (values[b + 7] - values[a + 7]) * blend
    const cut = blend > 0 ? cutFrames[shot.id]?.[first] : undefined
    if (cut?.position) {
      const r = cutRange(cut.position, values, a, b, blend)
      camera.position.fromArray(r.from, r.fromIndex).lerp(this.next.fromArray(r.to, r.toIndex), r.mix)
    }
    if (cut?.rotation) {
      const r = cutRange(cut.rotation, values, a + 3, b + 3, blend)
      camera.quaternion.fromArray(r.from, r.fromIndex).slerp(this.nextRotation.fromArray(r.to, r.toIndex), r.mix)
    }
    if (cut?.fov) {
      const r = cutRange(cut.fov, values, a + 7, b + 7, blend)
      camera.fov = r.from[r.fromIndex] + (r.to[r.toIndex] - r.from[r.fromIndex]) * r.mix
    }
    group.localToWorld(camera.position)
    camera.quaternion.premultiply(group.getWorldQuaternion(this.groupRotation))
    camera.near = stride === 10 ? values[a + 8] + (values[b + 8] - values[a + 8]) * blend : shot.near
    camera.far = stride === 10 ? values[a + 9] + (values[b + 9] - values[a + 9]) * blend : shot.far
    // The final exported crop must see the authored vertical field of view.
    camera.setViewOffset(crop.width, crop.height, -crop.x, -crop.y, width, height)
    return camera
  }
}
