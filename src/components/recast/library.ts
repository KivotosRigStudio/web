import type { Language } from '../../i18n/types'
import { modelLabel, normalizeSearch } from '../../services/catalogSearch'
import { loadRecastCatalog } from '../../services/recastCatalog'
import { listRecasts, type RecastEntry } from '../../services/recastIndex'
import { rides } from '../../services/recastExisting'
import type { CatalogModel } from '../../services/wikiCatalog'
import type { Slot } from '../../store/useStudioStore'
import { textFor, type Label } from './labels'
import { actionLabel, exPhase } from './motionLabels'
import { marks, screenOrder } from './positions'
import { sceneInfo, storyRoles } from './sceneLabels'

export const soloGroups = ['takes', 'joint', 'formation', 'idle', 'character', 'game', 'gesture',
  'field', 'undercover', 'npc', 'lobby', 'cafe'] as const
export const sections = {
  story: ['performances', 'takes', 'aliases'],
  victory: ['groups', 'joint'],
  actions: ['formation', 'idle', 'character', 'game', 'gesture', 'field', 'undercover', 'npc',
    'lobby', 'cafe', 'furniture', 'ride', 'ex', 'battle', 'model'],
} as const satisfies Record<string, readonly Label[]>
export type Section = keyof typeof sections
export type Category = typeof sections[Section][number]
export const sectionFor = (category: Category): Section =>
  (Object.keys(sections) as Section[]).find(s => (sections[s] as readonly string[]).includes(category))!

/** Only query the source being browsed. In particular, browsing scenes must
 * work offline without touching the EX, cafe or model clip catalogs. */
export async function loadEntries(category: Category): Promise<RecastEntry[]> {
  switch (category) {
    case 'performances': return listRecasts({ source: 'scene', kind: 'story' })
    case 'takes':
    case 'aliases': {
      const [entries, catalog] = await Promise.all([
        category === 'takes' ? listRecasts({ source: 'motion', kind: 'story' }) : listRecasts({ source: 'model' }),
        loadRecastCatalog(),
      ])
      const extra = new Set(catalog.scenes.filter(s => s.supplemental).map(s => s.id))
      const takes = new Map(catalog.actions.filter(a => a.kind === 'story').map(a => [a.id, a]))
      return entries.filter(m => category === 'takes' || m.story).map(m => {
        const take = m.story ? takes.get(m.story) : m
        const stage = take?.stage
        return { ...m, stage, rig: take?.rig, supplemental: !!stage && extra.has(stage) }
      })
    }
    case 'groups': return (await Promise.all([
      listRecasts({ source: 'scene', kind: 'joint' }), listRecasts({ source: 'combo', kind: 'joint' }),
    ])).flat()
    case 'model': return (await listRecasts({ source: 'model' })).filter(m => !m.story)
    case 'formation':
    case 'idle': return (await listRecasts({ source: 'motion', kind: 'formation' }))
      .filter(m => /pickup$/i.test(m.name) === (category === 'formation'))
    case 'ride': return listRecasts({ source: 'combo', kind: 'ride' })
    case 'furniture':
    case 'ex':
    case 'battle': return listRecasts({ source: category })
    default: return listRecasts({ source: 'motion', kind: category })
  }
}

export function categoryFor(slot?: Slot): Category {
  const track = slot?.recast
  if (!track) return 'performances'
  const [type, key] = track.scene.split('/')
  switch (type) {
    case 'scene': return 'performances'
    case 'story': return 'takes'
    case 'model': return track.nativeClip?.story ? 'aliases' : 'model'
    case 'group': return 'groups'
    case 'combo': return rides.some(ride => ride === key) ? 'ride' : 'groups'
    case 'formation': return track.scene.endsWith('-pickup') ? 'formation' : 'idle'
    default: return Object.values(sections).some(list => (list as readonly string[]).includes(type))
      ? type as Category : 'performances'
  }
}

export interface Card extends RecastEntry {
  title: string
  subtitle: string
  search: string
  names: string[]
  preview?: number
}

function clipNumber(name: string) {
  return (name.match(/^([AB]\d+_\d+)_CutIn/i)?.[1] ??
    name.match(/_CutIn_([AB]_[\d_]+)$/i)?.[1] ?? name.split('_').at(-1)!).replaceAll('_', '·')
}

function clipTitle(row: RecastEntry, category: Category, lang: Language, cast: string) {
  const info = sceneInfo.get(row.stage ?? row.id)
  if (info) return info.title[lang] + (row.stage ? ' · ' + clipNumber(row.name) : '')
  if (category === 'ex' || category === 'battle') {
    const n = category === 'ex' ? exPhase.get(row.id) ?? 1 : Number(row.id.split('/').at(-1)) + 1
    return cast.split(' / ')[0] + ' · ' + textFor(lang, category) + ' ' + n
  }
  if (category === 'idle' || category === 'formation') return cast
  if (category === 'furniture') return row.name.split(' · ')[0]
  if (row.kind === 'joint' && row.source !== 'motion') return row.name
  return actionLabel(row.name, lang)
}

