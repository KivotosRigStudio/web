import { jpMotionStudent, jpStudent } from '../engine/jpRoster'
import { create } from 'zustand'
import { snapshotModels, type CatalogModel } from '../services/wikiCatalog'
import { languages, translate, type Language, type MessageKey } from '../i18n'
import {
  defaultHalo,
  defaultWeapon,
  identityTransform,
  type HaloSettings,
  type MountedProp,
  type Transform,
  type WeaponSettings,
} from '../engine/PropTypes'
import type { ExportSettings, Viewport } from '../engine/exportSpec'
import type { JointCombo } from '../data/jointCombos'
import type { AnimationClip } from 'three'
import type { RecastTrack } from '../engine/RecastTrack'
import { linkedExBattle } from '../engine/ExSequence'
import { clipSequence, sequenceDuration } from '../engine/AnimationUtils'
import type { WebGPUState } from '../engine/WebGPUContext'
import { defaultRig, type RigSettings } from '../engine/RigDefinition'
import type { ClipInfo, Shading } from '../engine/ModelLoader'
import type { FaceTextureSupport } from '../engine/ExCharacterMaterial'

export type AssignmentTarget = 'actor' | 'motion'
export type LeftTab = 'characters' | 'joint' | 'props' | 'jpLibrary' | 'cafe' | 'recast'
export type InspectorTab = 'adjust' | 'stage' | 'export'
export type CameraPreset = 'front' | 'cafeDrums' | 'cafeTable' | 'threeQuarter' | 'side' | 'back' | 'face' | 'group' | 'reset' | 'fitCrop'
type Vec3 = [number, number, number]
export interface Lighting {
  key: number
  fill: number
  rim: number
  hemisphere: number
  ambient: number
}
export interface StageSettings {
  lighting: Lighting
  shading: Shading
  anime?: boolean
  animeAngle?: number
  animeLevels?: import('../engine/anime/settings').AnimeLevels
  outline: boolean
  width: number
  color: string
  background: 'studio' | 'transparent' | 'solid' | 'chroma'
  solidColor: string
  floorGrid: boolean
  shadow: boolean
}
export interface Slot extends Transform {
  id: number
  actor: string
  motion: string
  clip: string
  clipSelectionRevision?: number
  cafeClip?: string
  cafeWindows?: RecastTrack['windows']
  recast?: RecastTrack
  headActor?: string
  position: Vec3
  yaw: number // Radians; synchronized with rotation[1] for Phase 2 callers.
  socket?: { slotId: number; bone: string; pitch: number }
  endClip?: string
  jpEx?: string
  jpStartup?: 'loading' | 'failed'
  exBattle?: string
  exEffects?: string
  exCamera?: string
  embedded: Record<string, boolean>
  weapon: WeaponSettings
  halo: HaloSettings
  rig: RigSettings
  externalClips: AnimationClip[]
}
export interface JointSession {
  comboId: string | null
  chain: boolean
  members: {
    slotId: number
    modelId: string
    x: number
    z: number
    degrees: number
    flip: boolean
    start: string
    end: string
  }[]
}
export interface SlotRuntime {
  headAvailable?: boolean
  headStatus?: 'loading' | 'ready' | 'error'
  status: 'loading' | 'ready' | 'error'
  received: number
  total: number | null
  clips: ClipInfo[]
  actorClips: ClipInfo[]
  attachmentNames: string[]
  donorError?: boolean
  haloDonorError?: boolean
  faceTextures?: {
    actor?: FaceTextureSupport
    motion?: FaceTextureSupport
    donor?: FaceTextureSupport
    donorStatus?: 'loading' | 'ready' | 'error'
  }
  propGroups: string[]
  manualOnlyTargets?: ReadonlySet<string>
  targetNames: string[]
  sourceNames: string[]
}
interface Timeline {
  playing: boolean
  loop: boolean
  speed: number
  time: number
  duration: number
  trimStart: number
  trimEnd: number
  chainStartEnd: boolean
  seekRevision: number
}
export const initialRuntime = (previous?: SlotRuntime): SlotRuntime => ({
  // Reloading a motion leaves independently mounted donors in place.
  ...(previous?.haloDonorError && { haloDonorError: true }),
  ...(previous?.donorError && { donorError: true }),
  status: 'loading',
  received: 0,
  total: null,
  clips: [],
  actorClips: [],
  targetNames: [],
  propGroups: [],
  attachmentNames: [],
  sourceNames: [],
})
const defaultModel = 'Hina (Dress)'
export function createSlot(id: number, actor: string = defaultModel): Slot {
  return {
    id,
    actor,
    motion: actor,
    clip: 'Cafe_Reaction',
    ...identityTransform(),
    embedded: {},
    weapon: defaultWeapon(),
    halo: defaultHalo(),
    yaw: 0,
    rig: defaultRig(),
    externalClips: [],
  }
}
function readPreference(key: string) {
  try {
    return localStorage.getItem('kivotos.' + key)
  } catch {
    return null
  }
}
function savePreference(key: string, value: string) {
  try {
    localStorage.setItem('kivotos.' + key, value)
  } catch {
    /* Private browsing. */
  }
}

