import { withJpActors } from './jpActors'
import { studioDataBase, studioDataURL, usesStudioMirror } from './studioMirror.js'
import { fallbackCatalog } from '../data/fallbackCatalog'
import { keiPrototypeRig, storyModels } from '../data/storyModels'
import { propModelIds } from '../data/propModels'
import { studentNames, type StudentName } from '../i18n/studentNames'
import { studentSchools, type School } from '../i18n/schools'
import { localized, type Localized } from '../i18n/types'
import { fetchWikiData } from './catalogFeeds.js'
import { modelSearch } from './catalogSearch'
import { enrichWithSchaleDb } from './schaleSync'
export { normalizeSearch, variantLabel, modelLabel, extraOutfitTags, filterCharacters } from './catalogSearch'

interface WikiModel {
  id: string
  label: string
  skin: string
  file: string
}
export interface WikiCatalogData {
  base: string
  characters: { name: string; models: WikiModel[] }[]
}
export interface CatalogModel extends WikiModel {
  school: School
  student: string
  names: Localized
  tags: string[]
  aliases?: string
  url: string
  search: string
  hasProps: boolean
}

const archivedFiles = new Set(fallbackCatalog.characters.flatMap(group => group.models.map(entry => entry.file)))

function catalogModels(data: WikiCatalogData): CatalogModel[] {
  const archive = studioDataBase && studioDataURL('studio-models/')
  const models: CatalogModel[] = data.characters.flatMap(({ name, models }) => {
    const key = name as StudentName
    const names = Object.hasOwn(studentNames, name) ? studentNames[key] : localized(name, name, name, name)
    const school = Object.hasOwn(studentSchools, name) ? studentSchools[key] : 'other'
    return models.map(entry => {
      const model = {
        ...entry,
        student: name,
        school,
        names,
        tags: entry.skin ? entry.skin.split(/\s*\/\s*/) : [name === 'Material Development Club Member' ? 'NPC' : 'Default'],
        url: entry.id === 'Kei (Prototype)' ? keiPrototypeRig
          : new URL(entry.file, archive && (usesStudioMirror || archivedFiles.has(entry.file)) ? archive : data.base).href,
        hasProps: propModelIds.has(entry.id),
      }
      return { ...model, search: modelSearch(model) }
    })
  })
  const known = new Set(models.map(model => model.id))
  for (const { id, names, school, url, aliases } of storyModels) {
    if (known.has(id)) continue
    const model = { id, names, school, url, aliases, file: url, student: names.en, label: names.en,
      skin: '', tags: ['NPC'], hasProps: false }
    models.push({ ...model, search: modelSearch(model) })
  }
  return models
}

export const snapshotModels = withJpActors(catalogModels(fallbackCatalog))
export async function loadWikiCatalog(): Promise<{ models: CatalogModel[]; status: 'live' | 'offline' }> {
  try {
    const models = withJpActors(catalogModels(await fetchWikiData()))
    return { models: await enrichWithSchaleDb(models), status: usesStudioMirror ? 'offline' : 'live' }
  } catch {
    return { models: snapshotModels, status: 'offline' }
  }
}
