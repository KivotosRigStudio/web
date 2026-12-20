import { runtimeBase } from './webRuntime'
import { cafeSources, cafeFileUrl, readCafeIndex } from './cafeAssetSource'
import type { Language } from '../i18n/types'
import { parseFurnitureFiles } from './furniturePack'
import { joinCafeMotions, registerCafeWindow } from '../engine/CafeMotionWindow'
import { registerCafeMirror } from '../engine/CafeMirror'

type Motion = { role?: string; track?: string; student: number; clip: string; file: string; offset: [number, number, number]; yaw: number; start: number; duration: number; clipIn: number; furnitureClip?: string }
export type CafeEntry = { id: string; model?: string; names: Record<Language, string>; motions: Motion[] }
const localNames: Record<string, Partial<CafeEntry['names']>> = {
  211320: { zh: '电脑工作台', ko: '컴퓨터 작업대', en: 'Computer Workstation' },
  211321: { zh: '赛车游戏机', ko: '레이싱 게임기', en: 'Racing Arcade Machine' },
  211324: { zh: '实木花架', ko: '원목 화분대', en: 'Wooden Plant Stand' },
}
export function cafeName(entry: CafeEntry, language: Language) {
  const name = entry.names[language]
  if (import.meta.env?.LOCAL_PLAYER && (!name || name === entry.names.ja))
    return localNames[entry.id]?.[language] ?? name ?? entry.names.en
  return name || entry.names.en
}
// Face the idol stage directly so the lead does not hide a partner. In the
// throne's second branch the actor stands behind the chair, between the posts.
export function cafeCamera(clip = '') {
  if (/_idolstage_/i.test(clip)) return 'front'
  if (/_throne_02_/i.test(clip)) return 'side'
  return 'cafeTable'
}

const sources = () => cafeSources(document.baseURI, runtimeBase ?? import.meta.env?.BASE_URL, import.meta.env?.VITE_CAFE_ASSET_BASE)
let usingOverlay = false
const fetchAsset = async (url: URL) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000) })
  if (!response.ok) throw Error('cafe asset not found')
  return response
}
export const cafeModelURL = (path: string) => cafeFileUrl(path, sources(), usingOverlay)
const fetchFile = (path: string) => fetchAsset(cafeModelURL(path))
const assetPath = (path: unknown, folder: string): path is string =>
  typeof path === 'string' && new RegExp('^' + folder + '/[0-9-]+\\.glb$').test(path)

export function parseCafeCatalog(raw: unknown): CafeEntry[] {
  const data = raw as { version?: number; items?: CafeEntry[] }
  if (data?.version !== 1 || !Array.isArray(data.items)) throw Error('cafe catalog version')
  const ids = new Set<string>()
  return data.items.map((entry) => {
    if (typeof entry?.id !== 'string' || !/^\d+$/.test(entry.id) || ids.has(entry.id)
      || !entry.names || !['zh', 'ja', 'ko', 'en'].every((key) => typeof entry.names[key as Language] === 'string')
      || !Array.isArray(entry.motions) || (entry.model !== undefined && !assetPath(entry.model, 'models'))
      || (!entry.model && entry.motions.length)
      || entry.motions.some((m) => !m || !Number.isSafeInteger(m.student) || !m.clip
        || typeof m.clip !== 'string' || !assetPath(m.file, 'motion') || !Array.isArray(m.offset)
        || m.offset.length !== 3 || ![...m.offset, m.yaw, m.start, m.duration, m.clipIn].every(Number.isFinite)
        || (m.furnitureClip !== undefined && (typeof m.furnitureClip !== 'string' || !/^Furniture_\d+$/.test(m.furnitureClip)))
        || m.duration <= 0 || m.start < 0 || m.clipIn < 0)) throw Error('invalid café item')
    ids.add(entry.id)
    return entry
  })
}

