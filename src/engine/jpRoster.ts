import roster from '../data/jpEx.json' with { type: 'json' }
import { modelKey } from '../services/catalogFeeds.js'
import type { Shot } from './ExSequence'
import type { Language } from '../i18n/types'

export interface JpPhase {
  name: string
  duration: number
  source: string
  shot?: Shot
}
export interface JpStudent {
  id: string
  zh: string
  ja: string
  en: string
  dev: string
  studio: string
  file: string
  cutins: JpPhase[]
  battles: JpPhase[]
}
export const jpStudents: readonly JpStudent[] = roster
export const exDonors = jpStudents.map((student) => ({
  ...student,
  cutins: student.cutins.filter((phase): phase is JpPhase & { shot: Shot } => !!phase.shot),
})).filter((student) => student.cutins.length > 0)
const donorsById = new Map(exDonors.map((student) => [student.id, student]))
export function exDonorForMotion(motion: string, selectedId?: string) {
  return donorsById.get(selectedId ?? '') ?? donorsById.get(jpMotionStudent(motion)?.id ?? '')
}
const byId = new Map(jpStudents.map((s) => [s.id, s]))
const byMotion = new Map(jpStudents.map((s) => [modelKey(s.studio), s]))
for (const student of jpStudents) {
  const alias = modelKey(student.en)
  if (!byMotion.has(alias)) byMotion.set(alias, student)
}
export function jpMotionStudent(motion: string) {
  if (motion.startsWith('jp:')) return byId.get(motion.slice(3))
  return byMotion.get(modelKey(motion)) ?? byMotion.get(modelKey(motion, true))
}
export function jpStudent(id?: string) {
  return id ? byId.get(id) : undefined
}
export function jpLabel(item: JpStudent, lang: Language) {
  const name = lang === 'zh' ? item.zh : lang === 'ja' ? item.ja : item.en
  return item.en === 'Hoshino (Armed)' ? name + ' · ' + item.dev.slice(-2) : name
}
