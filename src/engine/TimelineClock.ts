/**
 * Unified director clock and timeline scheduling (plan.md Phase 1).
 *
 * Pure data and logic: no Three.js, DOM or wall-clock access. Realtime preview
 * feeds wall-frame deltas into `advance`; offline capture uses the same
 * `stepPlaybackClock` + `sampleTimeline` through fixed frame times. Track
 * state is a pure function of director time, so speed only changes how many
 * director seconds a wall frame covers. One-shot cues and clip activations are
 * dispatched only when a forward step crosses their boundary; seeking rebuilds
 * the active instances at the target time without replaying skipped cues.
 *
 * Source evidence for the data model is in jp-runtime-analysis/reports/
 * highlander_runtime_round6.md (ControlPlayableAsset / nested Director) and the
 * global_story.sqlite `track` / `clip` / `nested_director` tables.
 */

export const TIMELINE_EPSILON = 1e-9

export type TimelineExtrapolation = 'none' | 'hold' | 'loop' | 'pingpong'

export interface TimelineClip {
  id: string | number
  /** Director time at which the clip starts. */
  start: number
  /** Director-time length. `Infinity` is an infinite clip. */
  duration: number
  /** Offset into the source asset before timeScale is applied. */
  clipIn?: number
  /** One director second advances the source asset by this much. */
  timeScale?: number
  /** Source (asset-local) duration used for extrapolation; defaults to duration * timeScale. */
  sourceDuration?: number
  extrapolation?: TimelineExtrapolation
  /** Runtime target identity in this director's scope (existing object, prefab instance, dynamic seat). */
  target?: string
  /** Control clip that drives a child director (its id in `TimelineGraph.directors`). */
  childDirector?: string
  /** Track kind override (animation / control / activation / notification / audio / ...). */
  kind?: string
  /** The source animation clip has no curves (a source-file defect, not an empty active interval). */
  empty?: boolean
  label?: string
  asset?: string | number
}

export interface TimelineTrack {
  id: string | number
  parentId?: string | number | null
  name?: string
  kind?: string
  muted?: boolean
  clips: readonly TimelineClip[]
}

export interface TimelineCue {
  id: string
  /** Director time at which the cue fires. */
  time: number
  kind?: string
  target?: string
  /** Optional lifetime of the created instance (FX burst, temporary object). */
  duration?: number
  payload?: unknown
}

export interface TimelineDirectorSpec {
  duration: number
  fps?: number
  tracks: readonly TimelineTrack[]
  cues?: readonly TimelineCue[]
  /** Ids of objects that exist in this director's scope. When present, clip/cue targets must resolve here. */
  targets?: readonly string[]
}

export interface TimelineGraph {
  root: string
  directors: Record<string, TimelineDirectorSpec>
}

export type TimelineIssueCode =
  | 'invalid_duration'
  | 'zero_duration'
  | 'invalid_time'
  | 'empty_animation'
  | 'missing_target'
  | 'unknown_child_director'

export interface TimelineIssue {
  code: TimelineIssueCode
  directorId: string
  trackId?: string | number
  clipId?: string | number
  cueId?: string
  target?: string
  message: string
}

export interface PreparedClip {
  directorId: string
  trackId: string | number
  clip: TimelineClip
  clipKind: string
  sourceDuration: number
  index: number
}

export interface PreparedCue {
  cue: TimelineCue
  index: number
}

export interface PreparedDirector {
  id: string
  spec: TimelineDirectorSpec
  clips: PreparedClip[]
  cues: PreparedCue[]
}

export interface PreparedTimeline {
  root: string
  directors: Record<string, PreparedDirector>
  issues: TimelineIssue[]
}

// ---------------------------------------------------------------------------
// Clip sampling
// ---------------------------------------------------------------------------

export interface ClipSample {
  clipId: string | number
  localTime: number
  cycle: number
}

/**
 * Sample a clip at an absolute director time.
 * A clip owns the half-open window [start, start + duration); boundaries are
 * compared with a small tolerance so 1e-16 offsets (e.g. the Float32 start of
 * the OP call-ins) and k/fps event times are not pushed onto the wrong frame.
 */
