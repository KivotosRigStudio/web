import { jointCombos } from '../data/jointCombos'
import { exDonors, jpStudent, jpStudents } from '../engine/jpRoster'
import { useStudioStore as store } from '../store/useStudioStore'
import { cafeName, loadCafeCatalog } from './cafeCatalog'
import { normalizeSearch } from './catalogSearch'
import { loadNativeCatalog, loadRecastCatalog } from './recastCatalog'
import { cafeRoles, exRoles, rides } from './recastExisting'

type Source = 'motion' | 'scene' | 'model' | 'furniture' | 'combo' | 'ex' | 'battle'
export interface RecastEntry {
  id: string
  source: Source
  kind: string
  name: string
  roles: string[]
  actors: (string | undefined)[]
  duration?: number
  candidate?: boolean
  stage?: string
  story?: string
  supplemental?: boolean
  rig?: string
  suggested?: boolean
}
interface Filter {
  source?: Source
  kind?: string
  minSeats?: number
  search?: string
  candidatesOnly?: boolean
}

/** Browse only manifests. A filtered query never requires unrelated asset hosts. */
export async function listRecasts(opts: Filter = {}): Promise<RecastEntry[]> {
  const { language, models } = store.getState()
  const seats = opts.minSeats ?? 1
  if (!Number.isInteger(seats) || seats < 1 || seats > 4) throw Error('invalid_min_seats')
  const include = (source: Source) => (!opts.source || opts.source === source) &&
    (!opts.candidatesOnly || source === 'motion') &&
    (opts.kind !== 'story' || source === 'motion' || source === 'scene')
  const [catalog, native, furniture, shots] = await Promise.all([
    (include('motion') && seats === 1) || include('scene') ? loadRecastCatalog() : undefined,
    include('model') && seats === 1 ? loadNativeCatalog() : undefined,
    include('furniture') ? loadCafeCatalog() : undefined,
    include('ex') ? Promise.all(exDonors.flatMap(s => s.cutins.map(async c => ({
      student: s, cut: c, roles: (await exRoles(c.shot.id)).map(r => r.key),
    })))) : undefined,
  ])
  const words = normalizeSearch(opts.search ?? '').split(' ').filter(Boolean)
  const labels = new Map(models.map(m => [m.id.normalize('NFKC'), m.search]))
  const rows: RecastEntry[] = []
  function add(row: RecastEntry) {
    if (row.roles.length < seats || (opts.kind && opts.kind !== row.kind) ||
        (opts.candidatesOnly && !row.candidate)) return
    if (words.length) {
      const aliases = row.actors.map(id => id && labels.get(id.normalize('NFKC')))
      const text = normalizeSearch([decodeURIComponent(row.id), row.name, ...row.actors, ...aliases].join(' '))
      if (!words.every(w => text.includes(w))) return
    }
    rows.push(row)
  }
  if (catalog && include('scene')) {
    const actors = new Map(catalog.actions.map(a => [a.id, a.actor]))
    for (const s of catalog.scenes) add({
      source: 'scene', kind: s.kind, id: s.id, name: s.name, duration: s.duration,
      ...(s.supplemental && { supplemental: true }),
      ...(s.suggested && { suggested: true }),
      roles: s.roles.map(r => r.key), actors: s.roles.map(r => actors.get(r.parts[0].action)),
    })
  }
  if (furniture) for (const entry of furniture) for (const [i, motion] of entry.motions.entries()) {
    const roles = cafeRoles(entry, i)
    add({ source: 'furniture', kind: 'cafe', id: 'furniture/' + entry.id + '/' + i,
      name: cafeName(entry, language) + ' · ' + motion.clip, duration: motion.duration,
      roles: roles.map(r => r.key), actors: roles.map(r => jpStudent(String(r.student))?.studio) })
  }
  if (include('combo')) for (const c of jointCombos) {
    const members = () => ({ roles: c.members.map((_, i) => 'seat' + (i + 1)),
      actors: c.members.map(m => m.model.replace(/\.glb$/, '')) })
    add({ source: 'combo', kind: 'joint', id: 'combo/' + c.id, name: c.title[language], ...members() })
    if (c.id === 'toramaru') for (const ride of rides)
      add({ source: 'combo', kind: 'ride', id: 'combo/' + ride, name: ride, ...members() })
  }
  for (const { student, cut, roles } of shots ?? []) add({
    source: 'ex', kind: 'ex', id: 'ex/' + cut.shot.id, name: cut.name, duration: cut.duration,
    roles, actors: roles.map(() => student.studio),
  })
  if (include('battle') && seats === 1) for (const student of jpStudents) for (const [i, b] of student.battles.entries())
    add({ source: 'battle', kind: 'battle', id: 'battle/' + student.id + '/' + i, name: b.name,
      duration: b.duration, roles: ['main'], actors: [student.studio] })
  if (catalog && include('motion') && seats === 1) for (const a of catalog.actions)
    add({ source: 'motion', kind: a.mapping ?? a.kind, id: a.id, name: a.name, rig: a.rig,
      ...(a.stage && { stage: a.stage }),
      duration: a.duration, candidate: a.candidate, roles: ['main'], actors: [a.actor] })
  for (const m of native ?? []) for (const c of m.clips)
    add({ source: 'model', kind: 'model', id: 'model/' + encodeURIComponent(m.actor) + '/' + c.index,
      ...(c.story && { story: c.story }),
      name: c.name, duration: c.duration, roles: ['main'], actors: [m.actor] })
  return rows
}
