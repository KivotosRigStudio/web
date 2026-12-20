import { fetchPublishedAsset, runtimeBase } from './webRuntime'
import extraClips from '../data/publishedRecastFiles.json' with { type: 'json' }
import { tagMotionFile } from '../engine/MotionBranch'
import { backgroundFile, readBackground } from './recastBackground'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { RecastCamera, RecastPart } from '../engine/RecastTrack'
import type { Vec3 } from '../engine/RigDefinition'

const kinds = ['character', 'formation', 'story', 'field', 'undercover', 'game', 'npc', 'joint', 'cafe', 'lobby'] as const
export type RecastKind = (typeof kinds)[number]

export interface RecastAction {
  id: string
  kind: RecastKind
  name: string
  rig: string
  actor?: string
  driver?: string
  duration: number
  file: string
  matched: number
  paths: number
  mouth?: RecastPart['mouth']
  stage?: string
  candidate?: boolean
  mapping?: 'gesture'
}
export function missingTwinsActor(id: string, actor?: string) {
  return !actor && (id === 'npc/twinsturret-highlander-mg-op-cutin' ||
    id === 'npc/twinsturret-highlander-mg-phasechange-cutin')
}

export interface PartSpec {
  action: string
  at: number
  span: number
  offset: number
  speed: number
  hold?: boolean
}
export interface RoleSpec {
  key: string
  parts: PartSpec[]
  position?: Vec3
  yaw?: number
}
export interface RecastScene {
  id: string
  name: string
  kind: RecastKind
  duration: number
  roles: RoleSpec[]
  camera?: { file: string; original?: string; fps: number; cuts: number[] }
  background?: string
  audio?: string
  suggested?: boolean
  supplemental?: boolean
}
export interface RecastCatalog {
  version: 1
  actions: RecastAction[]
  scenes: RecastScene[]
}

const key = (x: string) => typeof x === 'string' && /^[a-z0-9][a-z0-9/_-]{0,240}$/i.test(x)
const positive = (n: number) => Number.isFinite(n) && n > 0
const safeFile = (file: string, camera = false) => typeof file === 'string' &&
  (camera ? /^[a-f0-9]{2}\/[a-f0-9]{24}\.bin$/ : /^[a-f0-9]{2}\/[a-f0-9]{24}\.glb\.gz$/).test(file)