export function sampleClipAt(
  clip: TimelineClip,
  time: number,
  sourceDuration?: number,
): ClipSample | null {
  const timeScale = clip.timeScale ?? 1
  if (!(timeScale > 0) || !Number.isFinite(timeScale)) return null
  const start = clip.start
  const end = clip.duration === Infinity ? Infinity : start + clip.duration
  if (!(time >= start - TIMELINE_EPSILON)) return null
  if (end !== Infinity && !(time < end - TIMELINE_EPSILON)) return null

  let local = (clip.clipIn ?? 0) + (time - start) * timeScale
  const limit =
    sourceDuration !== undefined
      ? sourceDuration
      : clip.sourceDuration !== undefined
        ? clip.sourceDuration
        : clip.duration === Infinity
          ? Infinity
          : clip.duration * timeScale
  let cycle = 0
  if (Number.isFinite(limit) && limit > 0) {
    switch (clip.extrapolation ?? 'none') {
      case 'hold':
        local = Math.min(limit, Math.max(0, local))
        break
      case 'loop': {
        const wrapped = local % limit
        cycle = Math.floor(local / limit)
        local = wrapped < 0 ? wrapped + limit : wrapped
        break
      }
      case 'pingpong': {
        const period = 2 * limit
        cycle = Math.floor(local / period)
        let phase = local - cycle * period
        if (phase < 0) phase += period
        if (phase > limit) phase = period - phase
        local = phase
        break
      }
      default: {
        if (local < -TIMELINE_EPSILON || local > limit + TIMELINE_EPSILON) return null
        local = Math.min(limit, Math.max(0, local))
      }
    }
  } else if (Number.isFinite(limit) && limit <= 0) {
    // A zero-length source asset has one valid instant, never an infinite loop.
    if ((clip.extrapolation ?? 'none') === 'none') return null
    local = 0
  }
  return { clipId: clip.id, localTime: local, cycle }
}

// ---------------------------------------------------------------------------
// Director sampling
// ---------------------------------------------------------------------------

export interface DirectorSample {
  id: string
  localTime: number
  cycle: number
  duration: number
  via?: { trackId: string | number; clipId: string | number }
}

export interface ClipSampleState extends ClipSample {
  directorId: string
  trackId: string | number
  kind: string
  target?: string
  label?: string
  childDirector?: string
}

export interface TimelineSample {
  time: number
  directors: DirectorSample[]
  active: ClipSampleState[]
}

/** Muted tracks propagate to every descendant track in the same director. */
export function mutedTrackIds(spec: TimelineDirectorSpec): Set<string | number> {
  const byId = new Map(spec.tracks.map((t) => [t.id, t]))
  const memo = new Map<string | number, boolean>()
  const visit = (id: string | number, seen: Set<string | number>): boolean => {
    const cached = memo.get(id)
    if (cached !== undefined) return cached
    const track = byId.get(id)
    if (!track || seen.has(id)) return false
    seen.add(id)
    const inherited = track.parentId != null ? visit(track.parentId, seen) : false
    const muted = !!(track.muted || inherited)
    memo.set(id, muted)
    return muted
  }
  const muted = new Set<string | number>()
  for (const track of spec.tracks) if (visit(track.id, new Set())) muted.add(track.id)
  return muted
}

/**
 * Validate the graph and remove unusable clips/cues from `clips`/`cues`.
 * Invalid items stay in `issues` with their director/track/clip/cue id; they
 * are never bound to another target and never scheduled.
 */
