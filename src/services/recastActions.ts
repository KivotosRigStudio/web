import { tagMotionFile, turretAction, turretCast } from '../engine/MotionBranch'
import { AnimationClip } from 'three'
import { initialRuntime, useStudioStore as store } from '../store/useStudioStore'
import type { Vec3 } from '../engine/RigDefinition'
import { loadRecastCatalog, missingTwinsActor, readRecastMotion,
  type PartSpec, type RecastAction, type RecastScene } from './recastCatalog'
import { readStage, sharedStorySource, storySource } from './recastStory'
import { castSnapshot, knownActor, roleSlot, stagePerformance, type PlayOptions } from './recastStage'

const full = (a: RecastAction, at = 0): PartSpec => ({ action: a.id, at, span: a.duration, speed: 1, offset: 0 })

export function actionScene(action: RecastAction, actions: RecastAction[], chain: boolean): RecastScene {
  const parts = [full(action)]
  let duration = action.duration
  if (chain && /_start(?:_|$)/i.test(action.name)) {
    for (const phase of ['ing', 'end']) {
      const next = action.name.toLowerCase().replace(/_start(?=_|$)/, '_' + phase)
      const candidate = actions.find(a => a.name.toLowerCase() === next && a.kind === action.kind &&
        a.rig === action.rig && a.driver === action.driver)
      if (!candidate) continue
      parts.push(full(candidate, duration))
      duration += candidate.duration
    }
  }
  return { id: action.id, kind: action.kind, name: action.name, duration, roles: [{ key: 'main', parts }] }
}

export interface ActionOptions extends PlayOptions {
  /** Chain authored Start, Ing and End siblings for actions outside a scene. */
  chain?: boolean
}

export interface LineupMember {
  key: string
  action: string
  position?: Vec3
  yaw?: number
}

/** Combine independent roles without cutting, stretching or repeating shorter takes. */
export function lineupScene(members: readonly LineupMember[], actions: Map<string, RecastAction>,
  scenes: readonly RecastScene[] = []): RecastScene {
  if (!members.length || members.length > 4 || new Set(members.map(m => m.key)).size !== members.length)
    throw Error('invalid_lineup')
  // The same victory phase may also be assembled manually, in either
  // order. Match a whole cast by action ID, never by the input seat index.
  const ids = new Set(members.map(m => m.action))
  const group = ids.size === members.length && members.length > 1 ? scenes.find(s =>
    s.kind === 'joint' && s.roles.length === members.length &&
    s.roles[0].parts.some((_, phase) => s.roles.every(r => ids.has(r.parts[phase]?.action)))) : undefined
  let duration = 0
  const roles = members.map(({ key, action, position, yaw }, i) => {
    const take = actions.get(action)
    if (!take || !/^[a-z][a-z0-9_-]{0,48}$/i.test(key) ||
      (position && (position.length !== 3 || !position.every(Number.isFinite))) ||
      (yaw !== undefined && !Number.isFinite(yaw))) throw Error('invalid_lineup_role')
    duration = Math.max(duration, take.duration)
    const role = group?.roles.find(r => r.parts.some(p => p.action === action))
    const mark: Vec3 = position ?? role?.position ?? [(i - (members.length - 1) / 2) * .95, 0, 0]
    return { key, parts: [full(take)], position: [...mark] as Vec3, yaw: yaw ?? role?.yaw }
  })
  for (const role of roles) role.parts[0].span = duration
  return { id: 'group/lineup', kind: 'joint', name: 'Lineup', duration, roles }
}

export function playLineup(members: readonly LineupMember[], options: PlayOptions = {}) {
  return playAction('group/lineup', options, members)
}

