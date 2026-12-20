import { webAsset } from '../services/webRuntime'
import { Euler, LinearInterpolant, type AnimationClip, type Object3D, type TypedArray } from 'three'
import { gunzipSync, strFromU8 } from 'fflate'
import manifest from '../data/exDirectors.json' with { type: 'json' }
import seats from '../data/exCastSeats.json' with { type: 'json' }
import { fetchExAsset } from '../services/exAssetLoading'
import { curve, type Curve } from './ExDirectorCamera'

export const exVehicle = manifest.vehicle
export interface ExSeat {
  key: string
  student: string
  slot: string
  file: string
  clip: string
  windows: [number, number][]
  draws: number[]
  mouth: [number, number | null, number][]
}
const byShot = seats as unknown as Record<string, ExSeat[]>
export const exSeats = (id: string): ExSeat[] => Object.hasOwn(byShot, id) ? byShot[id] : []
export const exDataRoot = webAsset('ex-r98/')
const durations: Record<string, number> = manifest.durations
export const directorDuration = (id: string, duration: number) => durations[id] ?? duration

export async function readExData<T>(folder: string, id: string, signal?: AbortSignal): Promise<T> {
  const url = exDataRoot + folder + '/' + id.replace(':', '-') + '.json.gz'
  const response = await fetchExAsset(url, signal)
  if (!response.ok) throw Error('Missing EX '+folder+' '+id)
  const bytes = new Uint8Array(await response.arrayBuffer())
  signal?.throwIfAborted()
  return JSON.parse(strFromU8(bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes))
}

interface Field {
  path: string
  go: number
  attribute: number
  custom: number
  curves: Curve[]
  route: 'replace' | 'baked-actor' | 'baked-prop' | 'socket'
}
interface Segment {
  stage: number
  motion: number
  clip: number
  animator: number
  root: number
  begin: number
  end: number
  origin: number
  rate: number
  start: number
  stop: number
  fields: Field[]
}

const sourceTime = (s: Segment, time: number) => Math.min(s.stop, Math.max(s.start, (time - s.origin) * s.rate))
const extras = new WeakMap<AnimationClip, Segment[]>()

export function attachExCurves(clip: AnimationClip, segments: Segment[]) {
  extras.set(clip, segments)
  for (const s of segments) for (const field of s.fields) {
    if (field.route !== 'replace') continue
    const name = field.path.split('/').pop() + '.position'
    const candidates = clip.tracks.filter(track => track.name === name)
    if (candidates.length !== 1) throw Error('EX translation binding: ' + field.path)
    const track = candidates[0]
    // Some local translations exceed 8,000. Converting them to float32 loses more
    // than the entire positional tolerance even at exact key times.
    Object.assign(track, { createInterpolant(buffer?: TypedArray) {
      const ip = new LinearInterpolant(track.times, track.values, 3, buffer ?? new Float64Array(3))
      ip.evaluate = function(time) {
        const t = sourceTime(s, time)
        this.resultBuffer[0] = -curve(field.curves[0], t)
        this.resultBuffer[1] = curve(field.curves[1], t)
        this.resultBuffer[2] = curve(field.curves[2], t)
        return this.resultBuffer
      }
      return ip
    } })
  }
}

export function exactExTimes(clip: AnimationClip, seconds: number) {
  // build_jp_ex writes its 60 Hz grid and separate end key as GLB float32.
  // Restore authored times so a seek to n/60 never blends across a step.
  const tables = new Map<Float32Array, Float64Array>()
  for (const track of clip.tracks) {
    const times = track.times
    let corrected = tables.get(times)
    if (!corrected) {
      corrected = Float64Array.from(times, t => {
        if (Math.fround(seconds) === t) return seconds
        const tick = Math.round(t * 60) / 60
        return Math.fround(tick) === t ? tick : t
      })
      tables.set(times, corrected)
    }
    Object.assign(track, { times: corrected })
  }
}

export async function prepareExMotion(clip: AnimationClip, id: string, signal: AbortSignal, seconds: number) {
  exactExTimes(clip, seconds)
  clip.duration = directorDuration(id, clip.duration)
  if (manifest.motion.includes(id)) attachExCurves(clip, await readExData<Segment[]>('motion', id, signal))
}

const clean = (name: string) => name.replace(/\s/g, '_').replace(/[\[\].:/]/g, '')
function samePath(node: Object3D, path: string) {
  let cursor: Object3D | null = node
  const parts = path.split('/')
  for (let i = parts.length - 1; i >= 0; --i) {
    if (!cursor || clean(cursor.name) !== clean(parts[i])) return false
    cursor = cursor.parent
  }
  return true
}

interface Target { segment: Segment; field: Field; node: Object3D }
const targets = new WeakMap<Object3D, { clip: AnimationClip; bindings: Target[] }>()
const angles = new Euler()
const orders = ['ZYX', 'YZX', 'XZY', 'ZXY', 'YXZ', 'XYZ'] as const

/** Keep the native geometry for props. Only address additional joints on an exact target path. */
export function applyExJoints(clip: AnimationClip, time: number, root: Object3D) {
  const segments = extras.get(clip)
  if (!segments) return
  let bound = targets.get(root)
  if (bound?.clip !== clip) {
    const bindings: Target[] = []
    const driven = new Set(clip.tracks.map(t => t.name))
    for (const segment of segments) for (const field of segment.fields) {
      if (field.route !== 'baked-actor') continue
      const name = clean(field.path.split('/').pop()!)
      if (driven.has(name + '.' + ['', 'position', 'quaternion', 'scale', 'quaternion'][field.attribute])) continue
      const matches = root.getObjectsByProperty('name', name).filter(n => samePath(n, field.path))
      if (matches.length === 1) bindings.push({ segment, field, node: matches[0] })
    }
    bound = { clip, bindings }
    targets.set(root, bound)
  }
  for (const { segment: s, field: f, node } of bound.bindings) {
    if (time < s.begin || time >= s.end) continue
    const t = sourceTime(s, time)
    const x = curve(f.curves[0], t), y = curve(f.curves[1], t), z = curve(f.curves[2], t)
    if (f.attribute === 1) node.position.set(-x, y, z)
    else if (f.attribute === 2) node.quaternion.set(x, -y, -z, curve(f.curves[3], t)).normalize()
    else if (f.attribute === 3) node.scale.set(x, y, z)
    else node.quaternion.setFromEuler(angles.set(x*Math.PI/180, -y*Math.PI/180, -z*Math.PI/180, orders[f.custom]))
    node.updateWorldMatrix(true, true)
  }
}