export function prepareTimeline(graph: TimelineGraph): PreparedTimeline {
  const directors: Record<string, PreparedDirector> = {}
  const issues: TimelineIssue[] = []

  for (const [directorId, spec] of Object.entries(graph.directors)) {
    if (typeof spec.duration !== 'number' || !(spec.duration > 0) || !Number.isFinite(spec.duration)) {
      issues.push({
        code: 'invalid_duration',
        directorId,
        message: `director ${directorId} has an unusable duration (${String(spec.duration)})`,
      })
    }
    const muted = mutedTrackIds(spec)
    const targets = Array.isArray(spec.targets) ? new Set(spec.targets) : undefined
    const clips: PreparedClip[] = []
    for (const track of spec.tracks) {
      if (muted.has(track.id)) continue
      for (const clip of track.clips) {
        const kind = clip.kind ?? track.kind ?? 'other'
        let bad = false
        const fail = (code: TimelineIssueCode, message: string) => {
          bad = true
          issues.push({
            code,
            directorId,
            trackId: track.id,
            clipId: clip.id,
            target: clip.target,
            message,
          })
        }
        if (typeof clip.start !== 'number' || !Number.isFinite(clip.start) || clip.start < 0) {
          fail('invalid_time', `clip ${String(clip.id)} has an invalid start ${String(clip.start)}`)
        }
        if (typeof clip.duration !== 'number' || Number.isNaN(clip.duration) || clip.duration < 0 ||
            (clip.duration !== Infinity && !Number.isFinite(clip.duration))) {
          fail('invalid_duration', `clip ${String(clip.id)} has an invalid duration ${String(clip.duration)}`)
        } else if (clip.duration === 0) {
          fail('zero_duration', `clip ${String(clip.id)} has zero length; it is not activated`)
        }
        if (clip.clipIn !== undefined && !Number.isFinite(clip.clipIn)) {
          fail('invalid_time', `clip ${String(clip.id)} has a non-finite clipIn`)
        }
        if (clip.timeScale !== undefined && !(clip.timeScale > 0 && Number.isFinite(clip.timeScale))) {
          fail('invalid_duration', `clip ${String(clip.id)} has an invalid timeScale ${String(clip.timeScale)}`)
        }
        if (clip.empty === true || (kind === 'animation' && clip.sourceDuration === 0)) {
          fail('empty_animation', `clip ${String(clip.id)} has an empty animation source`)
        }
        if (clip.target !== undefined && targets && !targets.has(clip.target)) {
          fail('missing_target', `clip ${String(clip.id)} targets unknown object ${clip.target}`)
        }
        if (clip.childDirector !== undefined && !graph.directors[clip.childDirector]) {
          fail('unknown_child_director', `clip ${String(clip.id)} drives unknown director ${clip.childDirector}`)
        }
        if (bad) continue
        const child = clip.childDirector !== undefined ? graph.directors[clip.childDirector] : undefined
        const rawSource =
          clip.sourceDuration !== undefined
            ? clip.sourceDuration
            : child && Number.isFinite(child.duration) && child.duration > 0
              ? child.duration
              : clip.duration === Infinity
                ? Infinity
                : clip.duration * (clip.timeScale ?? 1)
        if (rawSource !== Infinity && (!Number.isFinite(rawSource) || rawSource < 0)) {
          fail('invalid_duration', `clip ${String(clip.id)} has an invalid source duration ${String(rawSource)}`)
        }
        if (bad) continue
        clips.push({ directorId, trackId: track.id, clip, clipKind: kind, sourceDuration: rawSource, index: clips.length })
      }
    }
    const cues: PreparedCue[] = []
    for (const cue of spec.cues ?? []) {
      let bad = false
      if (typeof cue.time !== 'number' || !Number.isFinite(cue.time) || cue.time < 0) {
        bad = true
        issues.push({ code: 'invalid_time', directorId, cueId: cue.id, target: cue.target,
          message: `cue ${cue.id} has an invalid time ${String(cue.time)}` })
      }
      if (cue.duration !== undefined && (!Number.isFinite(cue.duration) || cue.duration < 0)) {
        bad = true
        issues.push({ code: 'invalid_duration', directorId, cueId: cue.id, target: cue.target,
          message: `cue ${cue.id} has an invalid lifetime ${String(cue.duration)}` })
      }
      if (cue.target !== undefined && targets && !targets.has(cue.target)) {
        bad = true
        issues.push({ code: 'missing_target', directorId, cueId: cue.id, target: cue.target,
          message: `cue ${cue.id} targets unknown object ${cue.target}` })
      }
      if (!bad) cues.push({ cue, index: cues.length })
    }
    directors[directorId] = { id: directorId, spec, clips, cues }
  }
  return { root: graph.root, directors, issues }
}

/**
 * Sample the full director tree at root director time `time`.
 * Child directors are driven by the control clip that names them; their local
 * time is the clip's sampled local time. A child whose control clip is muted,
 * invalid, outside its window or extrapolated out of range is not present.
 */
