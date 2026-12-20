/**
 * Attaches the shared TimelineRuntime to the live preview / export paths.
 *
 * - Preview: SceneManager calls `syncStoryTimeline` each frame and advances the
 *   returned runtime with the wall-clock delta instead of stepping its own copy
 *   of the clock. Seeking the store (seekRevision / time mismatch) calls
 *   runtime.seek(time), which restores instances without replaying skipped cues.
 * - Export: GifExporter samples absolute director times; SceneManager feeds
 *   them through `captureStoryTimeline`, continuous frames cross boundaries
 *   and palette probes / jumps seek without dispatch.
 * - Diagnostics: `storyTimelineSnapshot` exposes the live state to the
 *   `window.kivotosRecast()` API; `timelineRuntimeProbe` builds an isolated
 *   runtime for malformed-graph checks (P1.4).
 */
import {
  TimelineRuntime,
  type ClipSampleState,
  type DirectorSample,
  type TimelineCueFiring,
  type TimelineDispatch,
  type TimelineGraph,
  type TimelineInstance,
  type TimelineIssue,
  type TimelineRuntimeOptions,
} from '../engine/TimelineClock'
import timelineData from '../data/storyTimelines.json' with { type: 'json' }

interface StoryTimelineFile {
  graphs: Record<string, TimelineGraph>
  scenes: Record<string, string>
}

const data = timelineData as unknown as StoryTimelineFile

export interface TimelineStateLike {
  time: number
  duration: number
  trimStart: number
  trimEnd: number
  speed: number
  loop: boolean
  seekRevision: number
}

export interface AttachedStoryTimeline {
  scene: string
  runtime: TimelineRuntime
  rangeStart: number
  rangeEnd: number
  seekRevision: number
}

let attached: AttachedStoryTimeline | undefined

/** Scene id (`scene/twinsturret-highlander-mg-op`) → graph root name. */
export function storyTimelineScenes(): Readonly<Record<string, string>> {
  return data.scenes
}

export function storyTimelineGraph(scene: string | undefined): TimelineGraph | undefined {
  if (!scene) return undefined
  const key = data.scenes[scene]
  return key ? data.graphs[key] : undefined
}

/** The runtime currently driving preview/export for `scene`, if it has a timeline graph. */
export function attachedStoryTimeline(scene?: string): TimelineRuntime | undefined {
  if (!attached) return undefined
  if (scene !== undefined && attached.scene !== scene) return undefined
  return attached.runtime
}

export function attachedStoryTimelineDetails(): AttachedStoryTimeline | undefined {
  return attached
}

function createAttached(
  scene: string,
  graph: TimelineGraph,
  start: number,
  end: number,
  state: TimelineStateLike,
): AttachedStoryTimeline {
  attached?.runtime.dispose()
  const runtime = new TimelineRuntime(graph, {
    start,
    end,
    fps: 60,
    speed: state.speed,
    loop: state.loop,
  })
  attached = { scene, runtime, rangeStart: start, rangeEnd: end, seekRevision: state.seekRevision }
  return attached
}

function validRange(state: TimelineStateLike): [number, number] {
  const start = state.trimStart * state.duration
  const end = state.trimEnd * state.duration
  return [start, end]
}

/**
 * Preview path. Returns undefined when the current performance has no timeline graph.
 * Recreates the runtime when the scene or trimmed range changes, seeks on a store
 * seekRevision change (or a time that is not on the runtime clock), and applies speed/loop.
 */
export function syncStoryTimeline(scene: string | undefined, state: TimelineStateLike): TimelineRuntime | undefined {
  const graph = storyTimelineGraph(scene)
  if (!scene || !graph) {
    detachStoryTimeline()
    return undefined
  }
  const [start, end] = validRange(state)
  let current = attached
  if (
    !current ||
    current.scene !== scene ||
    Math.abs(current.rangeStart - start) > 1e-7 ||
    Math.abs(current.rangeEnd - end) > 1e-7
  ) {
    current = createAttached(scene, graph, start, end, state)
    current.runtime.seek(state.time)
    return current.runtime
  }
  const runtime = current.runtime
  runtime.setSpeed(state.speed)
  runtime.setLoop(state.loop)
  if (current.seekRevision !== state.seekRevision || Math.abs(runtime.time - state.time) > 1e-7) {
    runtime.seek(state.time)
  }
  current.seekRevision = state.seekRevision
  return runtime
}

