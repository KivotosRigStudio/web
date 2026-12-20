import { directActorId } from './recastActorSources'
import { jpAssets } from './jpAssets'
import { jpStudent, jpStudents, type JpStudent } from '../engine/jpRoster'
import hashes from '../data/jpExActorHashes.json' with { type: 'json' }
import { studentSchools } from '../i18n/schools'
import { studentNames, type StudentName } from '../i18n/studentNames'
import { localized } from '../i18n/types'
import { modelSearch } from './catalogSearch'
import type { CatalogModel } from './wikiCatalog'

const root = jpAssets.actors
const byId: Record<string, string> = hashes
const normalize = (name: string) => name.normalize('NFKC').toLowerCase()
const urls = new Map<string, string>()
const actors = new Map<string, JpStudent>()
for (const actor of jpStudents) {
  if (!byId[actor.id]) continue
  for (const name of [actor.studio, actor.en]) {
    const key = normalize(name)
    if (!actors.has(key)) actors.set(key, actor)
  }
}

export function jpActorURL(name: string, sourceId?: string) {
  if (!root) return
  const key = normalize(name)
  const chosen = jpStudent(sourceId)
  const actor = chosen && [chosen.en, chosen.studio].some((n) => normalize(n) === key) ? chosen : actors.get(key)
  if (!actor || !byId[actor.id]) return
  let url = urls.get(actor.id)
  if (!url) {
    const directory = new URL(root, document.baseURI)
    url = new URL(actor.id + '.glb?v=' + byId[actor.id], directory).href
    urls.set(actor.id, url)
  }
  return url
}

// An explicit original student ID may name a different underlying asset even
// when the default library card shares its display name (e.g. Armed Hoshino).
export function qualifiedJpActorURL(key: string) {
  if (!root || !key.startsWith('jp-actor:')) return
  const id = directActorId(key), student = id ? jpStudent(id) : undefined
  return student ? jpActorURL(student.studio, student.id) : undefined
}

// These exact costumes have upright, neutral bind rigs in the model library.
const neutralCastModels = new Set(['Akane (School Uniform)', 'Reisa (Magical)', 'Utaha (Cheerleader)'])
export function jpCastActorURL(name: string, motionStudent: string, libraryURL?: string) {
  if (libraryURL && neutralCastModels.has(name) && jpStudent(motionStudent)?.studio !== name) return libraryURL
  return jpActorURL(name, motionStudent)
}

export function withJpActors(models: CatalogModel[]) {
  if (!root) return models
  const result = [...models]
  const known = new Set(models.map((m) => normalize(m.id)))
  for (const source of jpStudents) {
    if (known.has(normalize(source.studio))) continue
    const url = jpActorURL(source.studio, source.id)
    if (!url) continue
    known.add(normalize(source.studio))
    const student = source.studio.replace(/ \(.+\)$/, '')
    const skin = source.studio.slice(student.length + 2, -1).replaceAll(') (', ' / ')
    const zh = source.zh === source.ja && /[ァ-ヿ]/.test(source.zh) ? source.en + ' · ' + source.ja : source.zh
    const key = student as StudentName
    const model: CatalogModel = {
      id: source.studio, label: source.studio, skin, file: source.id + '.glb',
      student, school: studentSchools[key] ?? models.find((m) => m.student === student)?.school ?? 'other',
      names: studentNames[key] ?? localized(zh, source.ja, source.en, source.en),
      aliases: [source.zh, source.ja, source.en].join(' '),
      tags: skin ? skin.split(' / ') : ['Default'], url, hasProps: false, search: '',
    }
    model.search = modelSearch(model)
    result.push(model)
  }
  return result
}