export function sampleTimeline(prepared: PreparedTimeline, time: number, rootCycle = 0): TimelineSample {
  const directors: DirectorSample[] = []
  const active: ClipSampleState[] = []
  const visited = new Set<string>()

  const visit = (id: string, localTime: number, cycle: number, via?: DirectorSample['via']) => {
    const director = prepared.directors[id]
    if (!director || visited.has(id)) return
    visited.add(id)
    directors.push({ id, localTime, cycle, duration: director.spec.duration, via })
    for (const preparedClip of director.clips) {
      const clip = preparedClip.clip
      const sampled = sampleClipAt(clip, localTime, preparedClip.sourceDuration)
      if (!sampled) continue
      active.push({
        ...sampled,
        directorId: id,
        trackId: preparedClip.trackId,
        kind: preparedClip.clipKind,
        target: clip.target,
        label: clip.label,
        childDirector: clip.childDirector,
      })
      if (clip.childDirector) {
        visit(clip.childDirector, sampled.localTime, sampled.cycle, { trackId: preparedClip.trackId, clipId: clip.id })
      }
    }
  }
  visit(prepared.root, time, rootCycle)
  return { time, directors, active }
}

// ---------------------------------------------------------------------------
// Clock stepping
// ---------------------------------------------------------------------------

export interface PlaybackClockInput {
  time: number
  /** Wall-clock (or frame) delta in seconds. */
  dt: number
  speed: number
  start: number
  end: number
  loop: boolean
}

export interface PlaybackSegment {
  from: number
  to: number
  /** A wrap re-enters the loop range: boundaries exactly at `from` belong to the new cycle. */
  includeFrom: boolean
  /** Cycle offset relative to the clock before this step. */
  cycle: number
}

export interface PlaybackStep {
  time: number
  ended: boolean
  wrapped: boolean
  wraps: number
  segments: PlaybackSegment[]
}

/**
 * Advance a director clock without mutating the caller's state.
 * `time` is clamped to [start, end]. A loop wraps on reaching `end`; a
 * non-looping clock stops exactly at `end`. Segments list every forward
 * range covered (including each complete cycle for large deltas) so a
 * scheduler can dispatch all crossed boundaries in order.
 */
export function stepPlaybackClock(input: PlaybackClockInput): PlaybackStep {
  const { speed, start, end, loop } = input
  const span = end - start
  let time = Math.min(end, Math.max(start, input.time))
  if (!(input.dt > 0) || !(speed > 0) || !Number.isFinite(speed) || !(span > 0) || !Number.isFinite(span)) {
    return { time, ended: !loop && time >= end - TIMELINE_EPSILON, wrapped: false, wraps: 0, segments: [] }
  }
  let remaining = input.dt * speed
  const segments: PlaybackSegment[] = []

  if (!loop) {
    const to = Math.min(end, time + remaining)
    const ended = to >= end - TIMELINE_EPSILON
    const final = ended ? end : to
    if (ended || to > time) segments.push({ from: time, to: final, includeFrom: false, cycle: 0 })
    return { time: final, ended, wrapped: false, wraps: 0, segments }
  }

  let wraps = 0
  let cycle = 0
  let t = time
  let includeFrom = false
  if (t >= end - TIMELINE_EPSILON) {
    // Advancing while sitting on the exclusive end starts the next cycle.
    t = start
    wraps = 1
    cycle = 1
    includeFrom = true
  }
  for (;;) {
    const room = end - t
    if (remaining < room - TIMELINE_EPSILON) {
      const to = t + Math.max(0, remaining)
      segments.push({ from: t, to, includeFrom, cycle })
      return { time: to, ended: false, wrapped: wraps > 0, wraps, segments }
    }
    segments.push({ from: t, to: end, includeFrom, cycle })
    remaining -= room
    wraps += 1
    cycle += 1
    t = start
    includeFrom = true
    if (remaining <= TIMELINE_EPSILON) {
      // Landed exactly on the next cycle start: still dispatch its start boundaries.
      segments.push({ from: start, to: start, includeFrom: true, cycle })
      return { time: start, ended: false, wrapped: true, wraps, segments }
    }
  }
}

/** Smallest non-negative output frame whose time is at or after `seconds`. */
export function firstFrameAtOrAfter(seconds: number, fps: number) {
  if (!(fps > 0) || !Number.isFinite(fps)) throw Error('invalid_fps')
  return Math.max(0, Math.ceil(seconds * fps - 1e-6))
}