export function detectBrowserLanguage(
  saved: string | null | undefined,
  navLanguage?: string,
  navLanguages?: readonly string[],
): Language {
  const preference = languages.find((lang) => lang === saved)
  if (preference) return preference

  const locale = navLanguage || navLanguages?.[0] || ''
  switch (locale.split(/[-_]/, 1)[0].trim().toLowerCase()) {
    case 'zh':
    case 'cmn':
    case 'yue':
    case 'wuu':
      return 'zh'
    case 'ja':
    case 'jp':
      return 'ja'
    case 'ko':
    case 'kr':
      return 'ko'
    default:
      return 'en'
  }
}

const firstLanguage = detectBrowserLanguage(
  readPreference('language'),
  globalThis.navigator?.language,
  globalThis.navigator?.languages,
)

interface UI {
  clipsOpen?: boolean
  guideOpen: boolean
  left: LeftTab
  recastBrowse?: 'groups' | 'formation'
  right: InspectorTab
  leftOpen: boolean
  rightOpen: boolean
  target: AssignmentTarget
  skeleton: boolean
  gizmo: 'off' | 'move' | 'rotate' | 'scale'
}
interface StudioState {
  gpu: Pick<WebGPUState, 'status' | 'label'>
  setGpu: (gpu: StudioState['gpu']) => void
  language: Language
  theme: 'light' | 'dark'
  recentPicks: string[]
  ui: UI
  models: CatalogModel[]
  wiki: 'connecting' | 'live' | 'offline'
  localFiles: Record<string, File>
  slots: Slot[]
  activeId: number
  runtime: Partial<Record<number, SlotRuntime>>
  stage: StageSettings
  camera: { preset: CameraPreset; revision: number; recastFocus?: { slot: number; face: boolean } }
  props: MountedProp[]
  selectedProp: string | null
  proxyBase: string
  indexUrl: string
  setUrl: (key: 'proxyBase' | 'indexUrl', url: string) => void
  selectProp: (id: string) => void
  updateSlot: (id: number, patch: Partial<Slot>) => void
  castActor: (id: number, actor: string) => void
  leaveRecast: (id: number, keepMotion?: boolean) => void
  loadFormation: (combo: JointCombo, clips: AnimationClip[][]) => void
  transformSlot: (id: number, transform: Partial<Transform>) => void
  joint: JointSession
  timeline: Timeline
  viewport: Viewport
  exportSettings: ExportSettings
  setLanguage: (lang: Language) => void
  toggleTheme: () => void
  updateUI: (value: Partial<UI>) => void
  setCatalog: (models: CatalogModel[], status: 'live' | 'offline') => void
  addCafePartner: (actor: string, placement: Partial<Slot>) => number
  addSlot: () => void
  removeSlot: (id: number) => void
  focusSlot: (id: number) => void
  assign: (role: AssignmentTarget, model: string) => void
  swap: () => void
  registerFile: (file: File, motionOnly?: boolean) => string
  openLocal: (file: File) => void
  applyExternalClips: (id: number, clips: AnimationClip[]) => void
  setClip: (name: string) => void
  updateRuntime: (id: number, data: Partial<SlotRuntime>) => void
  setStage: (settings: Partial<StageSettings>) => void
  setCamera: (preset: CameraPreset) => void
  setTimeline: (update: Partial<Timeline>) => void
  seek: (time: number) => void
  setSlotRig: (id: number, rig: Partial<Slot['rig']>) => void
  placeSlot: (id: number, position: Vec3, yaw: number) => void
  setJoint: (update: Partial<JointSession>) => void
  upsertProp: (prop: MountedProp) => void
  removeProp: (id: string) => void
  setExport: (update: Partial<ExportSettings>) => void
}

