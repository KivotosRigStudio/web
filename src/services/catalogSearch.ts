import { donorPartAvailable } from './donorParts'
import { actorSourceSearchTerms } from './recastActorSources'
import { exDonorForMotion } from '../engine/jpRoster'
import { searchAliases, type StudentName } from '../i18n/studentNames'
import { schoolNames, type School } from '../i18n/schools'
import { variantNames } from '../i18n/variants'
import { languages, type Language } from '../i18n/types'
import type { CatalogModel } from './wikiCatalog'

export const normalizeSearch = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
export function variantLabel(tag: string, lang: Language) {
  return variantNames[tag]?.[lang] ?? tag
}
export function modelLabel(model: CatalogModel, lang: Language) {
  return (
    model.names[lang] +
    (model.skin ? ' (' + model.tags.map((tag) => variantLabel(tag, lang)).join(' / ') + ')' : '')
  )
}

export function extraOutfitTags(models: CatalogModel[], featured: readonly string[]) {
  const tags = new Set(models.flatMap((model) => model.tags))
  return [...tags].filter((tag) => !featured.includes(tag) && !/^\d+$/.test(tag))
}

export function filterCharacters(models: CatalogModel[], query: string, school: School | 'all', tag: string) {
  const needle = normalizeSearch(query)
  const terms = needle.split(' ').filter(Boolean)
  const matches = models.filter(
    (model) =>
      (school === 'all' || model.school === school) &&
      (tag === 'all' || (tag === 'hasProps' && model.hasProps) ||
        (tag === 'hasEx' && exDonorForMotion(model.id)) || model.tags.includes(tag)) &&
      terms.every((term) => model.search.includes(term)),
  )
  if (!needle) return matches
  const exact = new Set(matches.filter(m => [m.student, m.id, ...Object.values(m.names)].some(name => normalizeSearch(name) === needle)))
  return matches.sort((a, b) => Number(exact.has(b)) - Number(exact.has(a)))
}

export type ActorFilters = Record<'schools' | 'outfits' | 'types' | 'abilities', string[]>
export const emptyActorFilters: ActorFilters = { schools: [], outfits: [], types: [], abilities: [] }

export function matchingActors(models: CatalogModel[], query: string, filters: ActorFilters) {
  const { schools, outfits, types, abilities } = filters
  return filterCharacters(models, query, 'all', 'all').filter(m =>
    (!schools.length || schools.includes(m.school)) &&
    (!outfits.length || outfits.some(tag => m.tags.includes(tag))) &&
    (!types.length || types.includes(m.tags.includes('NPC') ? 'npc' : 'student')) &&
    abilities.every(key => key === 'ex' ? !!exDonorForMotion(m.id) : key === 'props' ? m.hasProps :
      (key === 'weapon' || key === 'halo') && donorPartAvailable(key, m.id, m.url) === true))
}

export function modelSearch({ student, id, label, names, school, tags, aliases }: Omit<CatalogModel, 'search'>) {
  const words = [
    student,
    id,
    label,
    ...Object.values(names),
    aliases ?? '',
    actorSourceSearchTerms(id),
    ...Object.values(schoolNames[school]),
    Object.hasOwn(searchAliases, student) ? searchAliases[student as StudentName] : '',
  ]
  for (const tag of tags) {
    words.push(tag, ...languages.map((lang) => variantLabel(tag, lang)))
    if (tag === 'Riding' || tag === 'Kid')
      words.push(...Object.values(variantNames[tag === 'Riding' ? 'Cycling' : 'Small']))
  }
  return normalizeSearch(words.join(' '))
}