/** Director time sampled by output frame `frame` (export uses the same formula). */
export function frameTimeAt(frame: number, fps: number, start = 0, speed = 1) {
  return start + (frame * speed) / fps
}

/** Output frame on which a director-time event first becomes due. */
export function eventFrameAt(eventTime: number, fps: number, start = 0, speed = 1) {
  return firstFrameAtOrAfter((eventTime - start) / speed, fps)
}

// ---------------------------------------------------------------------------
// Runtime: dispatch, instances, seeking
// ---------------------------------------------------------------------------

export interface TimelineCueFiring {
  cueId: string
  kind?: string
  target?: string
  /** Director time of the cue boundary. */
  time: number
  cycle: number
  /** Clock time after the step that emitted the cue. */
  emittedAt: number
  frame?: number
  instanceId?: string
  payload?: unknown
}

export interface TimelineInstance {
  id: string
  occurrence: number
  type: 'clip' | 'cue'
  directorId: string
  trackId?: string | number
  clipId?: string | number
  cueId?: string
  target?: string
  kind?: string
  label?: string
  /** Director time at which this occurrence became active (or was restored). */
  activeSince: number
  cycle: number
  restored: boolean
  releasedAt?: number
  releasedBy?: 'clip-end' | 'cue-end' | 'timeline-end' | 'seek' | 'dispose'
}

export type TimelineDispatchType = 'activate' | 'deactivate' | 'cue' | 'release'

export interface TimelineDispatch {
  type: TimelineDispatchType
  directorId: string
  time: number
  emittedAt: number
  cycle: number
  trackId?: string | number
  clipId?: string | number
  cueId?: string
  target?: string
  kind?: string
  label?: string
  duration?: number
  instanceId?: string
  occurrence?: number
  payload?: unknown
  reason?: string
  frame?: number
}

export interface TimelineAdvance {
  from: number
  to: number
  wrapped: boolean
  wraps: number
  ended: boolean
  dispatches: TimelineDispatch[]
  sample: TimelineSample
}

export interface TimelineRuntimeOptions {
  /** Initial director time (default rangeStart). */
  time?: number
  speed?: number
  playing?: boolean
  loop?: boolean
  /** Trim window in director seconds; defaults to [0, root duration]. */
  start?: number
  end?: number
  fps?: number
}

interface TimelineBoundary {
  type: 'deactivate' | 'release-cue' | 'activate' | 'cue'
  priority: number
  order: number
  time: number
  directorId: string
  trackId?: string | number
  clipId?: string | number
  cueId?: string
  target?: string
  kind?: string
  label?: string
  duration?: number
  payload?: unknown
}

function buildBoundaries(root: PreparedDirector): TimelineBoundary[] {
  const list: TimelineBoundary[] = []
  let order = 0
  for (const preparedClip of root.clips) {
    const clip = preparedClip.clip
    list.push({
      type: 'activate', priority: 2, order: order++, time: clip.start, directorId: root.id,
      trackId: preparedClip.trackId, clipId: clip.id, target: clip.target, kind: preparedClip.clipKind, label: clip.label,
    })
    if (clip.duration !== Infinity) {
      list.push({
        type: 'deactivate', priority: 0, order: order++, time: clip.start + clip.duration, directorId: root.id,
        trackId: preparedClip.trackId, clipId: clip.id, target: clip.target, kind: preparedClip.clipKind, label: clip.label,
      })
    }
  }
  for (const preparedCue of root.cues) {
    const cue = preparedCue.cue
    list.push({
      type: 'cue', priority: 3, order: order++, time: cue.time, directorId: root.id, cueId: cue.id, target: cue.target,
      kind: cue.kind ?? 'cue', duration: cue.duration ?? 0, payload: cue.payload,
    })
    if ((cue.duration ?? 0) > 0) {
      list.push({
        type: 'release-cue', priority: 1, order: order++, time: cue.time + cue.duration!, directorId: root.id,
        cueId: cue.id, target: cue.target, kind: cue.kind ?? 'cue',
      })
    }
  }
  list.sort((a, b) => a.time - b.time || a.priority - b.priority || a.order - b.order)
  return list
}