/** Release the attached runtime (call only when leaving a timeline scene / disposing). */
export function detachStoryTimeline(runtime?: TimelineRuntime) {
  if (!attached) return
  if (runtime && attached.runtime !== runtime) return
  attached.runtime.dispose()
  attached = undefined
}

/**
 * Export path. Follow an absolute director time for the posed output frame.
 * `continuous` frames (the capture loop) advance the runtime so crossed
 * boundaries dispatch exactly as in preview; jumps and palette probes seek.
 */
export function captureStoryTimeline(
  scene: string | undefined,
  state: TimelineStateLike,
  directorTime: number,
  continuous: boolean,
): TimelineRuntime | undefined {
  const graph = storyTimelineGraph(scene)
  if (!scene || !graph) return undefined
  const [start, end] = validRange(state)
  let current = attached
  if (
    !current ||
    current.scene !== scene ||
    Math.abs(current.rangeStart - start) > 1e-7 ||
    Math.abs(current.rangeEnd - end) > 1e-7
  ) {
    current = createAttached(scene, graph, start, end, state)
    current.runtime.seek(directorTime)
    current.seekRevision = state.seekRevision
    return current.runtime
  }
  const runtime = current.runtime
  runtime.setSpeed(state.speed)
  runtime.setLoop(false)
  current.seekRevision = state.seekRevision
  if (Math.abs(runtime.time - directorTime) <= 1e-7) {
    // Same instant: nothing to dispatch.
  } else if (continuous && directorTime > runtime.time && !runtime.ended) {
    runtime.play()
    runtime.advance((directorTime - runtime.time) / runtime.speed)
    runtime.pause()
  } else {
    runtime.seek(directorTime)
  }
  return runtime
}

export interface StoryTimelineSnapshot {
  scene: string
  time: number
  playing: boolean
  speed: number
  loop: boolean
  cycle: number
  ended: boolean
  issues: TimelineIssue[]
  directors: DirectorSample[]
  active: ClipSampleState[]
  activeInstances: TimelineInstance[]
  fired: TimelineCueFiring[]
  firedLength: number
  log: TimelineDispatch[]
  logLength: number
}

const LOG_TAIL = 240

/** JSON-safe diagnostic view of the attached runtime (browser acceptance, debugging). */
export function storyTimelineSnapshot(): StoryTimelineSnapshot | null {
  if (!attached) return null
  const runtime = attached.runtime
  const sample = runtime.sample()
  return {
    scene: attached.scene,
    time: runtime.time,
    playing: runtime.playing,
    speed: runtime.speed,
    loop: runtime.loop,
    cycle: runtime.cycle,
    ended: runtime.ended,
    issues: runtime.issues.map((issue) => ({ ...issue })),
    directors: sample.directors.map((d) => ({ ...d, via: d.via && { ...d.via } })),
    active: sample.active.map((a) => ({ ...a })),
    activeInstances: runtime.activeInstances().map((i) => ({ ...i })),
    fired: runtime.fired.slice(-LOG_TAIL).map((f) => ({ ...f })),
    firedLength: runtime.fired.length,
    log: runtime.log.slice(-LOG_TAIL).map((d) => ({ ...d })),
    logLength: runtime.log.length,
  }
}

/** Build an isolated runtime for malformed-graph / scheduling diagnostics. */
export function timelineRuntimeProbe(graph: TimelineGraph, options: TimelineRuntimeOptions = {}) {
  return new TimelineRuntime(graph, options)
}