export function playAction(id: string, options: ActionOptions = {}, members?: readonly LineupMember[]) {
  return stagePerformance(options, async signal => {
    const catalog = await loadRecastCatalog()
    signal.throwIfAborted()
    const actions = new Map(catalog.actions.map(a => [a.id, a]))
    const single = actions.get(id)
    const scene = members ? lineupScene(members, actions, catalog.scenes)
      : single ? actionScene(single, catalog.actions, !!options.chain) : catalog.scenes.find(s => s.id === id)
    if (!scene) throw Error('unknown_recast:' + id)
    const requests = new Map<string, ReturnType<typeof readRecastMotion>>()
    const load = (action: RecastAction) => {
      const key = action.file + '\u0000' + action.rig
      let result = requests.get(key)
      if (!result) {
        result = readRecastMotion(action, signal)
        requests.set(key, result)
      }
      return result
    }
    const matched = members && sharedStorySource(members.map(m => actions.get(m.action)!), catalog.scenes)
    const source = single ? storySource(single, catalog.scenes) : matched?.source
    const story = scene.kind === 'story' || !!matched
    const turret = turretAction(id)
    const extras = turret ? turretCast.filter(r => options.actors?.[r.key]) : []
    const roles: RecastScene['roles'] = [...scene.roles]
    if (turret) for (const r of extras) roles.push({key:r.key, parts:[full(actions.get(turret)!)]})
    const [stage, slots] = await Promise.all([
      readStage(scene, options, signal, source),
      Promise.all(roles.map(async (role, i) => {
        const twin = extras.find(r => r.key === role.key)
        const sources = role.parts.map(p => actions.get(p.action)!)
        if (!twin && sources.some(a => missingTwinsActor(a.id, a.actor))) throw Error('missing_twins_actor')
        const first = sources[0]
        const slot = roleSlot(i + 1, id, role.key, twin?.actor ?? first.actor, options)
        const files = await Promise.all(sources.map(load))
        signal.throwIfAborted()
        const parts = role.parts.map((p, j) => ({ ...p, clip: files[j].clip, mouth: sources[j].mouth }))
        const native = first.driver && knownActor(first.driver) && sources.every(a => a.driver === first.driver)
        // For NPC-only rigs the GLB carries an invisible, complete driver. It
        // must never become the visible character through A/B swap.
        slot.motion = native ? first.driver! : 'local:motion:recast:' + id + '/' + role.key
        slot.clip = scene.name
        slot.position = role.position ? [...role.position] : [0, 0, 0]
        slot.rotation[1] = role.yaw ?? 0
        slot.yaw = slot.rotation[1] * Math.PI / 180
        slot.recast = { ...slot.recast!, parts, worldSpace: story,
          hideProps: scene.kind === 'formation' || first.mapping === 'gesture',
          file: twin ? tagMotionFile(new File([files[0].file], twin.rig + '.glb'), twin.rig) :
            native ? undefined : files[0].file }
        slot.weapon.source = twin ? 'actorA' : native && story ? 'motionB' : 'hidden'
        // Keep one absolute clock per seat. The engine selects original clips
        // at runtime instead of interpolating across cuts or inactive windows.
        slot.externalClips = [single && parts.length === 1
          ? parts[0].clip : new AnimationClip(scene.name, scene.duration, [])]
        return slot
      })),
    ])
    if (stage.storyClip && matched && slots.length > 1) stage.storyClip.follow = false
    for (const [i, slot] of slots.entries()) {
      Object.assign(slot.recast!, stage)
      if (stage.storyClip && !members?.[i].position) {
        const role = matched?.roles[i] ?? source?.role
        slot.position = role?.position ? [...role.position] : [0, 0, 0]
      }
    }
    return { slots, duration: scene.duration, wide: !!stage.camera }
  })
}

const formationName = (name: string) => name.toLowerCase().replace('fomation', 'formation').replaceAll(' ', '_')

export function pickupPair(motion: RecastAction, actions: RecastAction[]) {
  const name = formationName(motion.name).replace(/pickup$/, 'idle')
  const idle = actions.filter(a => a.kind === 'formation' && formationName(a.name) === name)
  return idle.find(a => a.rig === motion.rig) ?? idle[0]
}