/**
 * Stateful director clock + event scheduler for one timeline graph.
 *
 * Ordering at equal director times is fixed for every segment:
 *   clip deactivation -> cue-span release -> clip activation -> new cue.
 * Within one kind, source track/clip/cue order is kept. Instances are created
 * on activation and released on the end boundary, on cue-span expiry, on the
 * timeline end (`ended`), or on dispose. Seeking creates restored instances
 * without emitting activate/cue dispatches and never replays skipped cues.
 */
export class TimelineRuntime {
  readonly graph: TimelineGraph
  readonly prepared: PreparedTimeline
  readonly issues: TimelineIssue[]
  readonly rangeStart: number
  readonly rangeEnd: number
  readonly instances: TimelineInstance[] = []
  readonly fired: TimelineCueFiring[] = []
  readonly log: TimelineDispatch[] = []
  loop: boolean
  speed: number
  playing: boolean
  time: number
  cycle = 0
  ended = false
  readonly fps: number
  private startPending = false
  private occurrence = 0
  private readonly boundaries: TimelineBoundary[]

  constructor(graph: TimelineGraph, options: TimelineRuntimeOptions = {}) {
    this.graph = graph
    this.prepared = prepareTimeline(graph)
    this.issues = this.prepared.issues
    const root = this.prepared.directors[graph.root]
    const duration = root && Number.isFinite(root.spec.duration) && root.spec.duration > 0 ? root.spec.duration : 0
    this.rangeEnd = options.end !== undefined ? options.end : duration
    this.rangeStart = options.start !== undefined ? options.start : 0
    this.fps = options.fps ?? root?.spec.fps ?? 60
    this.speed = options.speed ?? 1
    this.loop = options.loop ?? false
    this.playing = false
    this.time = this.rangeStart
    this.boundaries = root ? buildBoundaries(root) : []
    this.seek(options.time ?? this.rangeStart)
    if (options.playing) this.play()
  }

  sample(time = this.time, cycle = this.cycle): TimelineSample {
    return sampleTimeline(this.prepared, time, cycle)
  }

  activeInstances(): TimelineInstance[] {
    return this.instances.filter((instance) => instance.releasedAt === undefined)
  }

  private nextId() {
    return `instance-${++this.occurrence}`
  }

  private release(instance: TimelineInstance, reason: NonNullable<TimelineInstance['releasedBy']>, at: number) {
    if (instance.releasedAt !== undefined) return
    instance.releasedAt = at
    instance.releasedBy = reason
  }

  /**
   * Keep clip instances in sync with sampled state. This covers clips of child
   * directors (their local-time boundaries are not root boundaries) and any
   * state restored by seeking. It emits no activation/cue dispatch.
   */
  private reconcileInstances(time: number) {
    const keyOf = (item: { directorId: string; trackId?: string | number; clipId?: string | number }) =>
      `${item.directorId}\u0000${String(item.trackId)}\u0000${String(item.clipId)}`
    const sample = this.sample(time, this.cycle)
    const present = new Set(sample.active.map(keyOf))
    for (const state of sample.active) {
      const key = keyOf(state)
      if (this.activeInstances().some((item) => item.type === 'clip' && keyOf(item) === key)) continue
      this.instances.push({
        id: this.nextId(), occurrence: this.occurrence, type: 'clip', directorId: state.directorId,
        trackId: state.trackId, clipId: state.clipId, target: state.target, kind: state.kind,
        label: state.label, activeSince: time, cycle: this.cycle, restored: true,
      })
    }
    for (const instance of this.activeInstances()) {
      if (instance.type === 'clip' && !present.has(keyOf(instance))) this.release(instance, 'clip-end', time)
    }
  }

