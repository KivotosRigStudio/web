import { onRecastDraw, roleActive, roleWindows } from '../engine/RecastTrack'
import type { MountedProp } from '../engine/PropTypes'
import { createSlot, initialRuntime, useStudioStore as store, type CameraPreset, type Slot } from '../store/useStudioStore'
import { snapshotModels } from './wikiCatalog'

// Keep the donor implementation available for offline compatibility testing.
export const headSwapEnabled = false

export interface PlayOptions {
  actors?: Readonly<Record<string, string>>
  heads?: Readonly<Record<string, string>>
  signal?: AbortSignal
  camera?: boolean | 'original'
  background?: boolean
  playing?: boolean
  loop?: boolean
}
export interface CastStage {
  slots: Slot[]
  props?: MountedProp[]
  preset?: CameraPreset
  duration: number
  wide?: boolean
  chain?: boolean
}

function actorKey(id?: string) {
  if (typeof id !== 'string' || !id) return
  const s = store.getState()
  if (id.startsWith('local:')) return !id.startsWith('local:motion:') && s.localFiles[id] ? id : undefined
  const key = id.normalize('NFKC')
  // JP labels occasionally use an ASCII character where the library uses a full-width one.
  return s.models.find(m => m.id.normalize('NFKC') === key)?.id ??
    snapshotModels.find(m => m.id.normalize('NFKC') === key)?.id
}

export const knownActor = (id: string) => !!actorKey(id)

function requireActor(id: string) {
  const key = actorKey(id)
  if (!key) throw Error('unknown_recast_actor:' + id)
  return key
}

export function roleSlot(id: number, scene: string, role: string, source: string | undefined, options: PlayOptions) {
  const state = store.getState()
  const originalActor = actorKey(source)
  const actor = options.actors?.[role] ?? originalActor ?? state.slots.find(s => s.id === state.activeId)?.actor
  if (!actor) throw Error('missing_recast_actor')
  const slot = createSlot(id, requireActor(actor))
  const head = headSwapEnabled ? options.heads?.[role] : undefined
  if (head !== undefined) slot.headActor = requireActor(head)
  slot.recast = { scene, role, originalActor: originalActor ?? slot.actor }
  slot.rig.rootMode = 'prop-locked'
  return slot
}

export function castSnapshot() {
  const { slots, runtime, timeline } = store.getState()
  return slots.map(slot => ({
    slot: slot.id, scene: slot.recast?.scene, role: slot.recast?.role,
    actor: slot.actor, headActor: slot.headActor, headStatus: runtime[slot.id]?.headStatus,
    clip: slot.clip, status: runtime[slot.id]?.status ?? 'loading',
    position: [...slot.position],
    active: roleActive(slot.recast, timeline.time, timeline.duration),
    windows: roleWindows(slot.recast, timeline.duration),
  }))
}