export function parseRecastCatalog(data: unknown): RecastCatalog {
  const raw = data as RecastCatalog
  if (raw?.version !== 1 || !Array.isArray(raw.actions) || !Array.isArray(raw.scenes))
    throw Error('recast_catalog_version')
  const actions = new Set<string>(), scenes = new Set<string>()
  for (const a of raw.actions) {
    if (!a || !key(a.id) || actions.has(a.id) || !kinds.includes(a.kind) ||
      typeof a.name !== 'string' || !a.name || typeof a.rig !== 'string' ||
      (a.stage !== undefined && (a.kind !== 'story' || !key(a.stage))) ||
      (a.mapping !== undefined && a.mapping !== 'gesture') ||
      (a.actor !== undefined && typeof a.actor !== 'string') ||
      (a.driver !== undefined && typeof a.driver !== 'string') ||
      !positive(a.duration) || !safeFile(a.file) ||
      !Number.isSafeInteger(a.matched) || !Number.isSafeInteger(a.paths) || a.matched < 6 || a.paths < a.matched ||
      (a.mouth !== undefined && (!Array.isArray(a.mouth) ||
        a.mouth.some(c => !Array.isArray(c) || !Number.isFinite(c[0]) || (c[1] !== null && !Number.isInteger(c[1]))))))
      throw Error('invalid_recast_action')
    // Older published catalogs inferred the actor from the scene prefix.
    if (a.name === 'NP0186_Appear_Cutin_hina' && a.rig === 'hina_original') a.actor = 'Hina'
    if (a.name === 'CH0263_Senario01_OP_EN0186' && a.rig === 'np0186') a.actor = 'NPC HoshinoPast'
    actions.add(a.id)
  }
  for (const scene of raw.scenes) {
    if (!scene || !key(scene.id) || scenes.has(scene.id) || actions.has(scene.id) ||
      !kinds.includes(scene.kind) || typeof scene.name !== 'string' || !positive(scene.duration) ||
      (scene.supplemental !== undefined && (scene.kind !== 'story' || typeof scene.supplemental !== 'boolean')) ||
      !Array.isArray(scene.roles) || scene.roles.length < 1 || scene.roles.length > (scene.kind === 'story' ? 8 : 4))
      throw Error('invalid_recast_scene')
    scenes.add(scene.id)
    if (scene.audio !== undefined && (scene.kind !== 'story' || typeof scene.audio !== 'string' ||
      !/^[a-f0-9]{2}\/[a-f0-9]{24}\.(wav|ogg|mp3)$/.test(scene.audio))) throw Error('invalid_recast_audio')
    const keys = new Set<string>()
    for (const role of scene.roles) {
      if (!role || !key(role.key) || keys.has(role.key) ||
        (role.position !== undefined && (!Array.isArray(role.position) || role.position.length !== 3 || !role.position.every(Number.isFinite))) ||
        (role.yaw !== undefined && !Number.isFinite(role.yaw)) ||
        !Array.isArray(role.parts) || !role.parts.length ||
        role.parts.some((p, i) => !p || !actions.has(p.action) || !Number.isFinite(p.at) || p.at < 0 ||
          (i > 0 && p.at < role.parts[i - 1].at) || !Number.isFinite(p.offset) || p.offset < 0 ||
          (p.hold !== undefined && typeof p.hold !== 'boolean') ||
          !positive(p.span) || p.at + p.span > scene.duration + .0001 || !positive(p.speed)))
        throw Error('invalid_recast_role')
      keys.add(role.key)
    }
    if (scene.background !== undefined && (scene.kind !== 'story' || !backgroundFile(scene.background)))
      throw Error('invalid_recast_background')
    const cam = scene.camera
    if (cam && (!safeFile(cam.file, true) || (cam.original !== undefined && !safeFile(cam.original, true)) ||
      !Number.isInteger(cam.fps) || cam.fps < 1 || cam.fps > 240 ||
      !Array.isArray(cam.cuts) || !cam.cuts.every(t => Number.isSafeInteger(t) && t >= 0 && t <= Math.round(scene.duration * cam.fps))))
      throw Error('invalid_recast_camera')
  }
  const staged = new Map(raw.scenes.map(scene => [scene.id, scene]))
  for (const a of raw.actions) {
    if (!a.stage) continue
    const s = staged.get(a.stage)
    if (s?.kind !== 'story' || !s.background || !s.camera ||
        !s.roles.some(r => r.key === a.rig && r.parts.some(p => p.action === a.id && !p.hold)))
      throw Error('invalid_story_source')
  }
  return raw
}

const root = () => new URL(import.meta.env?.VITE_RECAST_ASSET_BASE ||
  (import.meta.env?.BASE_URL ?? '/') + 'jp-recast/', document.baseURI)

const additional = new Set(extraClips)
export const recastAssetURL = (path: string) =>
  new URL(path, runtimeBase && additional.has(path) ? runtimeBase + 'jp-recast/' : root())

async function read(path: string, signal?: AbortSignal) {
  const limit = AbortSignal.timeout(60_000)
  const url = recastAssetURL(path)
  const requestSignal = signal ? AbortSignal.any([limit, signal]) : limit
  const response = runtimeBase && !path.endsWith('.json')
    ? await fetchPublishedAsset(url.href, requestSignal)
    : await fetch(url, { signal: requestSignal })
  if (!response.ok) throw Error('recast_http_' + response.status)
  return response
}

let pending: Promise<RecastCatalog> | undefined
export function loadRecastCatalog() {
  return pending ??= read('index.json').then(r => r.json()).then(parseRecastCatalog)
    .catch(e => { pending = undefined; throw e })
}

export interface NativeClip {
  story?: string
  index: number
  name: string
  duration: number
}
export interface NativeModel {
  actor: string
  combinedFace?: boolean
  clips: NativeClip[]
}