export function cardsFor(rows: RecastEntry[], category: Category, models: readonly CatalogModel[], lang: Language) {
  const byId = new Map(models.map(m => [m.id.normalize('NFKC'), m]))
  const cards = rows.map((row): Card => {
    const source = row.actors.map(id => id ? byId.get(id.normalize('NFKC')) : undefined)
    const names = row.roles.map((key, i) => {
      const model = source[i]
      const role = storyRoles.get(row.rig ?? key)
      return role?.[lang] ?? (model ? modelLabel(model, lang) : row.actors[i]) ?? textFor(lang, 'actorFallback')
    })
    const preview = sceneInfo.get(row.stage ?? row.id)?.index
    const cast = screenOrder(row.id, row.roles, k => k).map(k => {
      const i = row.roles.indexOf(k)
      return marks.has(row.id) ? source[i]?.names[lang] ?? names[i] : names[i]
    }).join(' / ')
    const title = clipTitle(row, category, lang, cast)
    let subtitle = cast
    if (category === 'idle' || category === 'formation') subtitle = textFor(lang, category)
    else if (category === 'ex' || category === 'battle') subtitle = row.roles.length > 1
      ? textFor(lang, 'copy') + ' × ' + (row.roles.length - 1) : row.name
    if (row.supplemental) subtitle = textFor(lang, 'supplemental') + ' · ' + subtitle
    if (row.suggested) subtitle = textFor(lang, 'suggested') + ' · ' + subtitle
    const search = normalizeSearch([title, subtitle, row.name, decodeURIComponent(row.id), row.stage,
      ...row.actors, ...source.map(m => m?.search), ...row.roles].join(' '))
    return { ...row, title, subtitle, names, preview, search }
  })
  // Different versions may have the same localized name and duration.
  // Number collisions in stable manifest order before filtering or sorting.
  const counts = new Map<string, number>()
  const next = new Map<string, number>()
  const identity = (c: Card) => category === 'furniture' ? c.title : c.title + '\n' + c.subtitle
  for (const c of cards) counts.set(identity(c), (counts.get(identity(c)) ?? 0) + 1)
  for (const c of cards) {
    const key = identity(c)
    if (counts.get(key)! <= 1) continue
    const number = (next.get(key) ?? 0) + 1
    next.set(key, number)
    c.title = String(number).padStart(2, '0') + ' · ' + c.title
    c.search += ' ' + normalizeSearch(c.title)
  }
  if (category === 'takes' || category === 'aliases') {
    cards.sort((a, b) => (a.preview ?? Infinity) - (b.preview ?? Infinity) ||
      clipNumber(a.name).localeCompare(clipNumber(b.name), 'en', { numeric: true }))
  }
  if (category === 'ex' || category === 'furniture') cards.sort((a, b) => b.roles.length - a.roles.length)
  return cards
}

export function matches(cards: Card[], query: string) {
  // Pasted manifest IDs can contain numbers that also occur in the source
  // scene, character key or clip number. Prefer the exact identifier.
  const id = query.trim()
  if (id.includes('/')) {
    const row = cards.find(c => c.id === id || decodeURIComponent(c.id) === id)
    if (row) return [row]
  }
  const words = normalizeSearch(query).split(' ').filter(Boolean)
  return words.length ? cards.filter(card => words.every(word => card.search.includes(word))) : cards
}

/** Existing roles have priority over positions. Reusing a single actor
 * fills just one seat and leaves the rest available for the original cast. */
export function carryCast(slots: Slot[], activeId: number, id: string, keys: string[]) {
  const actors: Record<string, string> = {}, heads: Record<string, string> = {}
  const seats = screenOrder(id, keys, key => key)
  const available = screenOrder(slots[0]?.recast?.scene ?? '', slots, slot => slot.recast?.role ?? '')
  function take(key: string, index: number) {
    if (index < 0 || index >= available.length) return
    const [slot] = available.splice(index, 1)
    actors[key] = slot.actor
    if (slot.headActor) heads[key] = slot.headActor
  }
  if (seats.length === 1) take(seats[0], available.findIndex(s => s.id === activeId))
  else {
    for (const k of seats) take(k, available.findIndex(s => s.recast?.role === k))
    for (const k of seats) if (!Object.hasOwn(actors, k)) take(k, 0)
  }
  return { actors, heads }
}
