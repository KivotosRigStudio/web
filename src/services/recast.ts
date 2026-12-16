import { jointCombos } from '../data/jointCombos'
import { exDonors, jpStudents } from '../engine/jpRoster'
import { useStudioStore as store } from '../store/useStudioStore'
import { loadCafeCatalog } from './cafeCatalog'
import { listRecasts } from './recastIndex'
import { setStoryView } from './recastStory'
import { playBattle, playNative } from './recastNative'
import { loadNativeCatalog, loadRecastCatalog } from './recastCatalog'
import { movePickup, pickup, playAction, playLineup, releasePickup, type ActionOptions } from './recastActions'
import { cafeRoles, exRoles, playCombo, playEx, playFurniture, rides } from './recastExisting'
import { headSwapEnabled, castSnapshot, exchangeRoles, frameRole, recastMany, recastRole, seekRole, setHead, waitForCast } from './recastStage'

export function play(id: string, options: ActionOptions & { effects?: boolean } = {}) {
  const [kind, key, variant, extra] = id.split('/')
  if (extra !== undefined || !key || (variant !== undefined && !/^\d+$/.test(variant)))
    throw Error('invalid_recast_id')
  if (kind === 'model') return playNative(decodeURIComponent(key), Number(variant ?? 0), options)
  if (kind === 'battle') return playBattle(key, Number(variant ?? 0), options)
  if (kind === 'furniture') return playFurniture(key, Number(variant ?? 0), options)
  if (variant !== undefined) throw Error('invalid_recast_id')
  if (kind === 'combo') return playCombo(key, options)
  if (kind === 'ex') return playEx(key, options)
  return playAction(id, options)
}

export const recast = {
  list: listRecasts,
  catalog: loadRecastCatalog,
  native: loadNativeCatalog,
  actors: () => store.getState().models.map(m => m.id),
  battles: jpStudents.filter(s => s.battles.length),
  furniture: loadCafeCatalog,
  cafeRoles,
  combos: jointCombos,
  rides,
  ex: exDonors,
  exRoles,
  lineup: playLineup,
  play,
  cast: recastRole,
  castMany: recastMany,
  swap: exchangeRoles,
  head: headSwapEnabled ? setHead : () => { throw Error('recast_head_disabled') },
  status: castSnapshot,
  seekRole,
  frame: frameRole,
  setStoryView,
  timeline: () => ({ ...store.getState().timeline }),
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
  const heads = headSwapEnabled && Object.fromEntries([...query].filter(([k]) => k.startsWith('head.')).map(([k, v]) => [k.slice(5), v]))
  const time = Number(query.get('t') ?? 0)
  if (!Number.isFinite(time)) throw Error('invalid_recast_time')
  await play(id, { signal, actors, heads: heads || undefined, playing: query.get('play') !== '0',
    camera: query.get('camera') === 'original' ? 'original' : query.get('camera') !== '0',
    background: query.get('background') !== '0',
    effects: query.get('effects') !== '0', chain: query.get('chain') === '1' })
  signal.throwIfAborted()
  if (query.has('t')) {
    if (!store.getState().timeline.duration) await waitForCast(signal)
    signal.throwIfAborted()
    recast.seek(time)
  }
  const focus = query.get('focus')
  if (focus) frameRole(focus, query.get('portrait') === '1' ? 'face' : 'body')
  if (query.get('play') === '1') recast.setPlaying(true)
}
