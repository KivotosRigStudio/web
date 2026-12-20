import raw from '../data/recastActorSources.json' with { type: 'json' }

export const sourceRoles = ['Battle', 'Cafe', 'Echelon', 'Strategy'] as const
export type SourceRole = typeof sourceRoles[number]
type Entry = [role: number, costume: number | null, requested: string | null, prefab: number | null,
  resolution: string | null, current: number | null, actors: string[], directJp: number]
type Source = [dev: string, visible: number, playable: number, entries: Entry[]]
const rows = raw.students as unknown as Readonly<Record<string,Source>>
const byEntry = new Map<string,Set<string>>()
const directBattleIds = new Set(Object.entries(rows).filter(([,row])=>row[3].some(([r,,,,,,,has])=>r===0 && has)).map(([id])=>id))
function add(actor: string, term: string) {
  let words = byEntry.get(actor)
  if (!words) byEntry.set(actor, words = new Set())
  words.add(term)
}
for (const [id,[dev,,,entries]] of Object.entries(rows))
  for (const [,,requested,,,current,actors] of entries)
    if (current) for (const actor of actors) {
      add(actor,id); add(actor,dev)
      if (requested) add(actor,requested)
    }
export const actorSourceSearchTerms = (actor: string) => [...byEntry.get(actor) ?? []].join(' ')

/** These are source-role identities, not assertions that a converted model looks correct. */
export function studentSources(id: string | number, role?: SourceRole, costume?: number) {
  const row = Object.hasOwn(rows,String(id)) ? rows[String(id)] : undefined
  if (!row) return
  const [dev,collectionVisible,playable,entries] = row
  return { id: Number(id), dev, collectionVisible: !!collectionVisible, playable: !!playable,
    revision: raw.revision, sources: entries.filter(([i,c]) =>
      (!role || sourceRoles[i] === role) && (costume === undefined || costume === c)).map(([i,c,requested,prefab,resolution,current,actors,directJp]) => ({
        role: sourceRoles[i], costume: c, requested, prefab, resolution, current: current === 1, actors: [...actors], directJp: directJp ? 'jp-actors/' + id + '.glb' : undefined,
        status: resolution !== 'path' || current !== 1 || prefab === null ? 'unresolved_prefab' :
          actors.length === 1 ? 'available' : directJp ? 'separate_jp_actor' : actors.length ? 'ambiguous_actor' : 'unconverted_role',
      })) }
}

/** Explicit identities are never resolved by name similarity or by substituting another costume/role. */
export function actorByStudentRef(ref: string, directJpEnabled = false): string | undefined {
  const m = /^student:(\d{1,10})(?::(Battle|Cafe|Echelon|Strategy))?(?::(\d{1,12}))?$/i.exec(ref)
  if (!m) return
  const role = sourceRoles.find(x=>x.toLowerCase() === (m[2]||'battle').toLowerCase())!
  const entries = studentSources(m[1],role,m[3] ? Number(m[3]) : undefined)?.sources
  if (entries?.length !== 1) return
  if (entries[0].status === 'available') return entries[0].actors[0]
  if (directJpEnabled && entries[0].status === 'separate_jp_actor') return 'jp-actor:' + Number(m[1])
}

export function directActorId(key: string) {
  const m = /^jp-actor:(\d+)$/.exec(key)
  return m && directBattleIds.has(m[1]) ? m[1] : undefined
}
