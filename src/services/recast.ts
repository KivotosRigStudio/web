import { jointCombos } from '../data/jointCombos'
import { playVictory } from './recastVictory'
import { victorySelection } from './victoryGroups'
import { exDonors, jpStudents } from '../engine/jpRoster'
import { defaultExAudio, exAudioPlan, type ExAudioOptions } from '../engine/ExAudio'
import { useStudioStore as store } from '../store/useStudioStore'
import { loadCafeCatalog } from './cafeCatalog'
import { listRecasts } from './recastIndex'
import { studentSources } from './recastActorSources'
import { setStoryView } from './recastStory'
import { playBattle, playNative } from './recastNative'
import { loadNativeCatalog, loadRecastCatalog } from './recastCatalog'
import { movePickup, pickup, playAction, playLineup, releasePickup, type ActionOptions } from './recastActions'
import { cafeRoles, exRoles, playCombo, playEx, playFurniture, rides } from './recastExisting'
import { castSnapshot, exchangeRoles, frameRole, recastMany, recastRole, seekRole, setHead, waitForCast } from './recastStage'
import { storyTimelineGraph, storyTimelineSnapshot, timelineRuntimeProbe } from './storyTimeline'
import { readStoryProbe } from './storyDiagnostics'

export function play(id: string, options: ActionOptions & { effects?: boolean; battle?: string } = {}) {
  const [kind, key, variant, extra] = id.split('/')
  if (extra !== undefined || !key || (variant !== undefined && !/^\d+$/.test(variant)))
    throw Error('invalid_recast_id')
  if (kind === 'model') return playNative(decodeURIComponent(key), Number(variant ?? 0), options)
  if (kind === 'battle') return playBattle(key, Number(variant ?? 0), options)
  if (kind === 'furniture') return playFurniture(key, Number(variant ?? 0), options)
  if (variant !== undefined) throw Error('invalid_recast_id')
  if (kind === 'combo') return playCombo(key, options)
  if (kind === 'ex') return playEx(key, options)
  if (victorySelection(id)) return playVictory(id,options)
  return playAction(id, options)
}

export const recast = {
  list: listRecasts,
  catalog: loadRecastCatalog,
  native: loadNativeCatalog,
  studentSources,
  compatibility: () => import('./recastCompatibility'),
  async randomPair(seed: number, actor?: string, id?: string, grades='AB') {
    const { randomPair } = await import('./recastCompatibility')
    return randomPair(seed, store.getState().models.map(m => m.id), actor, id, grades)
  },
  actors: () => store.getState().models.map(m => m.id),
  battles: jpStudents.filter(s => s.battles.length),
  furniture: loadCafeCatalog,
  cafeRoles,
  combos: jointCombos,
  rides,
  ex: exDonors,
  exRoles,
  exAudio(options?: Partial<ExAudioOptions>) {
    const s = store.getState()
    const slot = s.slots.find(a => a.recast?.scene.startsWith('ex/') && a.recast.role === 'main')
    if (!slot) throw Error('no_ex_stage')
    const exAudio = { ...defaultExAudio, ...slot.exAudio, ...options }
    if (options) s.updateSlot(slot.id, { exAudio })
    return { options: exAudio, ...exAudioPlan({ ...slot, exAudio }, s.timeline.duration) }
  },
  lineup: playLineup,
  play,
  cast: recastRole,
  castMany: recastMany,
  swap: exchangeRoles,
  head: setHead,
  status: castSnapshot,
  seekRole,
  frame: frameRole,
  setStoryView,
  timeline: () => ({ ...store.getState().timeline }),
  /** Snapshot of the TimelineRuntime attached to the current preview/export path. */
  storyTimeline: storyTimelineSnapshot,
  /** Source control/animation graph for a scene that has one (undefined otherwise). */
  storyGraph: storyTimelineGraph,
  /** Isolated runtime for diagnostic graphs (P1.4 missing target / empty clip checks). */
  timelineProbe: timelineRuntimeProbe,
  /** Camera actually used for the last draw + key bone/halo world transforms (Phase 2). */
  storyProbe: readStoryProbe,
  setPlaying: (playing: boolean) => store.getState().setTimeline({ playing }),
  ready: waitForCast,
  pickup,
  movePickup,
  releasePickup,
  seek(time: number) {
    if (!Number.isFinite(time)) throw Error('invalid_recast_time')
    store.getState().seek(time)
  },
}

export async function openRecast(query: URLSearchParams, signal: AbortSignal) {
  const id = query.get('recast')
  if (!id) throw Error('missing_recast')
  const actors = Object.fromEntries([...query].filter(([k]) => k.startsWith('role.')).map(([k, v]) => [k.slice(5), v]))
  const heads = Object.fromEntries([...query].filter(([k]) => k.startsWith('head.')).map(([k, v]) => [k.slice(5), v]))
  const time = Number(query.get('t') ?? 0)
  if (!Number.isFinite(time)) throw Error('invalid_recast_time')
  const sequence = query.get('sequence')?.toLowerCase()
  let battle: string | undefined
  if (sequence && id.startsWith('ex/')) {
    const source = exDonors.find(d => d.cutins.some(c => c.shot.id === id.slice(3)))
    battle = source?.battles.find(b => sequence === 'skill' || b.name.toLowerCase() === sequence ||
      b.source.toLowerCase() === sequence || b.source.toLowerCase().endsWith('_' + sequence))?.name
    if (!battle) throw Error('unknown_ex_sequence')
  }
  await play(id, { signal, actors, heads, battle, playing: query.get('play') !== '0',
    camera: query.get('camera') === 'original' ? 'original' : query.get('camera') !== '0',
    background: query.get('background') !== '0',
    effects: query.get('effects') !== '0', chain: query.get('chain') === '1' })
  signal.throwIfAborted()
  for (const slot of store.getState().slots) {
    const role = slot.recast?.role
    for (const part of ['weapon','halo'] as const) {
      const value = query.get(part+'.'+role)
      if (value) store.getState().updateSlot(slot.id,{[part]:{
        ...slot[part], ...(value==='hidden'||value==='motionB'||value==='actorA'
          ? {source:value} : {source:'donorC',donor:value, ...(part==='weapon' && {attach:'rightHand'})})
      }})
    }
  }
  if (query.has('t')) {
    if (!store.getState().timeline.duration) await waitForCast(signal)
    signal.throwIfAborted()
    recast.seek(time)
  }
  const selected = query.get('selected')
  const seat = selected && store.getState().slots.find(s => s.recast?.role === selected)
  if (seat) store.getState().focusSlot(seat.id)
  const focus = query.get('focus')
  if (focus) frameRole(focus, query.get('portrait') === '1' ? 'face' : 'body')
  if (query.get('play') === '1') recast.setPlaying(true)
}