  private restoreAt(time: number) {
    this.instances.length = 0
    const sample = this.sample(time, 0)
    for (const state of sample.active) {
      this.instances.push({
        id: this.nextId(), occurrence: this.occurrence, type: 'clip', directorId: state.directorId,
        trackId: state.trackId, clipId: state.clipId, target: state.target, kind: state.kind, label: state.label,
        activeSince: time, cycle: 0, restored: true,
      })
    }
    const root = this.prepared.directors[this.graph.root]
    if (root) {
      for (const preparedCue of root.cues) {
        const cue = preparedCue.cue
        const life = cue.duration ?? 0
        if (life > 0 && time >= cue.time - TIMELINE_EPSILON && time < cue.time + life - TIMELINE_EPSILON) {
          this.instances.push({
            id: this.nextId(), occurrence: this.occurrence, type: 'cue', directorId: root.id, cueId: cue.id,
            target: cue.target, kind: cue.kind ?? 'cue', activeSince: cue.time, cycle: 0, restored: true,
          })
        }
      }
    }
  }

  /** Rebuild scheduler state at `time` without dispatching skipped boundaries. */
  seek(time: number) {
    const clamped = Math.min(this.rangeEnd, Math.max(this.rangeStart, Number.isFinite(time) ? time : this.rangeStart))
    this.time = clamped
    this.cycle = 0
    this.startPending = clamped <= this.rangeStart + TIMELINE_EPSILON
    this.ended = !this.loop && clamped >= this.rangeEnd - TIMELINE_EPSILON
    this.playing = false
    this.restoreAt(clamped)
    this.reconcileInstances(clamped)
    return {
      time: clamped,
      ended: this.ended,
      sample: this.sample(clamped, 0),
      activeInstances: this.activeInstances().map((instance) => ({ ...instance })),
    }
  }

  /** Start playback. Pressing play on a finished non-looping clock restarts at rangeStart. */
  play() {
    if (!this.loop && this.time >= this.rangeEnd - TIMELINE_EPSILON) {
      this.seek(this.rangeStart)
      this.ended = false
      this.playing = false
    }
    this.playing = true
    return this
  }

  pause() {
    this.playing = false
    return this
  }

  setSpeed(speed: number) {
    if (!(speed > 0) || !Number.isFinite(speed)) throw Error('invalid_speed')
    this.speed = speed
    return this
  }

  setLoop(loop: boolean) {
    this.loop = loop
    if (!loop) this.ended = this.time >= this.rangeEnd - TIMELINE_EPSILON
    return this
  }

  /** Release all active instances without firing anything (dispose path). */
  dispose() {
    this.playing = false
    for (const instance of this.activeInstances()) this.release(instance, 'dispose', this.time)
  }

  private applyBoundary(
    boundary: TimelineBoundary,
    cycle: number,
    emittedAt: number,
    dispatches: TimelineDispatch[],
  ) {
    // The output frame on which this boundary first becomes due at the current
    // speed. For a fixed-rate run this equals the tick that first reaches it.
    const frame = eventFrameAt(boundary.time, this.fps, this.rangeStart, this.speed)
    if (boundary.type === 'activate') {
      let instance = this.activeInstances().find((item) =>
        item.type === 'clip' && item.directorId === boundary.directorId &&
        item.trackId === boundary.trackId && item.clipId === boundary.clipId)
      if (!instance) {
        instance = {
          id: this.nextId(), occurrence: this.occurrence, type: 'clip', directorId: boundary.directorId,
          trackId: boundary.trackId, clipId: boundary.clipId, target: boundary.target, kind: boundary.kind,
          label: boundary.label, activeSince: boundary.time, cycle, restored: false,
        }
        this.instances.push(instance)
      }
      dispatches.push({
        type: 'activate', directorId: boundary.directorId, time: boundary.time, emittedAt, cycle,
        trackId: boundary.trackId, clipId: boundary.clipId, target: boundary.target, kind: boundary.kind,
        label: boundary.label, instanceId: instance.id, occurrence: instance.occurrence, frame,
      })
      return
    }
    if (boundary.type === 'deactivate') {
      let instanceId: string | undefined
      for (const instance of this.activeInstances()) {
        if (instance.type === 'clip' && instance.directorId === boundary.directorId &&
            instance.trackId === boundary.trackId && instance.clipId === boundary.clipId) {
          this.release(instance, 'clip-end', boundary.time)
          instanceId = instance.id
        }
      }
      dispatches.push({
        type: 'deactivate', directorId: boundary.directorId, time: boundary.time, emittedAt, cycle,
        trackId: boundary.trackId, clipId: boundary.clipId, target: boundary.target, kind: boundary.kind,
        label: boundary.label, instanceId, frame, reason: 'clip-end',
      })
      return
    }
    if (boundary.type === 'release-cue') {
      for (const instance of this.activeInstances()) {
        if (instance.type === 'cue' && instance.directorId === boundary.directorId && instance.cueId === boundary.cueId) {
          this.release(instance, 'cue-end', boundary.time)
        }
      }
      dispatches.push({
        type: 'release', directorId: boundary.directorId, time: boundary.time, emittedAt, cycle,
        cueId: boundary.cueId, target: boundary.target, kind: boundary.kind, frame, reason: 'cue-end',
      })
      return
    }
    let instance: TimelineInstance | undefined
    if ((boundary.duration ?? 0) > 0) {
      instance = {
        id: this.nextId(), occurrence: this.occurrence, type: 'cue', directorId: boundary.directorId,
        cueId: boundary.cueId, target: boundary.target, kind: boundary.kind, activeSince: boundary.time,
        cycle, restored: false,
      }
      this.instances.push(instance)
    }
    this.fired.push({
      cueId: boundary.cueId!, kind: boundary.kind, target: boundary.target, time: boundary.time, cycle,
      emittedAt, frame, instanceId: instance?.id, payload: boundary.payload,
    })
    dispatches.push({
      type: 'cue', directorId: boundary.directorId, time: boundary.time, emittedAt, cycle,
      cueId: boundary.cueId, target: boundary.target, kind: boundary.kind, duration: boundary.duration,
      instanceId: instance?.id, payload: boundary.payload, frame,
    })
  }