// An interaction may contain exclusive alternatives with identical timestamps.
// Only sibling roles within the selected track belong to this performance.
export function cafePartnerTracks(entry: CafeEntry, selected: Motion) {
  const roles = new Map<string, { motion: Motion; at: number; inPoint: number; duration: number }[]>()
  if (!selected.role || !selected.track) return roles
  const end = selected.start + selected.duration
  // Numeric suffixes select alternate performances on a RequiredTrack. The
  // bed has two actors in each branch, the throne has one actor in either.
  // Playing both branches at once stacks two bodies on each seat.
  const numericRole = /^(\d+)(?:_(\d+))?$/
  const current = numericRole.exec(selected.role)
  for (const motion of entry.motions) {
    if (!motion.role || motion.role === selected.role || motion.track !== selected.track) continue
    const other = numericRole.exec(motion.role)
    if (current && other && (current[1] === other[1] ||
      (current[2] !== undefined && other[2] !== undefined && current[2] !== other[2]))) continue
    const start = Math.max(selected.start, motion.start)
    const duration = Math.min(end, motion.start + motion.duration) - start
    if (duration < 0.0001) continue
    const segments = roles.get(motion.role) ?? []
    segments.push({ motion, at: start - selected.start, inPoint: motion.clipIn + start - motion.start, duration })
    roles.set(motion.role, segments)
  }
  for (const segments of roles.values()) segments.sort((a, b) => a.at - b.at)
  return roles
}

export async function loadCafePartners(entry: CafeEntry, selected: Motion) {
  const tracks = [...cafePartnerTracks(entry, selected).values()]
  return Promise.all(tracks.map(async (segments) => {
    const motion = segments[0].motion
    const files = new Map<string, Promise<File>>()
    function fileFor(part: Motion) {
      let pending = files.get(part.file)
      if (!pending) {
        pending = fetchFile(part.file).then(async (r) => new File([await r.blob()], part.clip + '.glb'))
        files.set(part.file, pending)
      }
      return pending
    }
    const file = await fileFor(motion)
    if (segments.length === 1 && segments[0].at < .00001) {
      registerCafeWindow(file, { name: motion.clip, inPoint: segments[0].inPoint, duration: selected.duration })
      return { motion, file }
    }
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    const loader = new GLTFLoader()
    const clips = new Map<string, ReturnType<typeof loader.parseAsync>>()
    const parts = await Promise.all(segments.map(async (segment) => {
      const part = segment.motion
      let parsed = clips.get(part.file)
      if (!parsed) {
        parsed = fileFor(part).then((source) => source.arrayBuffer()).then((bytes) => loader.parseAsync(bytes, ''))
        clips.set(part.file, parsed)
      }
      const clip = (await parsed).animations.find((c) => c.name === part.clip)
      if (!clip) throw Error('missing partner clip')
      return { ...segment, clip }
    }))
    const sequence = joinCafeMotions(motion.clip, selected.duration, parts)
    registerCafeWindow(file, { name: motion.clip, inPoint: 0, duration: selected.duration, sequence })
    return { motion, file }
  }))
}

let catalog: Promise<CafeEntry[]> | undefined
export const loadCafeCatalog = () => catalog ??= readCafeIndex(sources(), async url => (await fetchAsset(url)).json(), parseCafeCatalog)
  .then(next => { usingOverlay = next.usingOverlay; return next.entries })
  .catch((e) => { catalog = undefined; throw e })

// Lazy load only the chosen prop and character clip. Existing manual imports use the same validation.
export async function loadCafeInteraction(entry: CafeEntry, motion: Motion, language: Language) {
  if (!entry.model || !entry.motions.includes(motion)) throw Error('missing café interaction')
  const [furniture, student] = await Promise.all([fetchFile(entry.model), fetchFile(motion.file)])
  const studentFile = new File([await student.blob()], motion.clip + '.glb')
  registerCafeWindow(studentFile, {
    name: motion.clip, inPoint: motion.clipIn, duration: motion.duration,
    // The Ice Pool clip animates multiple bodies. Bip001 stays behind the pool
    // while the moving, visible swim role is authored on Bip003.
    body: entry.id === '210327' && motion.clip === 'CH0219_my_event062_icepool_01' ? 'Bip003' : undefined,
  })
  // In the standalone scene the Shaved Ice Bar has no game-grid placement
  // adjustment. Keep the student on the working side of the counter.
  const offset = [...motion.offset] as Motion['offset']
  if (entry.id === '9302' && motion.clip === 'CH0180_my_seahouse_01_table_05_01') offset[0] -= 0.32
  const furnitureFile = new File([await furniture.blob()], 'furniture.glb')
  if (entry.id === '210366') registerCafeMirror(furnitureFile)
  return parseFurnitureFiles([
    furnitureFile,
    studentFile,
    new File([JSON.stringify({
      name: cafeName(entry, language), furniture: 'furniture.glb', student: motion.clip + '.glb',
      studentClip: motion.clip, furnitureClip: motion.furnitureClip ?? '', offset, yaw: motion.yaw,
    })], 'pack.json'),
  ])
}
