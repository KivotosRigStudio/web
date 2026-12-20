import type { AnimationClip, KeyframeTrack, Mesh } from 'three'
import type { BackgroundData } from '../services/recastBackground'
import type { Shot } from './ExSequence'
import type { StudioModel } from './ModelLoader'

export interface RecastPart {
  action?: string
  clip: AnimationClip
  at: number
  span: number
  offset: number
  speed: number
  hold?: boolean
  mouth?: readonly (readonly [number, number | null])[]
}

export interface RecastCamera {
  original?: boolean
  shot: Shot
  values: Float32Array
  cuts: ReadonlySet<number>
}

export interface StoryClip {
  stage: string
  parts: readonly Pick<RecastPart, 'at' | 'span' | 'offset' | 'speed'>[]
  fps: number
  follow: boolean
}

/** Invert a Director edit for a full-length solo motion. In trimmed gaps,
 * hold the nearest visible frame, never an unrelated cut at the end. */
export function storyTime(clip: StoryClip | undefined, time: number) {
  if (!clip) return time
  let result = 0, distance = Infinity
  for (const part of clip.parts) {
    const local = Math.min(part.span, Math.max(0, (time - part.offset) / part.speed))
    const error = Math.abs(part.offset + local * part.speed - time)
    // First occurrence wins for a repeated take. At a shared boundary
    // only the incoming part owns the sample. Trim both ends to whole
    // background frames because the set is sampled with floor(t * fps).
    const inside = time >= part.offset - 1e-6 && time < part.offset + part.span * part.speed - 1e-6
    if (!inside && error >= distance - 1e-6) continue
    const first = Math.ceil(part.at * clip.fps - 1e-6) / clip.fps
    const last = (Math.ceil((part.at + part.span) * clip.fps - 1e-6) - 1) / clip.fps
    result = first > last ? part.at : Math.max(first, Math.min(part.at + local, last))
    if (inside) break
    distance = error
  }
  return result
}

export interface StoryAudio {
  url: string
  gain?: number
  parts: StoryClip['parts']
}

// Invert the same cuts as storyTime, with silence instead of a held frame in gaps.
export function storyAudioParts(clip: StoryClip | undefined, duration: number): StoryAudio['parts'] {
  if (!clip) return [{ at: 0, span: duration, offset: 0, speed: 1 }]
  const edges = [...new Set(clip.parts.flatMap(p => [p.offset, p.offset + p.span * p.speed]))].sort((a,b) => a-b)
  const parts = []
  for (let i = 0; i + 1 < edges.length; i++) {
    const at = edges[i]
    const source = clip.parts.find(p => p.offset <= at && at < p.offset + p.span * p.speed)
    if (source) parts.push({ at, span: edges[i+1] - at,
      offset: source.at + (at - source.offset) / source.speed, speed: 1 / source.speed })
  }
  return parts
}

export interface RecastTrack {
  scene: string
  role: string
  originalActor?: string
  initialWeapon?: 'motionB' | 'actorA' | 'hidden' | 'donorC'
  exParticles?: boolean
  exScene?: boolean
  ownedProp?: string
  /** Keep a requested time even if a prop finishes before any actor. */
  loadingDuration?: number
  /** A motion-only file lives exactly as long as the cast. Never add it to the upload library. */
  file?: File
  nativeClip?: { index: number; name: string; duration: number; story?: string }
  camera?: RecastCamera
  background?: BackgroundData
  audio?: StoryAudio
  storyClip?: StoryClip
  orbitFrom?: RecastCamera
  /** Keep the association when both the set and the camera are off. */
  storySource?: { scene: string; alternate: boolean; hasBackground: boolean }
  worldSpace?: boolean
  hideProps?: boolean
  parts?: readonly RecastPart[]
  windows?: readonly (readonly [number, number])[]
  exCopyOf?: number
  exSeat?: import('./ExPerformance').ExSeat
  surface?: string
  castScale?: KeyframeTrack
  separateCopies?: boolean
  pickupReady?: { track: RecastTrack; motion: string }
  pickup?: { idle?: { clip: AnimationClip; motion: string; file?: File; mouth?: RecastPart['mouth'] } }
}