// Resolve every input before installing a new performance. A failed or outdated
// request cannot leave half a cast, lose the previous prop, or start playback.
let pending: AbortController | undefined
export async function stagePerformance(options: PlayOptions, build: (signal: AbortSignal) => Promise<CastStage>) {
  options.signal?.throwIfAborted()
  pending?.abort()
  const controller = new AbortController()
  pending = controller
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
  const unsubscribe = store.subscribe((s, old) => {
    if (s.activeId !== old.activeId || s.joint !== old.joint || s.localFiles !== old.localFiles ||
      s.slots.length !== old.slots.length || s.props.length !== old.props.length ||
      s.slots.some((slot, i) => {
        const prev = old.slots[i]
        return slot.id !== prev.id || slot.actor !== prev.actor || slot.headActor !== prev.headActor || slot.motion !== prev.motion ||
          slot.clipSelectionRevision !== prev.clipSelectionRevision || slot.externalClips !== prev.externalClips ||
          slot.rig !== prev.rig || slot.position !== prev.position || slot.rotation !== prev.rotation ||
          slot.scale !== prev.scale || slot.weapon !== prev.weapon || slot.halo !== prev.halo
      }) || s.props.some((p, i) => p.id !== old.props[i].id ||
        (p !== old.props[i] && !(old.props[i].status === 'loading' && p.status !== 'loading')))) controller.abort()
  })
  let stage: CastStage
  try {
    stage = await build(signal)
    signal.throwIfAborted()
  } catch (error) {
    controller.abort()
    throw error
  } finally {
    unsubscribe()
    if (pending === controller) pending = undefined
  }
  const { slots, duration, chain = false } = stage
  if (!slots.length || slots.length > 4 || new Set(slots.map(s => s.id)).size !== slots.length ||
    new Set(slots.map(s => s.recast?.role)).size !== slots.length ||
    !Number.isFinite(duration) || duration < 0) throw Error('invalid_recast_stage')
  for (const key of Object.keys({ ...options.actors, ...(headSwapEnabled ? options.heads : undefined) }))
    if (!slots.some(s => s.recast?.role === key)) throw Error('unknown_recast_role:' + key)
  store.setState(s => ({
    slots: slots.map(slot => slot.recast && duration > 0
      ? { ...slot, recast: { ...slot.recast, loadingDuration: duration } } : slot),
    activeId: slots[0].id, props: stage.props ?? [], selectedProp: null, runtime: {},
    camera: { preset: stage.preset ?? (slots.length === 1 ? 'front' : 'group'), revision: s.camera.revision + 1 },
    timeline: { ...s.timeline, time: 0, duration, playing: options.playing ?? true, loop: options.loop ?? true,
      trimStart: 0, trimEnd: 1, chainStartEnd: chain, seekRevision: s.timeline.seekRevision + 1 },
    joint: { comboId: null, chain, members: slots.map(slot => ({
      slotId: slot.id, modelId: slot.motion, x: slot.position[0], z: slot.position[2],
      degrees: slot.rotation[1], flip: slot.scale[0] < 0, start: slot.clip, end: slot.endClip ?? '',
    })) },
    ...(stage.wide && { exportSettings: { ...s.exportSettings, aspect: '16:9' as const } }),
  }))
  return castSnapshot()
}

type Role = string | number
function seat(role: Role) {
  const slot = store.getState().slots.find(item => typeof role === 'number' ? item.id === role : item.recast?.role === role)
  if (!slot) throw Error('unknown_recast_role:' + role)
  return slot
}

export function seekRole(role: Role, at = store.getState().timeline.time) {
  if (!Number.isFinite(at)) throw Error('invalid_recast_time')
  const slot = seat(role)
  const { timeline, seek } = store.getState()
  const windows = roleWindows(slot.recast, timeline.duration)
  const available = windows.filter(([a, b]) => b > timeline.trimStart * timeline.duration && a < timeline.trimEnd * timeline.duration)
  if (!available.length) throw Error('no_active_role_window')
  const start = timeline.trimStart * timeline.duration
  const t = Math.max(start, Math.min(at, timeline.trimEnd * timeline.duration))
  const next = available.find(([a]) => a >= t) ?? available[0]
  seek(roleActive(slot.recast, t, timeline.duration) ? t : Math.max(start, next[0]))
  return castSnapshot()
}

// Inspection is temporary. The authored camera and FX remain loaded and
// can be restored without rebuilding (or advancing) the performance.
export function frameRole(role?: Role, mode: 'body' | 'face' = 'body') {
  if (mode !== 'body' && mode !== 'face') throw Error('invalid_recast_frame')
  const slot = role === undefined ? undefined : seat(role)
  if (slot && !slot.recast) throw Error('no_recast_stage')
  const { timeline } = store.getState()
  if (slot && timeline.duration && !roleActive(slot.recast, timeline.time, timeline.duration)) seekRole(slot.id)
  store.setState(s => ({ camera: {
    preset: s.camera.preset, revision: s.camera.revision + 1,
    recastFocus: slot ? { slot: slot.id, face: mode === 'face' } : undefined,
  } }))
  return castSnapshot()
}