// Partners hold their final start pose until every member is ready for the end clip.
export function formationStartWindow(slots: Slot[], runtime: StudioState['runtime'], chain: boolean) {
  if (!chain) return 0
  return Math.max(
    0,
    ...slots.map((slot) =>
      slot.endClip ? (runtime[slot.id]?.clips.find((c) => c.name === slot.clip)?.duration ?? 0) : 0,
    ),
  )
}
function stageDuration(slots: Slot[], runtime: StudioState['runtime'], chain: boolean, props: MountedProp[]) {
  const startWindow = formationStartWindow(slots, runtime, chain)
  return Math.max(
    0,
    ...props.filter((p) => p.syncAnimation).map((p) => p.clips.find((c) => c.name === p.clip)?.duration ?? 0),
    ...slots.map((slot) => {
      const clips = runtime[slot.id]?.clips ?? []
      if (!clips.length && slot.recast?.loadingDuration && runtime[slot.id]?.status !== 'error')
        return slot.recast.loadingDuration
      const battle = linkedExBattle(slot, clips)
      return sequenceDuration(
        clipSequence(clips, slot.clip, !!battle || chain, battle?.name ?? slot.endClip),
        slot.endClip ? startWindow : 0,
      )
    }),
  )
}
function clampTrim(t: Timeline, fps: number, movingStart: boolean) {
  const gap = t.duration > 0 ? Math.min(1, 1 / (fps * t.duration)) : 0
  t.trimStart = Math.max(0, Math.min(1 - gap, t.trimStart))
  t.trimEnd = Math.max(gap, Math.min(1, t.trimEnd))
  if (movingStart) t.trimStart = Math.min(t.trimStart, t.trimEnd - gap)
  else t.trimEnd = Math.max(t.trimEnd, t.trimStart + gap)
}
function resizeTime(timeline: Timeline, duration: number, fps: number): Timeline {
  const next = { ...timeline, duration }
  clampTrim(next, fps, false)
  if (
    duration === timeline.duration &&
    next.trimStart === timeline.trimStart &&
    next.trimEnd === timeline.trimEnd
  )
    return timeline
  next.time = Math.max(next.trimStart * duration, Math.min(next.time, next.trimEnd * duration))
  next.seekRevision++
  return next
}
function resetTime(timeline: Timeline, duration: number): Timeline {
  return {
    ...timeline,
    duration,
    time: 0,
    trimStart: 0,
    trimEnd: 1,
    seekRevision: timeline.seekRevision + 1,
  }
}
// Runtime may select a provisional clip while a donor loads. Only explicit clip choices supersede a pending selection.
function patchSlot(slot: Slot, change: Partial<Slot>): Slot {
  const next = { ...slot, ...change }
  if (!('recast' in change) && ('motion' in change || 'externalClips' in change ||
    (change.clip !== undefined && change.clip !== slot.clip)))
    next.recast = slot.recast?.file && !('motion' in change)
      ? { scene: slot.recast.scene, role: slot.recast.role, file: slot.recast.file }
      : undefined
  if (slot.jpStartup && !('jpStartup' in change) &&
    ('motion' in change || 'clip' in change || 'externalClips' in change))
    next.jpStartup = undefined
  if (!('cafeClip' in change) && ('motion' in change || 'clip' in change || 'externalClips' in change))
    next.cafeClip = undefined
  if (!next.cafeClip) next.cafeWindows = undefined
  if (change.clip !== undefined) next.clipSelectionRevision = (slot.clipSelectionRevision ?? 0) + 1
  return next
}
const mobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches
export const useStudioStore = create<StudioState>((set, get) => {
  const updateActive = (change: Partial<Slot>) =>
    set((state) => {
      const slots = state.slots.map((s) => (s.id === state.activeId ? patchSlot(s, change) : s))
      const runtime =
        change.actor || change.motion
          ? { ...state.runtime, [state.activeId]: initialRuntime(state.runtime[state.activeId]) }
          : state.runtime
      return {
        slots,
        runtime,
        timeline: resetTime(
          state.timeline,
          stageDuration(slots, runtime, state.timeline.chainStartEnd, state.props),
        ),
      }
    })
  return {
    gpu: { status: 'probing', label: '' },
    setGpu: (gpu) => set({ gpu }),
    language: firstLanguage,
    theme: readPreference('theme') === 'dark' ? 'dark' : 'light',
    recentPicks: [],
    ui: {
      guideOpen: false,
      left: 'characters',
      right: 'adjust',
      leftOpen: !mobile,
      rightOpen: !mobile,
      target: 'actor',
      skeleton: false,
      gizmo: 'off',
    },
    models: snapshotModels,
    wiki: 'connecting',
    localFiles: {},
    slots: [createSlot(1)],
    activeId: 1,
    runtime: {},
    stage: {
      lighting: { key: 1.7, fill: 0.55, rim: 0.35, hemisphere: 1.2, ambient: 0.45 },
      shading: 'unlit',
      outline: true,
      width: 25,
      color: '#23182e',
      background: 'studio',
      solidColor: '#dce8f7',
      floorGrid: true,
      shadow: true,
    },
    camera: { preset: 'front', revision: 0 },
    props: [],
    selectedProp: null,
    proxyBase: readPreference('proxyBase') ?? '',
    indexUrl: readPreference('indexUrl') ?? '',
    setUrl(key, url) {
      savePreference(key, url)
      set({ [key]: url })
    },
    selectProp: (id) => set({ selectedProp: id }),
    updateSlot: (id, patch) =>
      set((s) => {
        const original = s.slots.find((slot) => slot.id === id)
        if (!original) return s
        let runtime = patch.jpEx ? initialRuntime(s.runtime[id]) : s.runtime[id]
        // Adjusting an offset won't reload a failed donor. Keep the error
        // until the user switches the source or chooses a different asset.
        if (runtime?.haloDonorError && patch.halo &&
          (patch.halo.source !== original.halo.source || patch.halo.donor !== original.halo.donor))
          runtime = { ...runtime, haloDonorError: false }
        if (runtime?.donorError && patch.weapon &&
          (patch.weapon.source !== original.weapon.source || patch.weapon.donor !== original.weapon.donor))
          runtime = { ...runtime, donorError: false }
        const slots = s.slots.map((slot) => (slot.id === id ? patchSlot(slot, patch) : slot))
        return {
          slots,
          ...(runtime !== s.runtime[id] && { runtime: { ...s.runtime, [id]: runtime } }),
          ...('exBattle' in patch && {
            timeline: resetTime(s.timeline, stageDuration(slots, s.runtime, s.timeline.chainStartEnd, s.props)),
          }),
        }
      }),
    // A recast is a whole performance. Once a different motion has been
    // accepted, its old camera, other performers and synced furniture must
    // leave together. Manually added slots and props keep their identities.
    leaveRecast(id, keepMotion = false) {
      const s = get()
      const current = s.slots.find(slot => slot.id === id)
      if (!current?.recast) return
      const { scene, ownedProp } = current.recast
      const removed = new Set(s.slots.filter(slot => slot.id !== id && slot.recast?.scene === scene)
        .map(slot => slot.id))
      const fresh = createSlot(id, current.actor)
      if (keepMotion) {
        fresh.motion = current.motion
        fresh.externalClips = current.externalClips
        fresh.jpEx = current.jpEx
        fresh.clip = current.clip
        fresh.weapon = current.weapon
        if (current.recast.file) fresh.recast = { scene, role: current.recast.role, file: current.recast.file }
      }
      const slots = s.slots.filter(slot => !removed.has(slot.id)).map(slot => {
        if (slot.id === id) return fresh
        return slot.socket && removed.has(slot.socket.slotId) ? { ...slot, socket: undefined } : slot
      })
      const runtime = { ...s.runtime }
      for (const old of removed) delete runtime[old]
      if (!keepMotion) delete runtime[id]
      const props = s.props.filter(p => p.id !== ownedProp && (!p.slotId || !removed.has(p.slotId)))
      set({
        slots, props, runtime, activeId: removed.has(s.activeId) ? id : s.activeId,
        selectedProp: props.some(p => p.id === s.selectedProp) ? s.selectedProp : null,
        joint: { comboId: null, chain: false, members: [] },
        camera: { preset: slots.length === 1 ? 'front' : 'group', revision: s.camera.revision + 1 },
        timeline: resetTime({ ...s.timeline, chainStartEnd: false }, stageDuration(slots, runtime, false, props)),
      })
    },
    castActor(id, actor) {
      const slot = get().slots.find((k) => k.id === id)
      if (!slot || slot.actor === actor) return
      get().updateSlot(id, {
        actor,
        rig: { ...slot.rig, overrides: {}, selectedBone: '', secondaryClip: '' },
      })
    },
    transformSlot(id, transform) {
      get().updateSlot(id, {
        ...transform,
        ...(transform.rotation ? { yaw: (transform.rotation[1] * Math.PI) / 180 } : {}),
      })
    },
    loadFormation(combo, clips) {
      const slots = combo.members.map((m, i) => {
        const slot = createSlot(i + 1, m.model.slice(0, -4))
        if (combo.id === 'toramaru' && i === 1) slot.socket = { slotId: 1, bone: 'St_point', pitch: 90 }
        slot.clip = m.start
        slot.endClip = m.end
        slot.externalClips = clips[i] ?? []
        slot.position = [m.x, 0, m.z]
        slot.rotation[1] = m.deg
        slot.yaw = (m.deg * Math.PI) / 180
        slot.scale[0] = m.flip ? -1 : 1
        slot.rig.rootMode = 'prop-locked'
        return slot
      })
      const s = get()
      set({
        slots,
        runtime: {},
        activeId: 1,
        selectedProp: null,
        props: [],
        camera: { preset: 'group', revision: s.camera.revision + 1 },
        timeline: resetTime({ ...s.timeline, chainStartEnd: true }, 0),
        joint: {
          comboId: combo.id,
          chain: true,
          members: combo.members.map((m, i) => ({
            slotId: i + 1,
            modelId: slots[i].motion,
            x: m.x,
            z: m.z,
            degrees: m.deg,
            flip: m.flip,
            start: m.start,
            end: m.end,
          })),
        },
      })
    },
    joint: { comboId: null, chain: false, members: [] },
    timeline: {
      playing: true,
      loop: true,
      speed: 1,
      time: 0,
      duration: 0,
      trimStart: 0,
      trimEnd: 1,
      chainStartEnd: false,
      seekRevision: 0,
    },
    viewport: { width: 1280, height: 800, dpr: 1, safe: { x: 320, y: 76, width: 640, height: 634 } },
    exportSettings: {
      aspect: '1:1',
      resolution: 'original',
      fps: 24,
      background: 'transparent',
      solidColor: '#dce8f7',
      alphaCutoff: 128,
      quality: 'balanced',
      showViewfinder: false,
    },
    setLanguage(language) {
      savePreference('language', language)
      set({ language })
    },
    toggleTheme() {
      const theme = get().theme === 'light' ? 'dark' : 'light'
      savePreference('theme', theme)
      set({ theme })
    },
    updateUI: (value) =>
      set((s) => {
        const ui = { ...s.ui, ...value }
        if (typeof window !== 'undefined' && window.innerWidth <= 900) {
          if (value.leftOpen) ui.rightOpen = false
          else if (value.rightOpen) ui.leftOpen = false
        }
        const openingExport =
          ui.rightOpen && ui.right === 'export' && (!s.ui.rightOpen || s.ui.right !== 'export')
        const useExFrame = ui.left === 'jpLibrary' && s.ui.left !== ui.left && s.exportSettings.aspect !== '16:9'
        return {
          ui,
          ...(useExFrame && { exportSettings: { ...s.exportSettings, aspect: '16:9' as const } }),
          ...((openingExport || useExFrame) && { camera: { preset: 'fitCrop', revision: s.camera.revision + 1 } }),
        }
      }),
    setCatalog: (models, wiki) => set({ models, wiki }),
    addCafePartner(actor, placement) {
      const s = get()
      const id = Math.max(4, ...s.slots.map((slot) => slot.id)) + 1
      const partner = createSlot(id, actor)
      Object.assign(partner, placement)
      partner.rig.rootMode = 'prop-locked'
      set({ slots: [...s.slots, partner] })
      return id
    },
    addSlot() {
      const s = get()
      const id = [1, 2, 3, 4].find((n) => !s.slots.some((slot) => slot.id === n))
      if (!id) return
      const slot = createSlot(id, s.slots.find((x) => x.id === s.activeId)?.actor)
      slot.position[0] = Math.max(...s.slots.map((k) => k.position[0])) + 1.25
      set({
        selectedProp: null,
        slots: [...s.slots, slot],
        activeId: id,
        camera: { preset: 'group', revision: s.camera.revision + 1 },
      })
    },
    removeSlot(id) {
      const s = get()
      if (s.slots.length <= 1) return
      const slots = s.slots
        .filter((slot) => slot.id !== id)
        .map((slot) => (slot.socket?.slotId === id ? { ...slot, socket: undefined } : slot))
      const activeId = s.activeId === id ? slots[0].id : s.activeId
      const runtime = { ...s.runtime }
      delete runtime[id]
      const props = s.props.filter((p) => p.slotId !== id)
      set({
        slots,
        activeId,
        runtime,
        props,
        selectedProp: s.props.some((p) => p.id === s.selectedProp && p.slotId === id) ? null : s.selectedProp,
        joint: { ...s.joint, members: s.joint.members.filter((m) => m.slotId !== id) },
        timeline: resetTime(s.timeline, stageDuration(slots, runtime, s.timeline.chainStartEnd, props)),
      })
    },
    focusSlot(id) {
      const s = get()
      if (s.slots.some((slot) => slot.id === id)) set({ activeId: id, selectedProp: null })
    },
    assign(role, model) {
      set((s) => ({ recentPicks: [model, ...s.recentPicks.filter((id) => id !== model)].slice(0, 5) }))
      const slot = get().slots.find((s) => s.id === get().activeId)!
      if (role === 'actor') return get().castActor(slot.id, model)
      if (slot.recast) get().leaveRecast(slot.id)
      if (slot.recast || slot[role] !== model)
        updateActive({
          motion: model,
          jpEx: undefined,
          exBattle: undefined,
          externalClips: [],
          endClip: undefined,
          embedded: {},
          socket: undefined,
          rig: {
            ...slot.rig,
            overrides: {},
            selectedBone: '',
            secondaryClip: slot.rig.secondaryClip,
          },
        })
    },
    swap() {
      const s = get().slots.find((slot) => slot.id === get().activeId)!
      if (s.actor !== s.motion && !s.motion.startsWith('jp:') && !s.motion.startsWith('local:motion:')) {
        get().leaveRecast(s.id)
        updateActive({
          endClip: undefined,
          embedded: {},
          actor: s.motion,
          motion: s.actor,
          jpEx: undefined,
          exBattle: undefined,
          socket: undefined,
          externalClips: [],
          rig: { ...s.rig, overrides: {}, selectedBone: '', secondaryClip: '' },
        })
      }
    },
    registerFile(file, motionOnly) {
      const id = (motionOnly ? 'local:motion:' : 'local:') + crypto.randomUUID()
      set((s) => ({ localFiles: { ...s.localFiles, [id]: file } }))
      return id
    },
    openLocal(file) {
      get().leaveRecast(get().activeId)
      const id = get().registerFile(file)
      updateActive({
        endClip: undefined,
        embedded: {},
        actor: id,
        motion: id,
        jpEx: undefined,
        exBattle: undefined,
        socket: undefined,
        clip: 'Cafe_Reaction',
        rig: defaultRig(),
        externalClips: [],
      })
    },
    applyExternalClips(id, clips) {
      if (!clips.length) return
      get().leaveRecast(id, true)
      set((s) => ({
        slots: s.slots.map((slot) => {
          if (slot.id !== id) return slot
          const byName = new Map(slot.externalClips.map((c) => [c.name, c]))
          for (const clip of clips) byName.set(clip.name, clip)
          return patchSlot(slot, { externalClips: [...byName.values()], clip: clips[0].name, endClip: undefined, jpEx: undefined, exBattle: undefined })
        }),
      }))
    },
    setClip(name) {
      const current = get().slots.find(s => s.id === get().activeId)
      if (current?.recast && current.clip !== name) get().leaveRecast(current.id, true)
      const { slots, activeId, joint } = get()
      const slot = slots.find((s) => s.id === activeId)!
      const member = joint.members.find(
        (m) => m.slotId === activeId && m.start === name && m.modelId === slot.motion,
      )
      const bodyAction =
        jpStudent(slot.jpEx)?.battles.some((c) => c.name === name) ||
        (/^(?:\d+_)?Exs\d*(?:_|$)/i.test(name) && !/cut_?in/i.test(name))
      if (bodyAction) {
        set((s) => ({
          stage: { ...s.stage, background: 'transparent' },
          exportSettings: { ...s.exportSettings, background: 'transparent' },
        }))
      }
      updateActive({ clip: name, endClip: member?.end, exBattle: name === slot.clip ? slot.exBattle : undefined })
    },
    updateRuntime(id, data) {
      set((s) => {
        if (!s.slots.some((slot) => slot.id === id)) return s
        const runtime = { ...s.runtime, [id]: { ...(s.runtime[id] ?? initialRuntime()), ...data } }
        let slots = s.slots
        const clips = data.clips
        if (clips && data.status === 'ready') {
          slots = slots.map((slot) => {
            if (slot.id !== id || clips.some((c) => c.name === slot.clip)) return slot
            if (slot.recast) {
              // Never report success for an unrelated automatic preview.
              runtime[id]!.status = 'error'
              return slot
            }
            if (slot.cafeClip === slot.clip) return slot
            // The raw JP tracks need their EX camera, effects and visibility timeline.
            const donor = slot.jpEx ? undefined : jpMotionStudent(slot.motion)
            const preview = donor
              ? clips.filter(c => !donor.cutins.some(phase => phase.name === c.name) &&
                  !donor.battles.some(phase => phase.name === c.name))
              : clips
            return {
              ...slot,
              clip: preview.find((c) => c.name === 'Cafe_Reaction')?.name ?? preview[0]?.name ?? '',
            }
          })
        }
        return {
          slots,
          runtime,
          timeline:
            data.clips && data.status !== 'loading'
              ? resizeTime(
                  s.timeline,
                  stageDuration(slots, runtime, s.timeline.chainStartEnd, s.props),
                  s.exportSettings.fps,
                )
              : s.timeline,
        }
      })
    },
    setStage: (settings) => set((s) => ({ stage: { ...s.stage, ...settings } })),
    setCamera: (preset) => set((s) => ({
      camera: { preset, revision: s.camera.revision + 1 },
      // Crop fitting only updates the studio view, including the battle
      // phase of a linked EX. It must never detach the authored camera.
      slots: preset === 'fitCrop' ? s.slots : s.slots.map((slot) => {
        if (slot.recast?.camera || slot.recast?.orbitFrom)
          return { ...slot, recast: { ...slot.recast, camera: undefined, orbitFrom: undefined } }
        return slot.id === s.activeId && slot.exCamera ? { ...slot, exCamera: undefined } : slot
      }),
    })),
    setTimeline: (update) =>
      set((s) => {
        const next = { ...s.timeline, ...update }
        if (next.chainStartEnd !== s.timeline.chainStartEnd)
          return {
            joint: { ...s.joint, chain: next.chainStartEnd },
            timeline: resetTime(next, stageDuration(s.slots, s.runtime, next.chainStartEnd, s.props)),
          }
        const trimming = update.trimStart !== undefined || update.trimEnd !== undefined
        if (trimming) clampTrim(next, s.exportSettings.fps, update.trimStart !== undefined)
        next.time = Math.max(
          next.trimStart * next.duration,
          Math.min(next.trimEnd * next.duration, next.time),
        )
        if (trimming || (!s.timeline.playing && next.playing && s.timeline.time !== next.time))
          next.seekRevision++
        return { timeline: next }
      }),
    seek: (time) =>
      set((s) => ({
        timeline: {
          ...s.timeline,
          playing: false,
          seekRevision: s.timeline.seekRevision + 1,
          time: Math.max(
            s.timeline.trimStart * s.timeline.duration,
            Math.min(s.timeline.trimEnd * s.timeline.duration, time),
          ),
        },
      })),
    setSlotRig: (id, rig) =>
      set((s) => ({
        slots: s.slots.map((slot) => (slot.id === id ? { ...slot, rig: { ...slot.rig, ...rig } } : slot)),
      })),
    placeSlot: (id, position, yaw) =>
      get().transformSlot(id, { position, rotation: [0, (yaw * 180) / Math.PI, 0] }),
    setJoint: (update) => set((s) => ({ joint: { ...s.joint, ...update } })),
    upsertProp: (prop) =>
      set((s) => {
        const props = s.props.some((p) => p.id === prop.id)
          ? s.props.map((p) => (p.id === prop.id ? prop : p))
          : [...s.props, prop]
        return {
          props,
          timeline: resizeTime(
            s.timeline,
            stageDuration(s.slots, s.runtime, s.timeline.chainStartEnd, props),
            s.exportSettings.fps,
          ),
        }
      }),
    removeProp: (id) =>
      set((s) => {
        const props = s.props.filter((p) => p.id !== id)
        return {
          props,
          selectedProp: s.selectedProp === id ? null : s.selectedProp,
          timeline: resizeTime(
            s.timeline,
            stageDuration(s.slots, s.runtime, s.timeline.chainStartEnd, props),
            s.exportSettings.fps,
          ),
        }
      }),
    setExport: (update) =>
      set((s) => {
        const exportSettings = { ...s.exportSettings, ...update }
        const refit =
          exportSettings.aspect !== s.exportSettings.aspect ||
          (exportSettings.showViewfinder && !s.exportSettings.showViewfinder)
        return {
          exportSettings,
          ...(refit && { camera: { preset: 'fitCrop', revision: s.camera.revision + 1 } }),
        }
      }),
  }
})
export function useText() {
  const lang = useStudioStore((s) => s.language)
  return (key: MessageKey) => translate(lang, key)
}
export function useActiveSlot() {
  return useStudioStore((s) => s.slots.find((slot) => slot.id === s.activeId)!)
}