// A successful draw is the only reliable completion signal for on-demand FX
// geometry. The previous canvas can remain visible for several animation frames.
const pendingDraws = new Set<() => void>()
export function onRecastDraw(ready: () => void) {
  pendingDraws.add(ready)
  return () => pendingDraws.delete(ready)
}
export function notifyRecastDraw() {
  for (const ready of [...pendingDraws]) {
    pendingDraws.delete(ready)
    ready()
  }
}

export function activePart(parts: readonly RecastPart[], time: number, duration: number) {
  // Half-open Director windows. At a cut, select the incoming key even when the
  // Float32 GLB duration is one ulp shorter than the authored boundary.
  for (let i = parts.length - 1; i >= 0; --i) {
    const part = parts[i]
    const end = part.at + part.span
    if (time + 1e-6 < part.at) continue
    if (time >= end - 1e-6 && !(Math.abs(duration - end) <= 1e-5 && time <= duration + 1e-5)) continue
    const local = part.offset + (part.hold ? 0 : Math.max(0, time - part.at) * part.speed)
    return { part, time: Math.min(part.clip.duration, local) }
  }
}

export function activeWindow(windows: RecastTrack['windows'], time: number, duration: number) {
  return !windows || windows.some(([a, b]) => time + 1e-6 >= a &&
    (time < b - 1e-6 || (b >= duration - 1e-5 && time <= duration + 1e-5)))
}

export function roleWindows(track: RecastTrack | undefined, duration: number): [number, number][] {
  if (track?.windows) return track.windows.map(([start, end]) => [start, end])
  if (track?.parts) return track.parts.map(p => [p.at, p.at + p.span])
  return duration > 0 ? [[0, duration]] : []
}

export function roleActive(track: RecastTrack | undefined, time: number, duration: number) {
  if (!track) return true
  return (!track.parts || !!activePart(track.parts, time, duration)) &&
    activeWindow(track.windows, time, track.exCopyOf ? Infinity : duration)
}

export function mouthCue(part: RecastPart, time: number) {
  const cues = part.mouth
  if (!cues) return
  for (let i = cues.length - 1; i >= 0; --i)
    if (cues[i][0] <= time + 1e-6) return cues[i][1]
  return null
}

function mouthNumber(mesh: Mesh) {
  const pattern = /mouth_(\d+)/i
  return Number((pattern.exec(mesh.name) ?? pattern.exec(mesh.parent?.name ?? ''))?.[1])
}

// Some library models use visibility morphs instead of an EX material atlas.
// Restore the bind state before every seek; never retain the previous actor's mouth.
export function applyMouthCue(model: StudioModel, tile: number | null) {
  const mouths = model.mouthMeshes
  let best = Infinity
  let distance = Infinity
  let count = 0, closed = 0
  const target = Math.abs(tile ?? 0)
  for (const mesh of mouths) {
    const weights = mesh.morphTargetInfluences, rest = model.restMouthWeights.get(mesh)
    if (!weights || !rest) continue
    for (let i = 0; i < weights.length; ++i) {
      weights[i] = rest[i]
      if (rest[i] > 0.5) closed++
      count++
    }
    const id = mouthNumber(mesh)
    const group = Math.floor(target / 100)
    if (id === target || (group >= 2 && group <= 7 && Math.floor(id / 100) === group)) {
      if (Math.abs(id - target) < distance) {
        distance = Math.abs(id - target)
        best = id
      }
    }
  }
  if (tile === null || !Number.isFinite(best)) return
  const hidden = closed * 2 >= count ? 1 : 0
  for (const mesh of mouths) {
    const id = mouthNumber(mesh)
    mesh.morphTargetInfluences?.fill(id === best ? 1 - hidden : hidden)
  }
}