  private releaseRemaining(dispatches: TimelineDispatch[]) {
    const frame = eventFrameAt(this.time, this.fps, this.rangeStart, this.speed)
    for (const instance of this.activeInstances()) {
      this.release(instance, 'timeline-end', this.time)
      dispatches.push({
        type: 'release', directorId: instance.directorId, time: this.time, emittedAt: this.time,
        cycle: this.cycle, trackId: instance.trackId, clipId: instance.clipId, cueId: instance.cueId,
        target: instance.target, kind: instance.kind, label: instance.label, instanceId: instance.id,
        occurrence: instance.occurrence, reason: 'timeline-end', frame,
      })
    }
  }

  /**
   * Advance by a wall-clock delta. Returns every boundary crossed during this
   * step in order; a paused or ended clock advances nothing and emits nothing.
   */
  advance(dt: number): TimelineAdvance {
    const from = this.time
    const idle: TimelineAdvance = {
      from, to: from, wrapped: false, wraps: 0, ended: this.ended, dispatches: [],
      sample: this.sample(this.time, this.cycle),
    }
    if (!this.playing || !(dt > 0) || !(this.rangeEnd > this.rangeStart)) return idle
    const step = stepPlaybackClock({
      time: from, dt, speed: this.speed, start: this.rangeStart, end: this.rangeEnd, loop: this.loop,
    })
    const dispatches: TimelineDispatch[] = []
    const baseCycle = this.loop ? this.cycle : 0
    for (let index = 0; index < step.segments.length; index++) {
      const segment = step.segments[index]
      const includeFrom = segment.includeFrom ||
        (index === 0 && this.startPending && Math.abs(segment.from - this.rangeStart) <= TIMELINE_EPSILON)
      const cycle = this.loop ? baseCycle + segment.cycle : 0
      for (const boundary of this.boundaries) {
        const inside = includeFrom
          ? boundary.time >= segment.from - TIMELINE_EPSILON && boundary.time <= segment.to + TIMELINE_EPSILON
          : boundary.time > segment.from + TIMELINE_EPSILON && boundary.time <= segment.to + TIMELINE_EPSILON
        if (!inside) continue
        this.applyBoundary(boundary, cycle, step.time, dispatches)
      }
    }
    this.startPending = false
    this.time = step.time
    if (this.loop) this.cycle = baseCycle + step.wraps
    this.reconcileInstances(this.time)
    if (step.ended) {
      this.ended = true
      this.playing = false
      this.releaseRemaining(dispatches)
    } else this.ended = false
    this.log.push(...dispatches)
    return {
      from, to: this.time, wrapped: step.wrapped, wraps: step.wraps, ended: this.ended,
      dispatches, sample: this.sample(this.time, this.cycle),
    }
  }
}
