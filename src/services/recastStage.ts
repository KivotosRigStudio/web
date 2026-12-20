import { onRecastDraw, roleActive, roleWindows } from '../engine/RecastTrack'
import type { faceSelection } from '../engine/RigDefinition'
import type { MountedProp } from '../engine/PropTypes'
import { createSlot, donorsReady, initialRuntime, useStudioStore as store, type CameraPreset, type Slot } from '../store/useStudioStore'
import { actorByStudentRef, directActorId } from './recastActorSources'
import { jpAssets } from './jpAssets'
import { snapshotModels } from './wikiCatalog'
import { useMixer } from '../store/audioSettings'

export type CastEquipment = Pick<Slot, 'weapon' | 'halo' | 'randomLocks'> & { rig?: ReturnType<typeof faceSelection> }
export interface PlayOptions {
  rider?: boolean
  equipment?: Readonly<Record<string, CastEquipment>>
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
  comboId?: string
}

function actorKey(id?: string): string | undefined {
  if (typeof id !== 'string' || !id) return
  const s = store.getState()
  if (/^student:/i.test(id)) {
    const exact = actorByStudentRef(id, !!jpAssets.actors)
    return exact && actorKey(exact)
  }
  if (id.startsWith('jp-actor:')) return jpAssets.actors && directActorId(id) ? id : undefined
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
  if (source && !originalActor && options.actors?.[role] === undefined)
    throw Error('unavailable_recast_original:' + source)
  // Actorless mocap may intentionally borrow the active body; do not claim that
  // this body, or an explicitly chosen substitute, is the original game actor.
  const actor = options.actors?.[role] ?? originalActor ?? state.slots.find(s => s.id === state.activeId)?.actor
  if (!actor) throw Error('missing_recast_actor')
  const slot = createSlot(id, requireActor(actor))
  const head = options.heads?.[role]
  if (head !== undefined) slot.headActor = requireActor(head)
  slot.recast = { scene, role, originalActor }
  slot.rig.rootMode = 'prop-locked'
  return slot
}

export function castSnapshot() {
  const { slots, runtime, timeline } = store.getState()
  return slots.map(slot => ({
    slot: slot.id, scene: slot.recast?.scene, role: slot.recast?.role,
    actor: slot.actor, headActor: slot.headActor, headStatus: runtime[slot.id]?.headStatus,
    clip: slot.clip, status: runtime[slot.id]?.status ?? 'loading',
    ...(runtime[slot.id]?.status==='error' && runtime[slot.id]?.loadIssue && {loadIssue:runtime[slot.id]!.loadIssue}),
    position: [...slot.position],
    active: roleActive(slot.recast, timeline.time, timeline.duration),
    windows: roleWindows(slot.recast, timeline.duration),
  }))
}

// Resolve every input before installing a new performance. A failed or outdated
// request cannot leave half a cast, lose the previous prop, or start playback.
let pending: AbortController | undefined
// Installed stage identity, separate from its actor/motion names. Replaying even
// the same entry creates a new frame which cannot satisfy an older ready().
let installedPerformanceRevision = 0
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
  if (!slots.length || slots.length > (slots[0].recast?.scene.startsWith('scene/') ? 8 : 4) ||
    new Set(slots.map(s => s.id)).size !== slots.length ||
    new Set(slots.map(s => s.recast?.role)).size !== slots.length ||
    !Number.isFinite(duration) || duration < 0) throw Error('invalid_recast_stage')
  for (const key of Object.keys({ ...options.actors, ...options.heads }))
    if (!slots.some(s => s.recast?.role === key)) throw Error('unknown_recast_role:' + key)
  const previousScene=store.getState().slots[0]?.recast?.scene
  if (store.getState().slots.length && previousScene !== slots[0].recast?.scene && useMixer.getState().custom)
    useMixer.setState({custom:undefined})
  ++installedPerformanceRevision
  const original = slots.map(slot => slot.recast
    ? { ...slot, recast: { ...slot.recast, initialWeapon:slot.weapon.source, ...(duration > 0 && {loadingDuration:duration}) } } : slot)
  store.setState(s => ({
    slots: original.map(slot => {
      const parts = slot.recast && options.equipment?.[slot.recast.role]
      return parts ? { ...slot, ...parts, rig: { ...slot.rig, ...parts.rig } } : slot
    }),
    activeId: slots[0].id, props: stage.props ?? [], selectedProp: null, runtime: {},
    camera: { preset: stage.preset ?? (slots.length === 1 ? 'front' : 'group'), revision: s.camera.revision + 1 },
    timeline: { ...s.timeline, time: 0, duration, playing: options.playing ?? true, loop: options.loop ?? true,
      trimStart: 0, trimEnd: 1, chainStartEnd: chain, seekRevision: s.timeline.seekRevision + 1 },
    joint: { original, comboId: stage.comboId ?? null, chain, members: slots.map(slot => ({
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
  const revision = installedPerformanceRevision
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
      if (revision !== installedPerformanceRevision || initial.length !== slots.length || slots.some((s, i) => s.id !== initial[i].id ||
        s.clipSelectionRevision !== initial[i].clipSelectionRevision || s.recast?.scene !== initial[i].recast?.scene ||
        s.weapon.source !== initial[i].weapon.source || s.weapon.donor !== initial[i].weapon.donor ||
        s.halo.source !== initial[i].halo.source || s.halo.donor !== initial[i].halo.donor ||
        s.actor !== initial[i].actor || s.headActor !== initial[i].headActor || s.motion !== initial[i].motion || s.externalClips !== initial[i].externalClips))
        return finish(Error('recast_superseded'))
      const failed=slots.find(s=>runtime[s.id]?.status==='error')
      if (failed || props.some(p => p.status === 'error')) {
        const cause=failed ? {slot:failed.id,scene:failed.recast?.scene,role:failed.recast?.role,actor:failed.actor,clip:failed.clip,...runtime[failed.id]?.loadIssue} : {step:'prop'}
        return finish(Object.assign(Error('recast_load_failed'),{cause}))
      }
      if (slots.some(s => runtime[s.id]?.headStatus === 'error'))
        return finish(Error('recast_head_unavailable'))
      if (slots.some(s => s.weapon.source === 'donorC' && (!s.weapon.donor || runtime[s.id]?.donorError)))
        return finish(Error('recast_weapon_unavailable'))
      if (slots.some(s => s.halo.source === 'donorC' && (!s.halo.donor || runtime[s.id]?.haloDonorError)))
        return finish(Error('recast_halo_unavailable'))
      if (slots.every(s => donorsReady(s, runtime[s.id]) && runtime[s.id]?.status === 'ready' && runtime[s.id]?.headStatus !== 'loading' &&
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