export function parseNativeCatalog(data: unknown): NativeModel[] {
  const value = data as { version: number; models: NativeModel[] }
  if (value?.version !== 1 || !Array.isArray(value.models)) throw Error('invalid_model_catalog')
  const actors = new Set<string>()
  for (const model of value.models) {
    if (!model || !model.actor || typeof model.actor !== 'string' || actors.has(model.actor) ||
      (model.combinedFace !== undefined && typeof model.combinedFace !== 'boolean') ||
      !Array.isArray(model.clips) || !model.clips.length ||
      model.clips.some((clip, i) => !clip || !Number.isSafeInteger(clip.index) || clip.index < 0 ||
        (i > 0 && clip.index <= model.clips[i - 1].index) || typeof clip.name !== 'string' ||
        (clip.story !== undefined && (!key(clip.story) || !clip.story.startsWith('story/'))) ||
        !clip.name || !positive(clip.duration))) throw Error('invalid_model_clip')
    actors.add(model.actor)
  }
  return value.models
}

let native: Promise<NativeModel[]> | undefined
export function loadNativeCatalog() {
  return native ??= read('models.json').then(r => r.json()).then(parseNativeCatalog)
    .catch(e => { native = undefined; throw e })
}

export async function readRecastMotion(action: RecastAction, signal: AbortSignal, keepRoot = false) {
  if (!safeFile(action.file)) throw Error('invalid_recast_path')
  const bytes = await (await read(action.file, signal)).arrayBuffer()
  signal.throwIfAborted()
  const signature = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength))
  const buffer = signature[0] === 31 && signature[1] === 139
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : bytes
  signal.throwIfAborted()
  const header = new DataView(buffer)
  if (buffer.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(8, true) !== buffer.byteLength || header.getUint32(16, true) !== 0x4e4f534a)
    throw Error('invalid_recast_glb')
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, header.getUint32(12, true))))
  if (doc.meshes?.length || doc.images?.length || doc.buffers?.length !== 1 || doc.buffers[0].uri)
    throw Error('invalid_recast_rig')
  const parsed = await new GLTFLoader().parseAsync(buffer, '')
  const clip = parsed.animations.find(c => c.name === action.name)
  if (!clip || !clip.tracks.length || Math.abs(clip.duration - action.duration) > .001 ||
    !clip.tracks.every(track => track.times.every(Number.isFinite) && track.values.every(Number.isFinite)))
    throw Error('invalid_recast_clip')
  signal.throwIfAborted()
  return { clip, file: tagMotionFile(new File([buffer], action.name + '.glb'), action.rig),
    root: keepRoot ? parsed.scene : undefined }
}

export function readRecastBackground(scene: RecastScene, signal: AbortSignal) {
  return readBackground(scene, signal, read)
}

export async function readRecastCamera(scene: RecastScene, signal: AbortSignal, original = false): Promise<RecastCamera | undefined> {
  if (!scene.camera) return
  const { fps, cuts } = scene.camera
  const file = original && scene.camera.original ? scene.camera.original : scene.camera.file
  if (!safeFile(file, true)) throw Error('invalid_recast_camera')
  const data = await (await read(file, signal)).arrayBuffer()
  signal.throwIfAborted()
  const values = new Float32Array(data)
  if (values.length !== 10 * (Math.round(scene.duration * fps) + 1) || !values.every(Number.isFinite))
    throw Error('invalid_recast_camera')
  for (let i = 0; i < values.length; i += 10) {
    if (values[i + 7] <= 0 || values[i + 7] >= 180 || values[i + 8] <= 0 || values[i + 9] <= values[i + 8] ||
      Math.abs(Math.hypot(values[i + 3], values[i + 4], values[i + 5], values[i + 6]) - 1) > .001)
      throw Error('invalid_recast_lens')
  }
  return {
    values, cuts: new Set(cuts), original,
    shot: { id: scene.id, duration: scene.duration, fps, stride: 10, near: values[8], far: values[9] },
  }
}