export async function pickup(source: string, actor?: string, options: PlayOptions = {}) {
  const opts = { ...options, actors: actor ? { main: actor } : options.actors, loop: true }
  return stagePerformance(opts, async signal => {
    const { actions } = await loadRecastCatalog()
    signal.throwIfAborted()
    const motion = actions.find(a => a.kind === 'formation' && /pickup$/i.test(a.name) &&
      (a.id === source || a.actor === source))
    if (!motion) throw Error('missing_pickup:' + source)
    const idle = pickupPair(motion, actions)
    const [held, released] = await Promise.all([readRecastMotion(motion, signal), idle && readRecastMotion(idle, signal)])
    const slot = roleSlot(1, motion.id, 'main', motion.actor, opts)
    const native = motion.driver && knownActor(motion.driver)
    const nativeIdle = idle?.driver && knownActor(idle.driver)
    slot.motion = native ? motion.driver! : 'local:motion:recast:' + motion.id
    slot.clip = motion.name
    const sharedRig = !!idle && idle.rig === motion.rig && !!released
    slot.externalClips = sharedRig ? [held.clip, released!.clip] : [held.clip]
    slot.recast = { ...slot.recast!, hideProps: true, file: native ? undefined : held.file,
      parts: [{ ...full(motion), clip: held.clip, mouth: motion.mouth }],
      pickup: { idle: idle && released && {
        clip: released.clip, mouth: idle.mouth,
        motion: sharedRig ? slot.motion : nativeIdle ? idle.driver! : 'local:motion:recast:' + idle.id,
        file: sharedRig ? native ? undefined : held.file : nativeIdle ? undefined : released.file,
      } } }
    slot.weapon.source = 'hidden'
    return { slots: [slot], duration: motion.duration }
  })
}

export function movePickup(position: Vec3) {
  const s = store.getState(), slot = s.slots.find(x => x.recast?.pickup)
  if (!slot || position.length !== 3 || !position.every(Number.isFinite)) throw Error('invalid_pickup')
  s.transformSlot(slot.id, { position: [...position] })
}

// Retain the loaded take while the paired idle plays. A second pointer-down
// must not reload the stage or reset the camera, placement or replacement actor.
export function resumePickup() {
  const s = store.getState(), slot = s.slots.find(item => item.recast?.pickupReady)
  const saved = slot?.recast?.pickupReady
  const clip = saved?.track.parts?.[0]?.clip
  if (!slot || !saved || !clip) return false
  const reuse = slot.motion === saved.motion && slot.externalClips.includes(clip)
  store.setState({
    slots: s.slots.map(item => item === slot ? { ...slot, motion: saved.motion, clip: clip.name,
      recast: saved.track, externalClips: reuse ? slot.externalClips : [clip], clipSelectionRevision: (slot.clipSelectionRevision ?? 0) + 1 } : item),
    runtime: reuse ? s.runtime : { ...s.runtime, [slot.id]: initialRuntime(s.runtime[slot.id]) },
    timeline: { ...s.timeline, time: 0, duration: saved.track.loadingDuration ?? clip.duration,
      playing: true, loop: true, trimStart: 0, trimEnd: 1, seekRevision: s.timeline.seekRevision + 1 },
  })
  return true
}

export function releasePickup() {
  const s = store.getState(), slot = s.slots.find(x => x.recast?.pickup)
  if (!slot?.recast?.pickup) throw Error('not_holding')
  const idle = slot.recast.pickup.idle
  const reuse = idle && slot.motion === idle.motion && slot.externalClips.includes(idle.clip)
  const x = slot.position[0], z = slot.position[2]
  // Some forms have only a pickup clip. In that case stop driving the lifted
  // pose and return to the actor's ordinary model, without playing an unrelated clip.
  const replacement = idle ? {
    clip: idle.clip.name, motion: idle.motion, externalClips: reuse ? slot.externalClips : [idle.clip],
    recast: { ...slot.recast, pickup: undefined, pickupReady: { track: slot.recast, motion: slot.motion },
      file: idle.file, loadingDuration: idle.clip.duration,
      parts: [{ clip: idle.clip, at: 0, span: idle.clip.duration, offset: 0, speed: 1, mouth: idle.mouth }] },
  } : { clip: '', motion: slot.actor, externalClips: [], recast: undefined }
  store.setState({
    slots: s.slots.map(item => item.id !== slot.id ? item : { ...slot, ...replacement,
      position: [x, 0, z], clipSelectionRevision: (slot.clipSelectionRevision ?? 0) + 1 }),
    joint: { comboId: null, chain: false, members: [] },
    runtime: reuse ? s.runtime : { ...s.runtime, [slot.id]: initialRuntime(s.runtime[slot.id]) },
    timeline: { ...s.timeline, time: 0, duration: idle?.clip.duration ?? 0, playing: !!idle,
      trimStart: 0, trimEnd: 1, seekRevision: s.timeline.seekRevision + 1 },
  })
  return castSnapshot()
}