function changeCast(changes: { slot: Slot; actor: string; headActor?: string }[]) {
  // Validate the whole request before touching the stage. An exchange must not
  // transiently put one actor in every seat or reset the camera, clock or props.
  const byId = new Map(changes.map(change => [change.slot.id, change]))
  store.setState(s => {
    const runtime = { ...s.runtime }
    let modified = false
    const slots = s.slots.map(slot => {
      const next = byId.get(slot.id)
      if (!next || (slot.actor === next.actor && slot.headActor === next.headActor)) return slot
      const body = next.actor !== slot.actor
      modified = true
      runtime[slot.id] = {
        ...(runtime[slot.id] ?? initialRuntime()),
        ...(body && { status: 'loading' as const }),
        headStatus: next.headActor || slot.headActor ? 'loading' : undefined,
      }
      return { ...slot, actor: next.actor, headActor: next.headActor,
        rig: body ? { ...slot.rig, overrides: {}, selectedBone: '', secondaryClip: '' } : slot.rig }
    })
    return modified ? { slots, runtime } : s
  })
  return castSnapshot()
}

export function recastRole(role: Role, actor: string) {
  const slot = seat(role)
  return changeCast([{ slot, actor: requireActor(actor), headActor: slot.headActor }])
}

export function recastMany(actors: Readonly<Record<string, string>>) {
  const changes = Object.entries(actors).map(([key, id]) => {
    const slot = seat(key)
    return { slot, actor: requireActor(id), headActor: slot.headActor }
  })
  return changeCast(changes)
}

export function exchangeRoles(left: Role, right: Role) {
  const a = seat(left), b = seat(right)
  return changeCast([
    { slot: a, actor: b.actor, headActor: b.headActor },
    { slot: b, actor: a.actor, headActor: a.headActor },
  ])
}

export function setHead(role: Role, donor?: string) {
  const slot = seat(role)
  return changeCast([{ slot, actor: slot.actor, headActor: donor === undefined ? undefined : requireActor(donor) }])
}

export function waitForCast(signal = AbortSignal.timeout(90_000)) {
  const initial = store.getState().slots
  return new Promise<ReturnType<typeof castSnapshot>>((resolve, reject) => {
    let stopFrame: (() => void) | undefined
    const cancel = () => finish(signal.reason ?? Error('recast_aborted'))
    const stop = store.subscribe(check)
    function finish(error?: unknown) {
      stop()
      stopFrame?.()
      signal.removeEventListener('abort', cancel)
      if (error) reject(error)
      else resolve(castSnapshot())
    }
    function check() {
      const { slots, props, runtime } = store.getState()
      if (signal.aborted) return cancel()
      if (initial.length !== slots.length || slots.some((s, i) => s.id !== initial[i].id ||
        s.actor !== initial[i].actor || s.headActor !== initial[i].headActor || s.motion !== initial[i].motion || s.externalClips !== initial[i].externalClips))
        return finish(Error('recast_superseded'))
      if (slots.some(s => runtime[s.id]?.status === 'error') || props.some(p => p.status === 'error'))
        return finish(Error('recast_load_failed'))
      if (slots.some(s => runtime[s.id]?.headStatus === 'error'))
        return finish(Error('recast_head_unavailable'))
      if (slots.every(s => runtime[s.id]?.status === 'ready' && runtime[s.id]?.headStatus !== 'loading' &&
        (!s.headActor || runtime[s.id]?.headStatus === 'ready')) && props.every(p => p.status === 'ready')) {
        if (typeof window === 'undefined') return finish()
        stopFrame ??= onRecastDraw(() => finish())
      } else {
        stopFrame?.()
        stopFrame = undefined
      }
    }
    signal.addEventListener('abort', cancel, { once: true })
    check()
  })
}
