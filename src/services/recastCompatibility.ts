import raw from '../data/recastCompatibility.json' with { type: 'json' }
import { nativeActuation } from './nativeActuation'
import { donorPartAvailable } from './donorParts'

type Part = 'head' | 'weapon' | 'halo'

const data = raw as unknown as {
  actors: Record<string, [number, number]>
  actions: [string, number, string, number, number, number][]
  parts: Record<Part, number[]>
  rows: string[]
  decisions: Record<string, [string, string, string]>
}
const actors = Object.keys(data.actors)
export const rigFamily = (actor: string) => data.actors[actor]?.[1]
const columns = new Map(actors.map((actor, index) => [actor, index]))
const actions = data.actions.map(([source, index, name, clip, row, solo]) => ({
  id: 'model/' + encodeURIComponent(source) + '/' + index, source, name, clip, row, solo, nativeScope: nativeActuation(source, { index, name }),
}))
const byId = new Map(actions.map(a => [a.id, a]))
type Filter = { grades?: string; family?: number; bodyOnly?: boolean }

function match(action: typeof actions[number], actor: string, filter: Filter) {
  const column = columns.get(actor)
  if (column === undefined || (filter.bodyOnly && action.nativeScope)) return
  const [model, family] = data.actors[actor]
  if (filter.family !== undefined && family !== filter.family) return
  const [grade, reason, detail] = data.decisions[data.rows[action.row][column]]
  if (filter.grades && !filter.grades.includes(grade)) return
  const { id, source, name, clip } = action
  return { id, source, name, clip, actor, model, family, grade, reason, detail, ...(action.nativeScope && { nativeScope: action.nativeScope }) }
}

/** Original source metadata. Lazily load it on demand, not on every cast/draw. */
export async function rootMotion(id: string) {
  const action=byId.get(id)
  return action && (await import('./recastRootMotion')).sourceRootMotion(action.clip)
}

export function compatibility(id: string, actor: string) {
  const action = byId.get(id)
  return action && match(action, actor, {})
}

export function compatibleActors(id: string, filter: Filter = {}) {
  const action = byId.get(id)
  return action ? actors.map(actor => match(action, actor, filter)).filter(v => !!v) : []
}

export function compatibleActions(actor: string, filter: Filter = {}) {
  return actions.map(action => match(action, actor, filter)).filter(v => !!v)
}

const absent = Object.fromEntries(Object.values(data.decisions).filter(([,reason]) =>
  reason === 'no_weapon' || reason === 'no_halo').map(d => [d[1], d]))

export function partCompatibility(part: Part, donor: string, actor: string) {
  // Physical absence is meaningful even for a receiver not yet in the rig matrix.
  if (part !== 'head' && donorPartAvailable(part, donor) === false) {
    const [grade, reason, detail] = absent['no_' + part]
    return { part, donor, actor, grade, reason, detail }
  }
  const src = columns.get(donor), dst = columns.get(actor)
  if (src === undefined || dst === undefined) return
  const row = data.parts[part][src]
  const [grade, reason, detail] = data.decisions[data.rows[row][dst]]
  return { part, donor, actor, grade, reason, detail }
}

export function pickerFit(part: Part | 'actor', id: string, body: string, source?: string, original?: string, family?: number) {
  if (part === 'actor' && id === original || part === 'head' && id === body) return
  const rating = part === 'actor' ? compatibility(source ?? '', id) : partCompatibility(part, id, body)
  const blocked = rating && (rating.grade === 'E' || ['embedded_gear', 'combined_face'].includes(rating.reason))
  const changedRig = family !== undefined && rigFamily(id) !== undefined && rigFamily(id) !== family
  const risk = changedRig || !!rating && !['A', 'B'].includes(rating.grade)
  return { rating, blocked, risk }
}

// Do not allocate an object for every eligible pair. There can be hundreds of
// thousands when a user explicitly enables C/D. Keep source counts + shared
// target rows, then expand only the single row selected by the seeded draw.
const ordinary = actions.filter(a => !a.nativeScope && a.solo && /^(Cafe_(Walk|Idle|Reaction)|Idle|Walk|Normal_|Move_|Kneel_|Formation_)/.test(a.name))
type Action = typeof actions[number]
type RandomScope = { motions?: ReadonlySet<string>; actors?: ReadonlySet<string> }
function pairPool(available: readonly string[], fixedActor?: string, fixedScene?: string, grades='AB', scope?: RandomScope) {
  const present=new Set(available)
  const chosen=new Set(Object.entries(data.decisions).filter(([,d])=>d[0]!=='E' && grades.includes(d[0])).map(([code])=>code))
  const eligible = new Map<number,number[]>()
  const groups:{source:Action,targets:number[],except:number,count:number}[]=[]
  let total=0
  for (const source of scope?.motions ? actions : ordinary) {
    if (scope?.motions && (!scope.motions.has(source.id) || source.nativeScope || !source.solo)) continue
    if (!present.has(source.source) || (fixedScene && source.id!==fixedScene)) continue
    let targets=eligible.get(source.row)
    const row=data.rows[source.row]
    if (!targets) {
      targets=[]
      for (let i=0;i<actors.length;i++) if (present.has(actors[i]) && (!scope?.actors || scope.actors.has(actors[i])) && (!fixedActor || actors[i]===fixedActor) && chosen.has(row[i])) targets.push(i)
      eligible.set(source.row,targets)
    }
    const except=columns.get(source.source)!
    const selfIsIn=(!fixedActor || source.source===fixedActor) && (!scope?.actors || scope.actors.has(source.source)) && chosen.has(row[except])
    const count=targets.length-(selfIsIn?1:0)
    if (count>0) {groups.push({source,targets,except,count});total+=count}
  }
  return {total,groups}
}
export function countRandomPairs(available:string[], actor?:string, id?:string, grades='AB') {
  return pairPool(available,actor,id,grades).total
}
export function randomPair(seed:number, available:string[], actor?:string, id?:string, grades='AB', scope?:RandomScope) {
  const {total,groups}=pairPool(available,actor,id,grades,scope)
  let ix=pickIndex(total,seed)
  for (const {source,targets,except,count} of groups) {
    if(ix>=count){ix-=count;continue}
    for (const c of targets) if(c!==except && ix--===0) return match(source,actors[c],{})!
  }
  throw Error('no_compatible_pair')
}

export function randomPart(seed: number, part: Part, actor: string, available: string[], grades = 'AB') {
  const models = new Set(available)
  const pool = actors.filter(donor => donor !== actor && models.has(donor))
    .map(donor => partCompatibility(part, donor, actor)).filter(p => !!p)
    .filter(p => grades.includes(p.grade) && !['embedded_gear','no_weapon','no_halo'].includes(p.reason))
  return pick(pool, seed)
}

function pick<T>(pool: T[], seed: number) { return pool[pickIndex(pool.length,seed)] }
function pickIndex(size: number, seed:number){
  if (!size) throw Error('no_compatible_pair')
  // One Mulberry32 draw keeps adjacent integer seeds independent.
  let t = (seed + 0x6d2b79f5) | 0
  t = Math.imul(t ^ t >>> 15, t | 1)
  t ^= t + Math.imul(t ^ t >>> 7, t | 61)
  return Math.floor(((t ^ t >>> 14) >>> 0) / 4294967296 * size)
}
