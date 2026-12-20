import { bindPickupDrag } from './PickupDrag'
import { RecastBackground } from './RecastBackground'
import { storyHeading } from './StoryHeading'
import { frameShoulder, frameStoryRole, placeStoryRole } from './StoryPreview'
import { CameraFitBounds } from './CameraFitBounds'
import { compareTransparent } from './rendering/frame'
import { CastProjection, cinematicClips, cinematicSurface, ExCinematicCopies } from './ExCinematicCast'
import {
  AmbientLight,
  Box3,
  CircleGeometry,
  Color,
  DirectionalLight,
  Group,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Quaternion,
  type Object3D,
  PlaneGeometry,
  RingGeometry,
  Scene,
  ShaderMaterial,
  ShadowMaterial,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import {
  PropManager,
  SlotProps,
  applyTransform,
  attachmentNames,
  propGroupNames, propHeadwear,
  readTransform,
  styleModel,
} from './PropManager'
import { ModelOrbitControls } from './ModelOrbitControls'
import {
  useStudioStore as store,
  initialRuntime,
  donorsReady,
  pendingChosenDonor,
  formationStartWindow,
  type CameraPreset,
  type Slot,
  type StageSettings,
} from '../store/useStudioStore'
import { snapshotModels } from '../services/wikiCatalog'
import { ModelLoader, StudioModel } from './ModelLoader'
import { cafeClips } from './CafeClips'
import { NativeSoundPlayer, nativeSounds, type SoundTrack } from './NativeSoundPlayer'
import {nativeStageSound,type SoundSlot} from './NativeStageSound'
import {exAudioPlan,ExAudioPlayer} from './ExAudio'
import { mixStage, outputLevel, useMixer } from '../store/audioSettings'
import { bgmSourceTimeAt } from './StoryBgm'
import { mediaURL } from '../story/model'
import { applyNativeMouth, nativeEvents, nativeMouthAt, nativeOrdinal, releaseNativeMouth } from './NativeMotionEvents'
import { applyNativeRenderProperties, nativeRenderProperties } from './NativeRenderProperties'
import { applyNativeMaterialSwap } from './NativeMaterialSwap'
import { applyNativeRigidFx } from './NativeRigidFx'
import { applyNativeParticleFx } from './NativeParticleFx'
import { activePart, activeWindow, applyMouthCue, mouthCue, notifyRecastDraw, roleActive, storyTime, type RecastCamera, type RecastPart, type StoryAudio } from './RecastTrack'
import { stepPlaybackClock } from './TimelineClock'
import { captureStoryTimeline, detachStoryTimeline, storyTimelineGraph, syncStoryTimeline } from '../services/storyTimeline'
import {
  registerStoryProbe,
  type StoryCameraProbe,
  type StoryNodeProbe,
  type StoryProbeSnapshot,
} from '../services/storyDiagnostics'
import { cafeWindowFor } from './CafeMotionWindow'
import { RetargetEngine } from './RetargetEngine'
import { beforeClipEnd, clipSequence, describeClip } from './AnimationUtils'
import { SkeletonOverlay } from './SkeletonOverlay'
import { ClothPreviewBudget } from './ClothPreviewBudget'
import { CPUContactSolver, GarmentContact } from './GarmentContact'
import { buildFineClothMesh } from './ClothMeshBuilder'
import { getWebGPU, onWebGPULost, resetWebGPUCache, type GpuDeviceLike } from './WebGPUContext'
import { WebGPUClothSolver } from './WebGPUClothSolver'
import { exEntranceForShot } from './ExEntranceAssets'
import { lastProcessedCutFrame, transitionDuration, transitionScreenSeconds } from './ExTransitionScreen'
import { linkedExBattle } from './ExSequence'
import { ExEffects, azusaPhoto, exActorHalo, loadExLayers, prepareExEffectFrame, requestExEffectPreview } from './ExEffects'
import { exMouthTile, sampleExMouth } from './ExMouth'
import { applyExJoints } from './ExPerformance'
import { scaleAroundRoot, scaleAt, storyScale } from './RecastScale'
import { HeadSwap, headLayers } from './HeadSwap'
import { everydayCast } from './EmbeddedPropDefaults'
import { ExLighting } from './ExLighting'
import { jpActorURL, jpCastActorURL, qualifiedJpActorURL } from '../services/jpActors'
import { jpMotionStudent, jpStudent } from './jpRoster'
import { ExHaloMotion } from './ExHaloMotion'
import { ExPostProcessing } from './ExPostProcessing'
import { allowsAnime } from './anime/settings'
import { AnimePreview } from './anime/AnimePreview.js'
import { ExCamera, exShot, isExShotLoaded } from './ExCamera'
import { cropRect, type Rect } from './exportSpec'
import { captureWindow, withCaptureView, type CaptureWindow } from './exportWindow'
import { createViewportRenderer } from '../services/viewportBoot'
import { currentHeadLoad, currentSlotLoad, slotLoadIssue, type SlotLoadStep } from './SlotLoadIdentity'
import { advanceFixedSeek, fixedCaptureStepRange, type FixedCaptureClock, type FixedSeekCursor } from './FixedSeekReplay'

interface StageSlot {
  cinematicHaloEffects?: ExEffects[]
  cinematic?: ExCinematicCopies
  projection?: CastProjection
  headProjection?: CastProjection
  actorSource: string | File
  pendingCast?: { source: File | string; controller: AbortController }
  head?: { source: File | string; controller: AbortController; swap?: HeadSwap; failed?: boolean }
  faceDonor?: {
    source: File | string
    controller: AbortController
    model?: StudioModel
    failed?: boolean
  }
  mouthDonor?: StageSlot['faceDonor']
  motionSource: string | File
  controller: AbortController
  group: Group
  socketFrame?: Group
  actor?: StudioModel
  driver?: StudioModel
  externalClips: Slot['externalClips']
  engine?: RetargetEngine
  gpuCloth?: WebGPUClothSolver | null
  cpuCloth?: CPUContactSolver | null
  clothDt?: number
  overlay?: SkeletonOverlay
  props?: SlotProps
  lastSlot?: Slot
  lastWindow?: number
  lastEnd?: string
  lastRig?: Slot['rig']
  lastWeapon?: Slot['weapon']
  lastDisplay?: StudioModel | null
  lastEmbedded?: Slot['embedded']
  exHalos?: { engine: RetargetEngine; motion: ExHaloMotion }
  lastTime?: number
  lastPart?: RecastPart
  lastSeek?: number
  lastClip?: string
  lastChain?: boolean
  placementChanged?: boolean
}
// SkillTimelinePlayer skips DynamicCharacter during the cut-in. The driver still samples
// all authored hair and clothing bones. Replacement actors keep their static contact correction.
const cutinRigs = new WeakMap<Slot['rig'], Slot['rig']>()
function playbackRig(slot: Slot) {
  const original = slot.rig
  if (!original.spring.enabled || !slot.jpEx || slot.endClip) return original
  if (!slot.recast?.exCopyOf && !slot.recast?.exSeat && (!slot.exCamera ||
    !jpStudent(slot.jpEx)?.cutins.some(c => c.name === slot.clip && c.shot?.id === slot.exCamera))) return original
  let sampled = cutinRigs.get(original)
  if (!sampled) {
    sampled = { ...original, spring: { ...original.spring, enabled: false } }
    cutinRigs.set(original, sampled)
  }
  return sampled
}

function previewBackground(s: ReturnType<typeof store.getState>) {
  return s.ui.rightOpen && s.ui.right === 'export' && s.exportSettings.background !== 'stage'
    ? s.exportSettings.background : s.stage.background
}

function loopsOnStage(slot: Slot, state: ReturnType<typeof store.getState>) {
  return state.timeline.loop && !state.joint.members.some(
    member => member.slotId === slot.id && member.modelId === slot.motion && member.start === slot.clip,
  )
}

const directions: Record<Exclude<CameraPreset, 'fitCrop'>, [number, number, number]> = {
  front: [0, 0.09, 1],
  threeQuarter: [0.65, 0.18, 1],
  cafeTable: [-1, 0.42, 0.75],
  cafeDrums: [1, 0.6, 0.3],

  side: [1, 0.08, 0],
  back: [0, 0.09, -1],
  face: [0, 0.04, 1],
  group: [0, 0.18, 1],
  reset: [0, 0.09, 1],
}

const springHz = 120
const warmupTicks = 30

export class SceneManager {
  private anime?: AnimePreview
  private readonly pickupDrag: ReturnType<typeof bindPickupDrag>
  readonly renderer = createViewportRenderer(() => new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }))
  readonly scene = new Scene()
  private exEffects?: ExEffects
  private haloEffects?: ExEffects
  private lastNativeFrame = false
  private poseTime = 0
  private photoTarget?: WebGLRenderTarget
  private photoState?: readonly unknown[]
  private cutSnapshot?: WebGLRenderTarget
  private cutSnapshotState?: readonly unknown[]
  private readonly exLighting = new ExLighting()
  private readonly previousCutin = new ExCamera()
  private readonly exPost = new ExPostProcessing()
  private readonly studioLights = new Group()
  private readonly cutin = new ExCamera()
  private storySet?: RecastBackground
  private readonly nativeSound=new NativeSoundPlayer()
  private readonly exAudio=new ExAudioPlayer()
  private soundPlan?:{slots:Slot[],engines:(RetargetEngine|undefined)[],duration:number,loop:boolean,chain:boolean,formation:number,joint:unknown,track?:SoundTrack,mixer:ReturnType<typeof useMixer.getState>}
  private storyAudio?: HTMLAudioElement
  private audioBlocked = false
  private lastStoryLens?: RecastCamera
  private orbitLens?: RecastCamera
  private orbitNearRatio = 0
  readonly camera = new PerspectiveCamera(30, 1, 0.01, 100)
  readonly gizmo: TransformControls
  readonly controls: ModelOrbitControls
  private readonly loader = new ModelLoader(this.renderer.capabilities.getMaxAnisotropy())
  private readonly props = new PropManager(this.scene, this.loader, () => {
    this.needsFrame = true
  })
  private readonly slots = new Map<number, StageSlot>()
  private readonly lights = {
    key: new DirectionalLight(0xfff4ed),
    fill: new DirectionalLight(0xe1f2ff),
    rim: new DirectionalLight(0xffffff),
    hemisphere: new HemisphereLight(0xfffbff, 0xbad0e8),
    ambient: new AmbientLight(0xffffff),
  }
  private readonly studioFloor = new Group()
  private readonly floor = new Mesh(new PlaneGeometry(100, 100), new ShadowMaterial({ opacity: 0.16 }))
  private readonly disc = new Mesh(
    new CircleGeometry(1.15, 112),
    new MeshBasicMaterial({ transparent: true, opacity: 0.18, color: 0xffffff, depthWrite: false }),
  )
  private readonly rim = new Mesh(
    new RingGeometry(1.143, 1.15, 112),
    new MeshBasicMaterial({ transparent: true, opacity: 0.32, color: 0x94b5cd, depthWrite: false }),
  )
  private readonly grid = new Mesh(
    new PlaneGeometry(80, 80),
    new ShaderMaterial({
      uniforms: { ink: { value: new Color(0x95abc2) } },
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 coord; void main(){ coord = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying vec2 coord; uniform vec3 ink;
    void main(){vec2 p = coord * 3.; vec2 d = abs(fract(p-.5)-.5)/max(fwidth(p),vec2(.0001));
      float line = 1.-min(min(d.x,d.y),1.); float fade = 1.-smoothstep(1.,8.,length(coord));
      gl_FragColor = vec4(ink,line*.35*fade);
      #include <colorspace_fragment>
    }`,
    }),
  )
  private readonly observer: ResizeObserver
  private restoreCapture?: () => void
  private captureWindow?: CaptureWindow
  get capturePixels() { return this.captureWindow?.pixels }
  private captureBackground?: StageSettings['background']
  private readonly exClear = new Color()
  private capturing = false
  private gpuReady: Promise<void>
  private gpuLost = false
  private device?: GpuDeviceLike
  private stopWatchingGPU?: () => void
  private readonly previewBudget = new ClothPreviewBudget()
  private seekReplay?: FixedSeekCursor & { slot:Slot; revision:number; start:number; time:number }
  private captureClock?: FixedCaptureClock
  private captureDisplayRestore?: () => void
  private captureRevision = 0
  private disposed = false
  private frameId = 0
  private previous = 0
  private idleState?: ReturnType<typeof store.getState>
  private lastStage?: StageSettings
  private lastBackdrop = ''
  private lastTheme = ''
  private revision = -1
  private needsFrame = true
  private layoutKey = ''
  private probeCamera?: StoryCameraProbe
  private stopStoryProbe?: () => void

  private original?: {
    key: unknown[]
    bound?: Awaited<ReturnType<typeof import('../../tools/rendering/studio').bindStudio>>
    pending?: Promise<void>
  }

  constructor(private readonly host: HTMLElement, private readonly localPlayer = false) {
    const renderer = this.renderer
    renderer.outputColorSpace = SRGBColorSpace
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    renderer.setClearColor(0, 0)
    host.appendChild(renderer.domElement)
    this.pickupDrag = bindPickupDrag(renderer.domElement, this.camera,
      id => this.capturing ? undefined : this.slots.get(id)?.actor?.root)
    this.controls = new ModelOrbitControls(this.camera, renderer.domElement)
    this.controls.addEventListener('change', () => {this.idleState = undefined})
    this.gizmo = new TransformControls(this.camera, renderer.domElement)
    this.gizmo.setSize(0.72)
    this.scene.add(this.gizmo.getHelper())
    this.gizmo.addEventListener('dragging-changed', (event) => {
      this.controls.enabled = !event.value
    })
    this.gizmo.addEventListener('objectChange', () => {
      const object = this.gizmo.object
      if (!object) return
      const state = store.getState(),
        transform = readTransform(object)
      // Keep scale invertible for skinning, including when crossing the origin.
      transform.scale = transform.scale.map((v) =>
        Math.abs(v) < 0.0001 ? (v < 0 ? -0.0001 : 0.0001) : v,
      ) as Slot['scale']
      if (state.selectedProp) {
        const prop = state.props.find((p) => p.id === state.selectedProp)
        if (prop && object === this.props.handle(prop.id)) state.upsertProp({ ...prop, ...transform })
      } else if (this.slots.get(state.activeId)?.group === object)
        state.transformSlot(state.activeId, transform)
    })
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.09
    this.controls.minDistance = 0.15
    this.controls.maxDistance = 40
    const { key, fill, rim, hemisphere, ambient } = this.lights
    key.position.set(2.4, 4.2, 4.0)
    fill.position.set(-3.2, 2.0, 2.5)
    rim.position.set(-1.6, 3.2, -3.6)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.1, far: 20 })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.radius = 2.5
    key.shadow.normalBias = 0.006
    this.studioLights.add(key, fill, rim, hemisphere, ambient)
    this.scene.add(this.studioLights, this.exLighting.group)
    this.floor.receiveShadow = true
    for (const surface of [this.floor, this.grid, this.disc, this.rim]) {
      surface.rotation.x = -Math.PI / 2
      this.studioFloor.add(surface)
    }
    this.scene.add(this.studioFloor)
    this.grid.position.y = -0.007
    this.disc.position.y = -0.004
    this.rim.position.y = -0.002
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.resize()
    this.gpuReady = this.connectGPU()
    this.host.ownerDocument.addEventListener('visibilitychange', this.onVisibilityChange)
    this.stopStoryProbe = registerStoryProbe(() => this.readStoryProbe())
    this.frameId = requestAnimationFrame(this.frame)
  }

  private async connectGPU() {
    const state = await getWebGPU()
    if (this.disposed) return
    const device = state.device
    this.device = device
    store.getState().setGpu({ status: state.status, label: state.label })
    this.needsFrame = true
    this.stopWatchingGPU?.()
    this.stopWatchingGPU = onWebGPULost(state, () => {
      this.fallbackGPU(device)
      this.gpuLost = true
      resetWebGPUCache()
    })
  }

  private onVisibilityChange = () => {
    this.previous = 0
    this.idleState = undefined
    if (this.host.ownerDocument.hidden) {
      this.storyAudio?.pause()
      this.nativeSound.reset()
      this.exAudio.reset()
    }
    if (this.gpuLost && this.host.ownerDocument.visibilityState === 'visible') {
      this.gpuLost = false
      this.gpuReady = this.connectGPU()
    }
  }

  private fallbackGPU(device = this.device) {
    if (!device || device !== this.device || this.disposed) return
    this.device = undefined
    for (const entry of this.slots.values()) {
      entry.lastTime = undefined
      entry.gpuCloth?.dispose()
      entry.gpuCloth = undefined
    }
    store.getState().setGpu({ status: 'fallback', label: '' })
    this.needsFrame = true
  }

  private resize() {
    if (this.capturing) return
    const w = this.host.clientWidth || 1,
      h = this.host.clientHeight || 1
    this.renderer.setTransparentSort(compareTransparent)
    this.renderer.setDrawingBufferSize(w, h, Math.min(window.devicePixelRatio || 1, 2))
    const dpr = this.canvas.width / (this.host.getBoundingClientRect().width || w)
    const { viewport } = store.getState()
    if (viewport.dpr !== dpr) store.setState({ viewport: { ...viewport, dpr } })
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }
  private applyStage(settings: StageSettings, theme: string) {
    for (const name of Object.keys(this.lights) as (keyof typeof this.lights)[])
      this.lights[name].intensity = settings.lighting[name]
    this.disc.material.color.set(theme === 'light' ? 0xeef7ff : 0x31495f)
    this.grid.material.uniforms.ink.value.set(theme === 'light' ? 0x91a9c2 : 0x566d89)
    for (const entry of this.slots.values()) {
      if (entry.actor) styleModel(entry.actor, settings)
      if (entry.driver) styleModel(entry.driver, settings)
      if (entry.head?.swap) styleModel(entry.head.swap.donor, settings)
    }
  }
  private applyBackdrop(
    settings: StageSettings,
    background: StageSettings['background'],
    solid: string,
    sticker: boolean,
  ) {
    this.scene.background =
      background === 'solid' ? new Color(solid) : background === 'chroma' ? new Color(0x00ff00) : null
    this.floor.visible = settings.shadow && !sticker
    this.grid.visible = settings.floorGrid && !sticker
    this.disc.visible = this.rim.visible = background === 'studio' && settings.floorGrid
  }
  private async loadSlot(slot: Slot, entry: StageSlot) {
    const signal = entry.controller.signal
    const current = () => !signal.aborted && currentSlotLoad(slot, store.getState().slots.find(s=>s.id===slot.id))
    const discard = () => { if (this.slots.get(slot.id)===entry) this.drop(slot.id) }
    const progress = (received: number, total: number | null) => {
      if (current()) store.getState().updateRuntime(slot.id, { received, total })
    }
    let step: SlotLoadStep = 'actor'
    try {
      const actor = await this.loader.load(entry.actorSource, progress, signal)
      if (!current()) {
        actor.dispose(); discard()
        return
      }
      entry.actor = actor
      entry.group.add(actor.root)
      styleModel(actor, store.getState().stage)
      this.needsFrame = true
      if (entry.motionSource !== entry.actorSource || (!slot.jpEx && !slot.recast && entry.externalClips.length)) {
        step = 'motion'
        const driver = await this.loader.load(entry.motionSource, progress, signal)
        if (!current()) {
          driver.dispose(); discard()
          return
        }
        entry.driver = driver
        entry.group.add(driver.root)
        styleModel(driver, store.getState().stage)
      }
      step = 'binding'
      this.bindSlot(slot.id, entry, actor)
    } catch (e) {
      if (current()) store.getState().updateRuntime(slot.id, { status: 'error', loadIssue:slotLoadIssue(step,e), clips: [] })
      else discard()
    }
  }
  private bindSlot(id: number, entry: StageSlot, actor: StudioModel) {
    entry.cinematicHaloEffects?.forEach(effect => {
      effect.group.removeFromParent()
      effect.dispose()
    })
    entry.cinematicHaloEffects = undefined
    entry.projection?.dispose()
    entry.headProjection?.dispose()
    entry.cinematic?.dispose()
    entry.cinematic = undefined
    const driver = entry.driver ?? actor
    const cafeWindow = cafeWindowFor(entry.motionSource, driver.animations)
    const slot = store.getState().slots.find(slot => slot.id === id)
    const expected = slot?.recast?.nativeClip
    const take = expected && driver.animations[expected.index]
    if (expected && (!take || take.name !== expected.name || Math.abs(expected.duration - take.duration) > .002))
      throw Error('model_clip_changed')
    const engine = new RetargetEngine(actor, entry.driver, [
      ...cafeClips(driver), ...(cafeWindow ? [cafeWindow] : []), ...entry.externalClips, ...(take ? [take] : []),
    ])
    entry.engine = engine
    entry.lastClip = undefined
    entry.lastRig = undefined
    entry.lastSeek = undefined
    entry.props = new SlotProps(actor, engine.driverModel)
    this.needsFrame = true
    store.getState().updateRuntime(id, {
      status: 'ready',
      headAvailable: !!headLayers(actor),
      headStatus: slot?.headActor ? 'loading' : undefined,
      clips: engine.animations.map(describeClip),
      actorClips: actor.clips,
      faceTextures: undefined,
      targetNames: engine.targetNames,
      manualOnlyTargets: engine.manualOnlyTargets,
      sourceNames: engine.sourceNames,
      propGroups: propGroupNames(engine.driverModel),
      propHeadwear: propHeadwear(engine.driverModel),
      crossProps: engine.actorModel !== engine.driverModel,
      attachmentNames: attachmentNames(actor),
    })
  }

  private async replaceActor(id: number, entry: StageSlot, source: string | File) {
    entry.pendingCast?.controller.abort()
    const controller = new AbortController()
    entry.pendingCast = { source, controller }
    const requested=store.getState().slots.find(s=>s.id===id)
    const current=()=>!controller.signal.aborted && !!requested && currentSlotLoad(requested,store.getState().slots.find(s=>s.id===id))
    const progress = (received: number, total: number | null) => {
      if (current()) store.getState().updateRuntime(id, { received, total })
    }
    let step: SlotLoadStep='actor'
    store.getState().updateRuntime(id, { status: 'loading', received: 0, total: null })
    try {
      // Keep B, its running clip, passenger sockets and all prop meshes on stage
      // while the replacement is streaming. Only exchange the visible rig on success.
      const motion = entry.engine!.driverModel
      const slot = store.getState().slots.find(s => s.id === id)
      const native = source === entry.motionSource &&
        (!entry.externalClips.length || !!slot?.jpEx || !!slot?.recast)
      const actor = native ? motion : await this.loader.load(source, progress, controller.signal)
      if (!current()) {
        // A native actor may be the still-live driver, not an owned load result.
        if (!native) actor.dispose()
        if (entry.pendingCast?.controller===controller) entry.pendingCast=undefined
        return
      }
      step = 'binding'
      entry.props?.restore()
      entry.overlay?.dispose()
      entry.overlay = undefined
      entry.gpuCloth?.dispose()
      entry.gpuCloth = undefined
      entry.cpuCloth?.clear()
      entry.cpuCloth = undefined
      this.dropHead(entry)
      entry.engine!.dispose()
      if (entry.actor !== motion) entry.actor?.dispose()
      entry.actorSource = source
      entry.actor = actor
      entry.driver = native ? undefined : motion
      if (actor.root.parent !== entry.group) entry.group.add(actor.root)
      styleModel(actor, store.getState().stage)
      this.bindSlot(id, entry, actor)
      entry.pendingCast = undefined
    } catch (e) {
      if (current()) store.getState().updateRuntime(id, { status: 'error', loadIssue:slotLoadIssue(step,e) })
      else if (entry.pendingCast?.controller===controller) entry.pendingCast=undefined
    }
  }

  private drop(id: number) {
    const entry = this.slots.get(id)
    if (!entry) return
    entry.controller.abort()
    this.dropHead(entry)
    entry.pendingCast?.controller.abort()
    for (const donor of [entry.faceDonor, entry.mouthDonor]) {
      donor?.controller.abort()
      donor?.model?.dispose()
    }
    entry.overlay?.dispose()
    entry.props?.restore()
    entry.gpuCloth?.dispose()
    entry.cpuCloth?.clear()
    entry.cinematicHaloEffects?.forEach(effect => {
      effect.group.removeFromParent()
      effect.dispose()
    })
    entry.projection?.dispose()
    entry.headProjection?.dispose()
    entry.cinematic?.dispose()
    entry.engine?.dispose()
    entry.actor?.dispose()
    entry.driver?.dispose()
    entry.group.removeFromParent()
    entry.socketFrame?.removeFromParent()
    this.slots.delete(id)
  }
  retry(id: number) {
    this.drop(id)
  }

  private dropHead(entry: StageSlot) {
    if (!entry.head) return
    entry.headProjection?.dispose()
    entry.head.controller.abort()
    entry.head.swap?.dispose()
    entry.head = undefined
    entry.lastTime = undefined
    this.needsFrame = true
  }

  private syncHead(slot: Slot, entry: StageSlot) {
    const actor = entry.actor
    if (!actor || !entry.engine || entry.pendingCast) return
    const desired = slot.headActor && slot.headActor !== slot.actor ? slot.headActor : undefined
    const source = desired && this.resolve(desired)
    const state = store.getState()
    const status = state.runtime[slot.id]?.headStatus
    if (!source) {
      this.dropHead(entry)
      const headStatus = desired ? 'error' : slot.headActor ? 'ready' : undefined
      if (status !== headStatus) state.updateRuntime(slot.id, { headStatus })
      return
    }
    if (entry.head?.source === source) {
      const headStatus = entry.head.swap ? 'ready' : entry.head.failed ? 'error' : 'loading'
      if (status !== headStatus) state.updateRuntime(slot.id, { headStatus })
      return
    }
    this.dropHead(entry)
    const controller = new AbortController()
    const head: NonNullable<StageSlot['head']> = { source, controller }
    entry.head = head
    const current = () => !controller.signal.aborted && this.slots.get(slot.id)===entry &&
      entry.head===head && entry.actor===actor && currentHeadLoad(slot, store.getState().slots.find(s=>s.id===slot.id)) &&
      this.resolve(desired!)===source
    state.updateRuntime(slot.id, { headStatus: 'loading' })
    void this.loader.load(source, undefined, controller.signal).then(model => {
      if (!current()) return model.dispose()
      try {
        styleModel(model, store.getState().stage)
        head.swap = new HeadSwap(actor, model)
        entry.group.add(model.root)
        entry.lastTime = undefined
        this.needsFrame = true
        store.getState().updateRuntime(slot.id, { headStatus: 'ready' })
      } catch (error) {
        model.dispose()
        throw error
      }
    }).catch(() => {
      if (!current()) return
      head.failed = true
      store.getState().updateRuntime(slot.id, { headStatus: 'error' })
    })
  }

  private syncFaceDonor(slot: Slot, entry: StageSlot) {
    const { eyeSource, mouthSource, faceDonor, mouthDonor } = slot.rig
    const cutin = slot.jpEx && slot.exCamera
    const mouth = cutin && mouthSource === 'donorC'
    const separate = mouth && mouthDonor !== undefined && mouthDonor !== faceDonor
    const useShared = (cutin && eyeSource === 'donorC') || (mouth && !separate)
    this.syncFaceModel(entry, 'faceDonor', useShared ? faceDonor : undefined)
    this.syncFaceModel(entry, 'mouthDonor', separate ? mouthDonor : undefined)
  }

  private syncFaceModel(entry: StageSlot, key: 'faceDonor' | 'mouthDonor', selected?: string) {
    const source = selected
      ? store.getState().localFiles[selected] ?? jpActorURL(selected) ?? this.resolve(selected)
      : undefined
    if (entry[key]?.source === source) return
    entry[key]?.controller.abort()
    entry[key]?.model?.dispose()
    entry[key] = undefined
    if (!source) return
    const controller = new AbortController()
    const donor: NonNullable<StageSlot['faceDonor']> = { source, controller }
    entry[key] = donor
    void this.loader.load(source, undefined, controller.signal).then(async model => {
      try {
        if (!controller.signal.aborted) await model.prepareExMaterials()
        if (controller.signal.aborted) model.dispose()
        else donor.model = model
      } catch (error) {
        model.dispose()
        throw error
      }
    }).catch(() => {
      if (!controller.signal.aborted) donor.failed = true
    }).finally(() => {
      if (!controller.signal.aborted) this.idleState = undefined
    })
  }

  private syncSlots() {
    const state = store.getState()
    for (const id of this.slots.keys())
      if (!state.slots.some((s) => s.id === id)) {
        this.drop(id)
        this.needsFrame = true
      }
    state.slots.forEach((slot) => {
      if (slot.jpStartup === 'loading') return
      const actorLibrarySource = this.resolve(slot.actor)
      const actorSource = (slot.jpEx && typeof actorLibrarySource !== 'object'
        ? jpCastActorURL(slot.actor, slot.jpEx, actorLibrarySource) : undefined) ?? actorLibrarySource
      const motionSource = slot.recast?.file ?? (slot.jpEx && !state.localFiles[slot.motion] ? jpActorURL(slot.motion, slot.jpEx) : undefined) ?? this.resolve(slot.motion)
      let entry = this.slots.get(slot.id)
      if (!actorSource || !motionSource) return
      if (
        !entry ||
        (!entry.engine && entry.actorSource !== actorSource) ||
        entry.motionSource !== motionSource ||
        entry.externalClips !== slot.externalClips
      ) {
        this.drop(slot.id)
        entry = {
          actorSource,
          motionSource,
          externalClips: slot.externalClips,
          controller: new AbortController(),
          group: new Group(),
        }
        this.slots.set(slot.id, entry)
        this.scene.add(entry.group)
        state.updateRuntime(slot.id, initialRuntime())
        void this.loadSlot(slot, entry)
      } else if (entry.actorSource !== actorSource) {
        if (entry.pendingCast?.source !== actorSource) void this.replaceActor(slot.id, entry, actorSource)
      } else if (entry.pendingCast) {
        entry.pendingCast.controller.abort()
        entry.pendingCast = undefined
        state.updateRuntime(slot.id, { status: 'ready' })
      }
      if (slot.recast && entry.engine && !entry.pendingCast && state.runtime[slot.id]?.status === 'loading')
        state.updateRuntime(slot.id, { status: 'ready' })
      this.syncHead(slot, entry)
      this.syncFaceDonor(slot, entry)
      if (slot.socket) {
        const host = this.slots.get(slot.socket.slotId)?.engine?.driverModel
        const socket = host?.root.getObjectByName(slot.socket.bone)
        entry.group.visible = !!socket
        if (socket) {
          const frame = (entry.socketFrame ??= new Group())
          if (frame.parent !== socket) socket.add(frame)
          frame.rotation.x = (slot.socket.pitch * Math.PI) / 180
          if (entry.group.parent !== frame) frame.add(entry.group)
        }
      } else {
        entry.group.visible = true
        if (entry.group.parent !== this.scene) this.scene.add(entry.group)
      }
      entry.placementChanged =
        !entry.lastSlot ||
        ['position', 'rotation', 'scale'].some(
          (key) => slot[key as 'position'] !== entry!.lastSlot![key as 'position'],
        )
      if (entry.placementChanged) applyTransform(entry.group, slot)
      entry.lastSlot = slot
    })
  }

  private resolve = (id: string) => {
    const s = store.getState()
    return (
      s.localFiles[id] ?? qualifiedJpActorURL(id) ??
      s.models.find((m) => m.id === id)?.url ??
      snapshotModels.find((m) => m.id === id)?.url
    )
  }

  private syncGizmo() {
    const s = store.getState()
    const target = s.selectedProp ? this.props.handle(s.selectedProp) : this.slots.get(s.activeId)?.group
    const mode = s.ui.gizmo === 'move' ? 'translate' : s.ui.gizmo
    if (this.gizmo.dragging && (this.gizmo.object !== target || this.gizmo.mode !== mode))
      this.gizmo.dragging = false
    if (mode === 'off' || !target) {
      if (this.gizmo.object) this.gizmo.detach()
      return
    }
    if (this.gizmo.mode !== mode) this.gizmo.setMode(mode)
    if (this.gizmo.object !== target) this.gizmo.attach(target)
  }
  private readonly trackedPosition = new Vector3()
  private readonly trackedDelta = new Vector3()
  private trackedPart?: RecastPart

  private inspectionSlot() {
    const { camera, slots } = store.getState()
    const id = camera.recastFocus?.slot
    if (id === undefined || !this.slots.get(id)?.group.visible) return
    return slots.find(s => s.id === id && s.recast)
  }

  private expandPoseBounds(box: Box3, face: boolean, portrait?: Box3, inspect?: number) {
    this.scene.updateMatrixWorld(true)
    for (const [id, entry] of this.slots) {
      if (!entry.group.visible || !entry.actor) continue
      if (inspect !== undefined) {
        if (id !== inspect) continue
        if (portrait) (entry.head?.swap?.donor ?? entry.actor).expandFaceBounds(portrait)
        entry.actor.expandVisibleBounds(box, [...entry.actor.bodyMeshes, ...entry.actor.haloNodes])
        entry.head?.swap?.donor.expandVisibleBounds(box)
        continue
      }
      if (face) {
        if (id === store.getState().activeId) {
          if (portrait) (entry.head?.swap?.donor ?? entry.actor).expandFaceBounds(portrait)
          entry.head?.swap?.donor.expandVisibleBounds(box)
          entry.actor.expandVisibleBounds(box, [...entry.actor.bodyMeshes, ...entry.actor.haloNodes])
          entry.driver?.expandVisibleBounds(box, entry.driver.haloNodes)
          const donor = this.props.haloDonor(id)
          donor?.expandVisibleBounds(box, donor.haloNodes)
        }
      } else {
        entry.actor.expandVisibleBounds(box)
        entry.head?.swap?.donor.expandVisibleBounds(box)
        entry.driver?.expandVisibleBounds(box)
      }
    }
    if (!face && inspect === undefined) this.props.expandBounds(box)
  }

  frameCamera(preset: CameraPreset, inspect?: Slot) {
    const s = store.getState()
    if (preset !== 'fitCrop') this.controls.resetPitch()
    const face = preset === 'face'
    const slot = inspect ?? s.slots.find((item) => item.id === s.activeId)
    const active = slot && this.slots.get(slot.id)
    const storyActor = slot?.actor.startsWith('NPC ')
    const { viewport } = s
    const { width: w, height: h } = viewport
    const rect = face ? viewport.safe : cropRect(viewport, s.exportSettings.aspect)
    const direction =
      preset === 'fitCrop'
        ? this.camera.position.clone().sub(this.controls.target).normalize()
        : new Vector3(...directions[preset]).normalize()
    if (inspect || (slot && storyActor && slot.actor === slot.motion && !active?.driver && preset !== 'fitCrop' && preset !== 'group')) {
      const yaw = active?.actor?.facingYaw() ?? 0
      direction.applyAxisAngle(this.camera.up, yaw)
    }
    if (!direction.lengthSq()) direction.set(...directions.front).normalize()
    const right = new Vector3().crossVectors(this.camera.up, direction).normalize()
    const up = new Vector3().crossVectors(direction, right)
    const tanY = Math.tan((this.camera.getEffectiveFOV() * Math.PI) / 360)
    const slopeX = (tanY * rect.width) / h,
      slopeY = (tanY * rect.height) / h
    const margin = face ? 1 : 1.22
    const portrait = face && (storyActor || inspect) ? new Box3() : undefined
    // Wide weapons and wings can extend behind the actor. Fit the positions
    // actually drawn, rather than projecting empty corners of their world box.
    const box = !face && storyActor
      ? new CameraFitBounds([right, right, up, up].map((axis, i) => direction.clone()
        .addScaledVector(axis, (i % 2 ? -margin : margin) / (i < 2 ? slopeX : slopeY))))
      : new Box3()
    const engine = active?.engine
    const cut = !inspect && slot?.exCamera && engine && linkedExBattle(slot, engine.animations)
      ? engine.animations.find((clip) => clip.name === slot.clip)
      : undefined
    const shot = cut && slot && exShot(slot, cut.duration)
    const nativeCut = shot && shot.id === slot?.exCamera && isExShotLoaded(shot) ? cut : undefined
    const inNativeCut = () => !!nativeCut && engine?.sampled?.clip.name === nativeCut.name
    if (!inNativeCut()) this.expandPoseBounds(box, face, portrait, inspect?.id)
    const { time, trimStart, trimEnd, duration } = s.timeline
    if (!inspect && (!face || inNativeCut()) && duration > 0 && !slot?.recast?.worldSpace) {
      const restore = this.checkpointPose(time)
      try {
        let start = trimStart * duration
        const end = trimEnd * duration
        if (nativeCut) {
          // The authored camera already frames this motion, which can take the actor far off stage.
          this.samplePose(start, 0, false, true)
          const first = engine?.sampled
          if (first?.clip.name === nativeCut.name) start += nativeCut.duration - first.time
        }
        if (!beforeClipEnd(end, start)) {
          for (const fraction of face ? [0] : [0, 0.25, 0.5, 0.75, 1]) {
            this.samplePose(start + fraction * (end - start), 0, false, true)
            // A longer second actor can make the active actor's cut-in repeat.
            if (!inNativeCut()) this.expandPoseBounds(box, face, portrait)
          }
        }
      } finally {
        restore()
      }
    }
    // A selection wholly inside the native cut doesn't use the studio camera.
    if (nativeCut && box.isEmpty()) return
    if (box.isEmpty()) box.set(new Vector3(-0.5, 0, -0.3), new Vector3(0.5, 1.3, 0.3))
    const center = box.getCenter(new Vector3()),
      size = box.getSize(new Vector3())
    this.camera.setViewOffset(w, h, (w - rect.width) / 2 - rect.x, (h - rect.height) / 2 - rect.y, w, h)
    if (portrait && !portrait.isEmpty()) {
      portrait.getCenter(center)
      const head = portrait.getSize(new Vector3())
      // Keep the established close-up scale for compact faces and helmets.
      const diameter = 1.65 * Math.max(head.x, head.y, head.z)
      size.multiply(new Vector3(0.6, 0.49, 0.6)).min(new Vector3(diameter, diameter, diameter))
      box.setFromCenterAndSize(center, size)
    } else if (face) {
      center.y = box.min.y + size.y * 0.72
      box.setFromCenterAndSize(center, size.multiply(new Vector3(0.6, 0.49, 0.6)))
    }
    const measured = box instanceof CameraFitBounds ? box.distanceFrom(center) : -Infinity
    let distance = Math.max(this.controls.minDistance, measured)
    if (!Number.isFinite(measured)) {
      const corner = new Vector3()
      for (const x of [box.min.x, box.max.x])
        for (const y of [box.min.y, box.max.y])
          for (const z of [box.min.z, box.max.z]) {
            corner.set(x, y, z).sub(center)
            const extent = Math.max(Math.abs(corner.dot(right)) / slopeX, Math.abs(corner.dot(up)) / slopeY)
            distance = Math.max(distance, corner.dot(direction) + margin * extent)
          }
    }
    this.controls.maxDistance = Math.max(40, distance)
    this.camera.far = Math.max(100, distance + size.length())
    this.camera.updateProjectionMatrix()
    this.controls.target.copy(center)
    this.camera.position.copy(center).addScaledVector(direction, distance)
    this.controls.update()
  }
  /** Snapshot the same source-confirmed cue plan used by actual playback. No seeking
   * or loading is required to read it; pose warm-up remains silent. */
  exportNativeSounds(){
    const s=store.getState(),t=s.timeline,formation=formationStartWindow(s.slots,s.runtime,t.chainStartEnd)
    const engines=s.slots.map(slot=>this.slots.get(slot.id)?.engine),older=this.soundPlan
    const mixer=useMixer.getState()
    if(older&&older.mixer===mixer&&older.slots===s.slots&&older.duration===t.duration&&older.loop===t.loop&&older.chain===t.chainStartEnd&&
      older.formation===formation&&older.joint===s.joint&&engines.every((e,i)=>e===older.engines[i]))return older.track
    const performers:SoundSlot[]=[]
    const mixedScene=s.slots[0]?.recast?.audio?s.slots[0].recast.scene:undefined
    for(const [i,slot] of s.slots.entries()){
      const engine=engines[i],stage=slot.recast
      // A scene's authored mixed soundtrack owns its slots, including duplicate
      // cinematic performers. Never layer guessed local SFX over that soundtrack.
      if(!engine||slot.jpEx||stage?.audio||stage?.exCopyOf||(mixedScene&&stage?.scene===mixedScene))continue
      const clips=clipSequence(engine.animations,slot.clip,t.chainStartEnd,slot.endClip)
      const parts=clips.map((clip,p)=>{
        const index=nativeOrdinal(slot,engine.driverModel,clip)
        return {index,track:index<0?undefined:nativeSounds(slot.motion,clip,index),
          span:p===0&&clips.length>1&&slot.endClip?Math.max(formation,clip.duration):clip.duration}
      })
      performers.push({source:slot.motion,parts,loop:loopsOnStage(slot,s),windows:stage?.windows??slot.cafeWindows})
    }
    const primary=s.slots.find(slot=>slot.recast?.scene.startsWith('ex/') && slot.recast.role==='main') ??
      s.slots.find(slot=>slot.exCamera && slot.jpEx)
    const ex=primary && exAudioPlan(primary,t.duration)
    const track=mixStage(ex ? ex.track : nativeStageSound(performers,t.duration),mixer)
    this.soundPlan={slots:s.slots,engines,duration:t.duration,loop:t.loop,chain:t.chainStartEnd,formation,joint:s.joint,track,mixer}
    return track
  }

  private syncStoryAudio(track: StoryAudio | undefined, time: number, speed: number, playing: boolean) {
    const mixer=useMixer.getState()
    const music=mixer.custom
    const url = music ? new URL(mediaURL(music.path),location.href).href : track?.url
    if (url !== this.storyAudio?.src) {
      this.storyAudio?.pause()
      this.storyAudio = url ? new Audio(url) : undefined
      if (this.storyAudio) this.storyAudio.preservesPitch = false
      this.audioBlocked = false
    }
    const audio = this.storyAudio
    if (!audio) return
    audio.volume=Math.min(1,outputLevel(mixer)*mixer.bgm*(music?.volume??1))
    const custom=music && bgmSourceTimeAt({start:0},music,time)
    const part = custom ? custom.ended?undefined:{offset:custom.sourceTime,at:time,speed:1}
      : track?.parts.find(p => p.at <= time && time < p.at + p.span)
    if (!playing || !part) {
      audio.pause()
      this.audioBlocked = false
      return
    }
    time = part.offset + (time - part.at) * part.speed
    speed *= part.speed
    if (time >= audio.duration) {
      audio.pause()
      return
    }
    if (this.audioBlocked || !audio.readyState) return
    if (audio.paused || Math.abs(audio.currentTime - time) > .08) audio.currentTime = time
    if (audio.playbackRate !== speed) audio.playbackRate = speed
    if (audio.paused) void audio.play().catch(error => {
      if (audio !== this.storyAudio || error.name === 'AbortError') return
      this.audioBlocked = true
      console.warn('Story audio playback failed', error)
    })
  }

  /** Scene whose control/animation graph is attached to the shared TimelineRuntime. */
  private storySceneId(s = store.getState()) {
    for (const slot of s.slots) {
      const stage = slot.recast?.storyClip?.stage ?? slot.recast?.storySource?.scene ?? slot.recast?.scene
      if (stage && storyTimelineGraph(stage)) return stage
    }
    return undefined
  }

  /** Export/capture sampling follows the absolute director time through the same runtime. */
  private captureTimeline(time: number, continuous: boolean) {
    const s = store.getState()
    const scene = this.storySceneId(s)
    if (scene) captureStoryTimeline(scene, s.timeline, time, continuous)
  }

  /** World transform snapshot for P2.2–P2.4 (camera actually used, key bones, halos). */
  private readStoryProbe(): StoryProbeSnapshot {
    this.scene.updateMatrixWorld(true)
    const s = store.getState()
    const node = (obj: Object3D | undefined | null): StoryNodeProbe | undefined => {
      if (!obj) return undefined
      obj.updateWorldMatrix(true, false)
      const e = obj.matrixWorld.elements
      const p = new Vector3(), q = new Quaternion(), sc = new Vector3()
      obj.matrixWorld.decompose(p, q, sc)
      return {
        name: obj.name,
        parent: obj.parent?.name,
        position: p.toArray(),
        quaternion: q.toArray(),
        scale: sc.toArray(),
        matrix: Array.from(e),
        visible: obj.visible,
      }
    }
    const slots = s.slots.map((slot) => {
      const entry = this.slots.get(slot.id)
      const actor = entry?.actor
      const boneObjects: Object3D[] = []
      for (const name of ['Bip001', 'Bip001 Pelvis', 'Bip001_Pelvis', 'Bip001 Head', 'Bip001_Head']) {
        const value = actor?.root.getObjectByName(name)
        if (value && !boneObjects.includes(value)) boneObjects.push(value)
      }
      const bones = boneObjects.map((value) => node(value)!)
      const halos = (actor?.haloNodes ?? []).slice(0, 8).map((value) => node(value)!)
      return {
        id: slot.id,
        role: slot.recast?.role,
        actor: slot.actor,
        clip: slot.clip,
        status: s.runtime[slot.id]?.status,
        active: slot.recast ? roleActive(slot.recast, s.timeline.time, s.timeline.duration) : slot.id === s.activeId,
        group: node(entry?.group),
        actorRoot: node(actor?.root),
        bones,
        halos,
        poseTime: entry?.engine?.sampled?.time,
      }
    })
    const cuts = s.slots.find((slot) => slot.recast?.camera)?.recast?.camera
    return {
      poseTime: this.poseTime,
      timeline: {
        time: s.timeline.time,
        playing: s.timeline.playing,
        speed: s.timeline.speed,
        loop: s.timeline.loop,
        seekRevision: s.timeline.seekRevision,
      },
      camera: this.probeCamera ? structuredClone(this.probeCamera) : null,
      cameraCutFrames: cuts ? [...cuts.cuts] : [],
      stageFrame: this.storySet?.currentFrame ?? null,
      slots,
    }
  }

  private frame = (now: number) => {
    if (this.host.ownerDocument.hidden) {
      this.frameId = requestAnimationFrame(this.frame)
      return
    }
    if (this.renderer.getPixelRatio() !== Math.min(window.devicePixelRatio || 1, 2)) this.resize()
    const elapsed = this.previous && !this.host.ownerDocument.hidden ? (now - this.previous) / 1000 : 0
    if (elapsed > 0) this.previewBudget?.update(elapsed)
    this.previous = now
    if (this.idleState === store.getState() && !this.controls.update()) {
      notifyRecastDraw()
      this.frameId = requestAnimationFrame(this.frame)
      return
    }
    this.idleState = undefined
    this.syncSlots()
    const s = store.getState()
    if (this.lastStage !== s.stage || this.lastTheme !== s.theme) {
      this.applyStage(s.stage, s.theme)
      this.lastStage = s.stage
      this.lastTheme = s.theme
    }
    const exporting = s.ui.rightOpen && s.ui.right === 'export'
    const bg = previewBackground(s)
    const solid =
      exporting && s.exportSettings.background === 'solid' ? s.exportSettings.solidColor : s.stage.solidColor
    const sticker = bg === 'transparent'
    const backdrop = [bg, solid, sticker, s.stage.shadow, s.stage.floorGrid].join('/')
    if (backdrop !== this.lastBackdrop) {
      this.applyBackdrop(s.stage, bg, solid, sticker)
      this.lastBackdrop = backdrop
    }
    const t = s.timeline
    let time = t.time
    let wrapped = false
    const start = t.trimStart * t.duration,
      end = t.trimEnd * t.duration
    const waitingForCast = !!this.original?.pending || s.slots.some(slot => slot.recast && (
      s.runtime[slot.id]?.status !== 'ready' || s.runtime[slot.id]?.headStatus === 'loading' ||
      pendingChosenDonor(slot, s.runtime[slot.id]) ||
      s.props.some(prop => prop.visible && prop.status === 'loading')
    )) || s.joint.members.some((member) =>
      s.slots.some(
        (slot) =>
          slot.id === member.slotId && slot.motion === member.modelId && !this.slots.get(slot.id)?.engine,
      ),
    )
    const storyScene = this.storySceneId(s)
    const storyRuntime = syncStoryTimeline(storyScene, t)
    if (t.playing && !waitingForCast && end > start) {
      if (storyRuntime) {
        // TimelineRuntime owns the clock and scheduler for scenes with a graph:
        // the same advance() dispatches crossed boundaries for preview and export.
        storyRuntime.play()
        const advance = storyRuntime.advance(elapsed)
        time = advance.to
        wrapped = advance.wrapped
        s.setTimeline({ time, playing: t.loop || !advance.ended })
      } else {
        // One clock for preview, scrub and export (TimelineClock). The state at
        // a director time is sampled from that time only, never from the number
        // of wall frames that happened to lead to it.
        const step = stepPlaybackClock({ time, dt: elapsed, speed: t.speed, start, end, loop: t.loop })
        time = step.time
        wrapped = step.wrapped
        s.setTimeline({ time, playing: t.loop || !step.ended })
      }
    } else if (storyRuntime) {
      storyRuntime.pause()
    }
    this.syncStoryAudio(s.slots[0]?.recast?.audio, time, t.speed,
      t.playing && !waitingForCast && time < end && !this.host.ownerDocument.hidden)
    const solo = s.slots.length === 1 ? s.slots[0] : undefined
    const entry = solo && this.slots.get(solo.id)
    if (solo && entry?.engine && !waitingForCast && !t.playing && solo.recast?.scene.startsWith('model/') &&
        !solo.recast.storyClip && solo.rig.spring.enabled && donorsReady(solo, s.runtime[solo.id]) &&
        (entry.lastSeek !== t.seekRevision || this.seekReplay)) {
      if (this.seekReplay?.revision !== t.seekRevision || this.seekReplay.slot !== solo ||
          this.seekReplay.start !== start || this.seekReplay.time !== time) {
        // Keep the playhead responsive while dragging. Only publish readiness
        // after the requested frame's secondary motion has settled.
        this.samplePose(time, 0, false, false, 'interactive')
        this.seekReplay = { slot: solo, revision: t.seekRevision, tick: -warmupTicks, start, time }
      } else if (!this.replaySeek(this.seekReplay, start, time)) {
        this.frameId = requestAnimationFrame(this.frame)
        return
      }
    } else {
      if (this.seekReplay) {
        this.seekReplay = undefined
        this.resetCapturePose()
      }
      this.samplePose(time, Math.min(elapsed, 0.1), wrapped, false, 'interactive')
    }
    // Do not fire original one-shots from samplePose itself: scrub replay, camera
    // probes and capture all sample that function repeatedly in both directions.
    const soundPlan=this.exportNativeSounds()
    const ex=soundPlan?.[0].startsWith('ex/')
    const playing=t.playing&&!waitingForCast&&!this.host.ownerDocument.hidden && time<end
    this.nativeSound.sample(0,'stage',ex?undefined:soundPlan,time,t.seekRevision,playing,t.speed,wrapped,start,end)
    this.exAudio.sync(ex?soundPlan:undefined,time,t.seekRevision,playing,t.speed,wrapped)
    this.syncGizmo()
    this.syncCamera()
    const moving = this.controls.update()
    if (this.renderStage() && !this.seekReplay && !this.original?.pending) {
      if (!t.playing && !moving && !waitingForCast && !this.needsFrame && !this.gizmo.dragging &&
          s.slots.every(slot => s.runtime[slot.id]?.status === 'ready' && donorsReady(slot,s.runtime[slot.id])))
        this.idleState = s
      notifyRecastDraw()
    }
    this.frameId = requestAnimationFrame(this.frame)
  }
  // A shield, furniture or a neighbouring performer can fill the portrait.
  // Isolate the face for this draw only. Socket parents must stay attached.
  private drawPortrait(id: number, props: readonly { id: string }[]) {
    const hidden: Object3D[] = []
    const target = this.slots.get(id)!
    const parents = new Set<Object3D>()
    target.group.traverseAncestors(obj => parents.add(obj))
    const hide = (obj?: Object3D) => {
      if (obj?.visible && !parents.has(obj)) {
        hidden.push(obj)
        obj.visible = false
      }
    }
    try {
      for (const [other, entry] of this.slots) {
        if (other !== id) hide(entry.group)
        if (other !== id && !parents.has(entry.group)) continue
        for (const model of [entry.actor, entry.engine?.driverModel, this.props.donor(other)]) {
          model?.propMeshes.forEach(hide)
          model?.weaponMeshes.forEach(hide)
          if (other !== id) model?.meshGroups.forEach((_, mesh) => hide(mesh))
        }
      }
      for (const prop of props) hide(this.props.handle(prop.id))
      return this.drawStage()
    } finally {
      for (const obj of hidden) obj.visible = true
    }
  }

  private renderStage() {
    return withCaptureView(this.camera,this.captureWindow,()=>this.renderStageWindow())
  }

  private renderStageWindow() {
    const s = store.getState()
    const slot = s.slots.find(item => item.id === s.activeId)
    const entry = slot && this.slots.get(slot.id)
    const engine = entry?.engine
    const pose = engine?.sampled
    const shot = slot?.exEffects
    const inspect = this.inspectionSlot()
    if (inspect || !slot || !engine || !pose || !shot || slot.exCamera !== shot || !exEntranceForShot(shot) ||
      pose.time >= transitionDuration || pose.clip.name === slot.clip ||
      linkedExBattle(slot, engine.animations)?.name !== pose.clip.name) {
      this.cutSnapshotState = undefined
      if (inspect && s.camera.recastFocus?.face) return this.drawPortrait(inspect.id, s.props)
      return this.drawStage()
    }
    const cut = engine.animations.find(c => c.name === slot.clip)
    if (!cut || exShot(slot, cut.duration)?.id !== shot) {
      return this.drawStage()
    }
    const cycle = loopsOnStage(slot, s) && this.poseTime > engine.duration
      ? Math.floor(this.poseTime / engine.duration) : 0
    const cycleStart = cycle * engine.duration
    const returnTime = Math.max(0, this.poseTime - cycleStart - cut.duration)
    if (returnTime >= transitionDuration) {
      this.cutSnapshotState = undefined
      return this.drawStage()
    }
    if (returnTime < transitionScreenSeconds) {
      const canvas = this.renderer.domElement
      const w = Math.max(1, Math.round(canvas.width / 2)), h = Math.max(1, Math.round(canvas.height / 2))
      const key = [s.slots, s.props, s.stage, s.viewport, s.exportSettings, s.camera, s.joint, s.activeId,
        this.captureBackground, engine, entry?.faceDonor?.model, entry?.mouthDonor?.model, cycle, w, h]
      if (!this.cutSnapshotState || key.some((v, i) => v !== this.cutSnapshotState![i])) {
        this.cutSnapshot ??= new WebGLRenderTarget(w, h, { type: HalfFloatType, depthBuffer: false })
        this.cutSnapshot.setSize(w, h)
        const current = this.poseTime, restore = this.checkpointPose(current)
        try {
          // Timeline deactivates tracks at the exclusive endpoint. The game freezes
          // the last processed visual frame before switching to the battle camera.
          this.samplePose(cycleStart + lastProcessedCutFrame(cut.duration), 0, false, true)
          if (!this.drawStage(this.cutSnapshot)) return
          this.cutSnapshotState = key
        } finally { restore() }
      }
    }
    return this.drawStage(undefined, { shot, time: returnTime, snapshot: this.cutSnapshot })
  }

  get pendingMaterials() {
    return this.original?.pending
  }

  private drawOriginal(camera:PerspectiveCamera, previous?:PerspectiveCamera) {
    if (!this.localPlayer) return false
    const s = store.getState()
    if (!s.stage.original || s.ui.skeleton || s.ui.gizmo !== 'off' ||
        s.slots.some(slot => !this.slots.get(slot.id)?.engine || slot.actor.startsWith('local:') ||
          !donorsReady(slot,s.runtime[slot.id]) || s.runtime[slot.id]?.headStatus === 'loading') ||
        s.props.some(p => p.visible && p.status !== 'ready')) {
      this.original?.bound?.dispose()
      this.original = undefined
      this.canvas.dataset.renderer = 'studio'
      return false
    }
    const key:unknown[] = [this.storySet,this.exEffects,this.haloEffects,s.props]
    for (const slot of s.slots) {
      const item = this.slots.get(slot.id)!
      key.push(item.engine, item.head?.swap, slot.clip, slot.exCamera, slot.exEffects, slot.recast?.background,
          this.props.donor(slot.id), this.props.haloDonor(slot.id), item.actor?.gearMask)
    }
    const last = this.original
    if (!last || key.length !== last.key.length || key.some((value,i)=>value!==last.key[i])) {
      last?.bound?.dispose()
      const binding:NonNullable<typeof this.original> = {key}
      this.original = binding
      this.canvas.dataset.renderer = 'loading'
      binding.pending = import('../../tools/rendering/studio').then(async ({bindStudio}) => {
        if (this.original !== binding) return
        const bound = await bindStudio(this,false,undefined,true,undefined,true)
        if (this.original !== binding) { bound.dispose(); return }
        binding.bound = bound
        this.canvas.dataset.renderer = 'r98'
      }).catch(error => {
        if (this.original !== binding) return
        this.canvas.dataset.renderer = 'studio'
        console.warn('原版材质加载失败，使用工作室材质', error)
      }).finally(() => {binding.pending = undefined})
      return false
    }
    const bound = last.bound
    if (!bound) return false
    this.scene.updateMatrixWorld(true)
    const frame = bound.frame(previous)
    const bg = this.captureBackground ?? previewBackground(s)
    bound.pipeline.options.solid = bg === 'studio' && !!(this.storySet?.group.visible ||
      (this.exEffects?.group.visible && this.exEffects.showBackground))
    if (!bound.pipeline.options.solid || !frame.background)
      frame.background = this.scene.background instanceof Color ? this.scene.background : undefined
    const cafe = s.slots.some(slot=>slot.recast?.scene.startsWith('furniture/') || slot.clip.startsWith('Cafe_'))
    bound.pipeline.render({...frame, camera, seconds:this.poseTime, width:this.canvas.width, height:this.canvas.height,
      effects:this.showEffects(), shadows:s.stage.shadow,
      hairPass:true,stencilPass:true,outline:s.stage.outline && !cafe, cafeCameraMask:s.stage.outline && cafe ? 1<<24 : 0})
    return true
  }

  private showEffects(){
    const s=store.getState()
    return !(this.capturing || (s.ui.rightOpen && s.ui.right==='export')) || s.exportSettings.effects!==false
  }

  private drawStage(capture?: WebGLRenderTarget,
    returning?: { shot: string; time: number; snapshot?: WebGLRenderTarget },
    takingPhoto = false): boolean | undefined {
    const s = store.getState()
    const view = this.captureWindow?.view ?? s.viewport
    const cameraCrop = this.captureWindow?.crop ?? cropRect(view, s.exportSettings.aspect)
    const focused = s.slots.find((item) => item.id === s.activeId)
    const slot = focused?.recast?.scene.startsWith('ex/')
      ? s.slots.find(item => item.recast?.scene === focused.recast?.scene && item.recast?.role === 'main') ?? focused
      : focused
    const entry = slot && this.slots.get(slot.id)
    const pose = entry?.engine?.sampled
    const inspecting = this.inspectionSlot()
    if (!inspecting && !takingPhoto && slot?.exEffects === azusaPhoto.shot && slot.exCamera === azusaPhoto.shot &&
      pose?.clip.name === slot.clip && pose.time >= azusaPhoto.display) {
      const crop = cameraCrop, canvas = this.renderer.domElement
      const width = Math.max(1, Math.round(canvas.width * crop.width / view.width))
      const height = Math.max(1, Math.round(canvas.height * crop.height / view.height))
      const key = [entry?.engine, entry?.faceDonor?.model, entry?.mouthDonor?.model, s.slots, s.props, s.stage, s.joint, s.activeId, width, height]
      if (!this.photoState || key.some((v, j) => v !== this.photoState![j])) {
        this.photoTarget ??= new WebGLRenderTarget(width, height, { type: HalfFloatType })
        this.photoTarget.setSize(width, height)
        const time = this.poseTime, restore = this.checkpointPose(time)
        try {
          this.samplePose(time - pose.time + azusaPhoto.shutter, 0, false, true)
          if (!this.drawStage(undefined, undefined, true)) return
          this.photoState = key
        } finally { restore() }
      }
    }
    const sampled = entry?.engine?.sampled
    const shot = slot?.exCamera && sampled?.clip.name === slot.clip && exShot(slot, sampled.clip.duration)
    const stageSlot = s.slots.find(item => item.recast?.camera || item.recast?.background)
    const storyCamera = stageSlot?.recast?.camera
    const lens = storyCamera && stageSlot.recast?.background && this.original?.key.includes(stageSlot.recast.background)
      ? this.original.bound?.lens ?? storyCamera : storyCamera
    const preview = stageSlot?.recast?.storyClip
    const stageTime = storyTime(preview, this.poseTime)
    const exFree = s.camera.exFree && !!shot && !takingPhoto
    const camera = inspecting ? undefined : exFree ? this.camera : lens
      ? this.cutin.sample(lens.shot, stageTime, this.scene,
          cameraCrop, view.width, view.height, lens)
      : shot && entry && shot.id === slot?.exCamera
        ? this.cutin.sample(
            shot,
            sampled.time,
            entry.group,
            cameraCrop,
            view.width,
            view.height,
          )
        : undefined
    if (camera && storyCamera && preview?.follow && stageSlot) {
      const subject = this.slots.get(stageSlot.id)
      const motion = stageSlot.recast?.parts?.[0]?.clip ?? subject?.engine?.sampled?.clip
      if (subject?.actor && subject.engine && motion) {
        const yaw = storyHeading(subject.engine.driverModel, motion, storyCamera, preview, this.poseTime)
        frameStoryRole(camera, subject.actor, subject.group, yaw)
      }
    }
    if (camera && storyCamera) {
      if (!preview?.follow && s.slots.length > 1)
        for (const actor of s.slots) {
          if (actor.recast?.camera === storyCamera)
            frameShoulder(camera, actor, this.slots.get(actor.id)?.lastPart?.action)
        }
      this.lastStoryLens = storyCamera
    }
    if (takingPhoto && camera && this.photoTarget) {
      camera.clearViewOffset()
      camera.aspect = this.photoTarget.width / this.photoTarget.height
      camera.updateProjectionMatrix()
    }
    const probeTarget = camera
      ? { mode: storyCamera ? 'story' as const : 'other' as const, camera }
      : this.camera ? { mode: 'free' as const, camera: this.camera } : undefined
    if (probeTarget?.camera?.position?.toArray && probeTarget.camera.quaternion?.toArray) this.probeCamera = {
      mode: probeTarget.mode,
      time: stageTime ?? this.poseTime,
      position: probeTarget.camera.position.toArray(),
      quaternion: probeTarget.camera.quaternion.toArray(),
      fov: probeTarget.camera.fov,
      near: probeTarget.camera.near,
      far: probeTarget.camera.far,
      viewOffset: probeTarget.camera.view
        ? {
            enabled: !!probeTarget.camera.view.enabled,
            offsetX: probeTarget.camera.view.offsetX,
            offsetY: probeTarget.camera.view.offsetY,
            fullWidth: probeTarget.camera.view.fullWidth,
            fullHeight: probeTarget.camera.view.fullHeight,
          }
        : null,
    }
    const environment = stageSlot?.recast?.background
    if (environment) {
      if (!this.storySet) {
        this.storySet = new RecastBackground()
        this.scene.add(this.storySet.group)
      }
      const backdrop = this.captureBackground ?? previewBackground(s)
      this.storySet.sync(environment, stageTime, !inspecting && backdrop === 'studio')
      this.storySet.showEffects?.(this.showEffects())
    } else if (this.storySet) {
      this.storySet.group.removeFromParent()
      this.storySet.dispose()
      this.storySet = undefined
    }
    this.studioFloor.visible = !camera && !this.storySet?.group.visible
    const storyLit = !!this.storySet?.lit
    if (storyLit && stageSlot) {
      const center = new Vector3(), point = new Vector3()
      let count = 0
      for (const seat of s.slots) {
        const item = this.slots.get(seat.id)
        if (!item?.group.visible || !item.actor?.root.visible || !item.actor.headAnchor) continue
        center.add(item.actor.headAnchor.getWorldPosition(point))
        count++
      }
      if (count) this.storySet?.focusShadow(center.divideScalar(count))
    }
    for (const item of this.slots.values()) {
      item.actor?.setStoryLighting?.(storyLit)
      if (item.driver !== item.actor) item.driver?.setStoryLighting?.(storyLit)
    }
    const anime = s.stage.anime && !camera && !environment && !storyLit && !returning &&
      allowsAnime(s.slots, s.joint.comboId)
    if (!anime && this.anime) {
      this.anime.dispose()
      this.anime = undefined
    }
    const native = !!(slot?.jpEx || slot?.exEffects)
    if (!native && this.studioLights) this.studioLights.visible = !storyLit
    if (this.storySet?.group.visible) {
      for (const seat of s.slots) {
        if (seat.recast) this.storySet.bindRole?.(seat.recast.role, this.slots.get(seat.id)?.actor?.root)
      }
    }
    const post = this.storySet?.cameraPost?.(!!camera && !!storyCamera && !native)
    if (!native && !this.lastNativeFrame) {
      if (!this.capturing) {
        this.controls.enabled = !camera && !this.gizmo.dragging
        this.gizmo.camera = camera || this.camera
      }
      if ((post || this.storySet?.grab?.active) && camera && storyCamera) {
        const crop = cameraCrop
        const fps = storyCamera.shot.fps
        const cut = storyCamera.cuts.has(Math.floor(stageTime * fps + 1e-6))
        const prior = post?.motion && !preview?.follow && !cut
          ? this.previousCutin.sample(storyCamera.shot, Math.max(0, stageTime - 1/fps), this.scene,
              crop, view.width, view.height, storyCamera)
          : undefined
        if (!capture && !inspecting && this.drawOriginal(camera,prior)) return true
        this.exPost.render(this.renderer, this.scene, camera, post ?? {}, crop, view, true, true,
          stageTime, prior, undefined, this.storySet?.grab, capture, undefined, this.storySet?.postMask(post?.mxBlur?.maskTexture))
      } else if (!capture && !inspecting && this.drawOriginal(camera || this.camera)) {
        return true
      } else if (camera && storyCamera && this.storySet?.particlePass) {
        this.storySet.particlePass.renderParticles(this.renderer, this.scene, camera)
      } else if (anime) {
        this.anime ??= new AnimePreview()
        const actors = s.slots.flatMap(seat => this.slots.get(seat.id)?.actor ?? [])
        this.anime.render(this.renderer, this.scene, this.camera, actors, s.stage)
      } else this.renderer.render(this.scene,camera||this.camera)
      return true
    }
    this.lastNativeFrame = native
    if (!this.capturing) {
      this.controls.enabled = (!camera || !!exFree) && !this.gizmo.dragging
      this.gizmo.camera = camera || this.camera
    }
    const effects = camera && slot?.exEffects === slot?.exCamera ? slot?.exEffects : undefined
    const backdrop = this.captureBackground ?? previewBackground(s)
    const showScene = takingPhoto || (backdrop === 'studio' && slot?.recast?.exScene !== false)
    if (effects && !this.exEffects) {
      this.exEffects = new ExEffects()
      this.scene.add(this.exEffects.group)
    }
    const haloModel = slot && entry?.props?.sourceModel(slot.halo.source, this.props.haloDonor(slot.id))
    const bakedPartners: Object3D[] = []
    if (this.exEffects) {
      this.exEffects.showBackground = showScene
      this.exEffects.showParticles = this.showEffects() && slot?.recast?.exParticles !== false
      this.exEffects.hiddenSeats.clear()
      if (effects) for (const seat of s.slots) {
        const track = seat.recast
        const channels = track?.exSeat?.draws
        if (!channels?.length || !track || track.scene !== 'ex/' + effects) continue
        const actor = this.slots.get(seat.id)
        if (actor?.group.visible && seat.actor === track.originalActor && !seat.headActor &&
            seat.weapon.source === 'motionB' && seat.halo.source !== 'donorC') bakedPartners.push(actor.group)
        else for (const index of channels) this.exEffects.hiddenSeats.add(index)
      }
      this.exEffects.showOriginalActor = !slot?.recast?.separateCopies && !entry?.head?.swap && entry?.engine?.driverModel === entry?.engine?.actorModel
      this.exEffects.showOriginalHalo = !!haloModel && haloModel === entry?.engine?.driverModel
    }
    const frameReady = this.exEffects?.update(effects, sampled?.time ?? 0, camera || this.camera, entry?.group,
      takingPhoto ? azusaPhoto.mask : undefined)
    const halo = exActorHalo(effects, haloModel?.root)
    if (halo && !this.haloEffects) {
      this.haloEffects = new ExEffects()
      this.scene.add(this.haloEffects.group)
    }
    const haloReady = !halo || requestExEffectPreview(halo.id)
    const updateHalos = (view: PerspectiveCamera, mask?: number) => {
      const time = sampled?.time ?? 0
      let ready = this.haloEffects?.update(haloReady ? halo?.id : undefined, time, view, halo?.node, mask) !== false
      if (entry && (entry.cinematic || entry.cinematicHaloEffects)) {
        const extraHalos = entry.cinematicHaloEffects ??= []
        const roots = entry.cinematic?.activeRoots() ?? []
        for (let i = 0; i < Math.max(extraHalos.length, roots.length); i++) {
          const copyHalo = !entry.cinematic?.surface && halo && roots[i] && exActorHalo(effects, roots[i])
          if (!copyHalo) {
            if (extraHalos[i]) extraHalos[i].group.visible = false
            continue
          }
          if (!extraHalos[i]) {
            extraHalos[i] = new ExEffects()
            this.scene.add(extraHalos[i].group)
          }
          if (extraHalos[i].update(haloReady ? copyHalo.id : undefined, time, view, copyHalo.node, mask) === false) ready = false
        }
      }
      return ready
    }
    if (frameReady === false || !updateHalos(camera || this.camera, takingPhoto ? azusaPhoto.mask : undefined)) return
    // A JP cut-in owns the actor shader and mouth cues even with the scenery hidden.
    // Keep the background, auxiliary cameras and post stack tied to the layer switch.
    const characterShot = effects ?? (camera && slot?.jpEx ? slot.exCamera : undefined)
    this.exLighting.update(characterShot, sampled?.time ?? 0, entry?.group)
    const nativeLit = !!camera && this.exLighting.active
    const mouthTile = nativeLit && characterShot ? exMouthTile(characterShot, sampled?.time ?? 0) : null
    const driver = entry?.engine?.driverModel
    const faceActor = slot?.jpEx && slot.exCamera && driver && !entry?.pendingCast
      ? entry?.head?.swap?.donor ?? entry?.actor : undefined
    const faceDonor = entry?.faceDonor
    const mouthModel = slot?.rig.mouthDonor === '' ? undefined : entry?.mouthDonor ?? faceDonor
    if (slot && faceActor) {
      const actor = faceActor.exFaceTextures, motion = driver?.exFaceTextures, donor = faceDonor?.model?.exFaceTextures
      const mouthDonor = mouthModel?.model?.exFaceTextures
      const eyeFailed = slot.rig.eyeSource === 'donorC' && !!faceDonor?.failed
      const mouthFailed = slot.rig.mouthSource === 'donorC' && !!mouthModel?.failed
      const sources = [faceDonor, entry?.mouthDonor]
      const donorStatus = sources.some(d => d && !d.model && !d.failed) ? 'loading'
        : sources.some(d => d?.failed) ? 'error' : donor || mouthDonor ? 'ready' : undefined
      const current = s.runtime[slot.id]?.faceTextures
      if (actor !== current?.actor || motion !== current?.motion || donor !== current?.donor ||
          mouthDonor !== current?.mouthDonor || donorStatus !== current?.donorStatus ||
          eyeFailed !== current?.eyeFailed || mouthFailed !== current?.mouthFailed)
        s.updateRuntime(slot.id, { faceTextures: { actor, motion, donor, mouthDonor, donorStatus, eyeFailed, mouthFailed } })
    }
    const actorDepthReaders = []
    this.studioLights.visible = !nativeLit && !storyLit
    for (const [itemId, item] of this.slots) {
      const member = s.slots.find(x => x.id === itemId)
      const seat = member?.recast?.exSeat
      const cue = seat ? sampleExMouth(seat.mouth, sampled?.time ?? 0) : mouthTile
      for (const model of [item.actor, item.driver, item.head?.swap?.donor]) {
        if (!model) continue
        if (nativeLit || (faceActor && item === entry && !model.exFaceTextures)) void model.prepareExMaterials().catch(() => {})
        const replacement = !!camera && !!slot?.jpEx && item === entry && model === item.actor &&
          model !== entry.engine?.driverModel
        model.setBorrowedGearHidden(replacement && slot?.weapon.source !== 'actorA')
        const borrowedCutin = replacement && jpMotionStudent(slot.actor)?.id !== slot.jpEx
        model.setExVisibility(item === entry && nativeLit ? effects : undefined, sampled?.time ?? 0, borrowedCutin)
        model.setExLighting(nativeLit, borrowedCutin ? characterShot : undefined)
        if (nativeLit && model.root.visible) actorDepthReaders.push(...model.exDepthReaders)
        model.setExActorProperties(item === entry && nativeLit ? this.exLighting.actorMaterials : [])
        const syncMouth = (item === entry || !!seat || !!member?.recast?.exCopyOf) &&
          member?.rig.expressionSync !== false && member?.rig.mixer.face !== 'rest'
        const faceRig = nativeLit && model === faceActor ? slot?.rig : undefined
        const eyeDonor = faceRig?.eyeSource === 'donorC' ? faceDonor?.model
          : faceRig?.eyeSource === 'motionB' && model !== driver ? driver : undefined
        const mouthDonor = faceRig?.mouthSource === 'donorC' ? mouthModel?.model
          : faceRig?.mouthSource === 'motionB' && model !== driver ? driver : undefined
        const source = item.engine?.driverModel
        const autoCue = syncMouth && model !== source && (!faceRig || faceRig.mouthSource === 'auto')
        model.setExMouth(syncMouth ? cue : null, autoCue ? source : undefined, eyeDonor, mouthDonor)
      }
    }
    const background = this.scene.background, color = this.exLighting.background
    entry?.cinematic?.syncDraws(this.exEffects?.castSurface(entry.cinematic.surface))
    if (effects && color.length && showScene)
      this.scene.background = this.exClear.setRGB(color[0],color[1],color[2],SRGBColorSpace)
    const hiddenActor = entry?.cinematic?.hideActor || this.exEffects?.replacesOriginalActor ? entry?.actor?.root : undefined
    const actorVisible = hiddenActor?.visible
    const projected: Object3D[] = bakedPartners
    for (const [id, item] of this.slots) {
      const track = s.slots.find(s => s.id === id)?.recast
      if (!track?.surface && !item.projection) continue
      const surface = effects && item.group.visible ? this.exEffects?.castSurface(track?.surface) : undefined
      if (surface) {
        item.projection ??= new CastProjection()
        if (item.head?.swap) item.headProjection ??= new CastProjection()
      }
      item.projection?.project(item.actor?.root, surface)
      item.headProjection?.project(item.head?.swap?.donor.root, surface)
      if (surface) {
        if (item.actor?.root.visible) projected.push(item.actor.root)
        if (item.head?.swap?.donor.root.visible) projected.push(item.head.swap.donor.root)
      }
    }
    try {
      for (const obj of projected) obj.visible = false
      if (hiddenActor) hiddenActor.visible = false
      if(camera) this.exEffects?.renderOffscreen(this.renderer,this.scene,camera,entry?.group,effects,sampled?.time??0,updateHalos)
      this.exEffects?.renderDepth(this.renderer, this.scene, camera || this.camera, actorDepthReaders)
      if (takingPhoto && camera && this.photoTarget) {
        // FxRenderTexture uses the game's BasicRenderer without the main camera post stack.
        const previousTarget = this.renderer.getRenderTarget()
        try {
          this.renderer.setRenderTarget(this.photoTarget)
          this.renderer.render(this.scene, camera)
        } finally { this.renderer.setRenderTarget(previousTarget) }
        return true
      }
      if (effects === azusaPhoto.shot && this.photoTarget && (sampled?.time ?? 0) >= azusaPhoto.display)
        this.exEffects?.showPhotograph(this.photoTarget)
      const crop = cameraCrop
      const time = sampled?.time ?? 0
      const previous = !exFree && effects && shot && entry && this.exLighting.post.motion
        ? this.previousCutin.sample(shot, Math.max(0,time-1/60), entry.group,crop,view.width,view.height)
        : undefined
      const monitor = effects && this.exEffects?.glitchCamera
      const display = monitor && camera && monitor.active(time) ? monitor : undefined
      if (display && camera) {
        display.render(this.renderer, this.scene, camera, crop, view, time, (source, mask) => {
          this.exEffects!.update(effects, time, source, entry?.group, mask)
          updateHalos(source, mask)
        })
      }
      if (!capture && !returning && !display && !inspecting && !projected.length && !entry?.cinematic &&
          this.drawOriginal(camera || this.camera,previous)) return true
      this.exPost.render(this.renderer, display?.scene ?? this.scene, display?.view ?? camera ?? this.camera, this.exLighting.post,
        cameraCrop, view, !!effects,
        !!effects && color.length > 0 && showScene, time, previous, effects, effects && this.exEffects?.group.visible ? this.exEffects.grabPass : undefined,
        capture, returning)
      return true
    } finally {
      if (hiddenActor) hiddenActor.visible = actorVisible!
      for (const obj of projected) obj.visible = true
      this.scene.background = background
    }
  }
  /** Start at the last shot. Re-fitting all actors can land behind a wall or
   * outside the set. Keep authored roll and scale clipping with the zoom. */
  private syncStoryOrbit(orbit?: RecastCamera) {
    const camera = this.camera, lens = this.cutin.camera
    if (orbit && orbit === this.lastStoryLens) {
      if (this.orbitLens !== orbit) {
        this.orbitLens = orbit
        camera.clearViewOffset()
        camera.position.copy(lens.position)
        camera.quaternion.copy(lens.quaternion)
        camera.up.set(0, 1, 0).applyQuaternion(lens.quaternion)
        camera.fov = lens.fov
        camera.far = lens.far
        const direction = lens.getWorldDirection(new Vector3())
        const anchor = this.slots.get(store.getState().activeId)?.actor?.headAnchor
        const depth = anchor?.getWorldPosition(new Vector3()).sub(lens.position).dot(direction)
        const distance = depth && depth > lens.near && depth < lens.far
          ? Math.max(this.controls.minDistance, depth) : Math.max(1, lens.near * 1.5)
        this.controls.maxDistance = Math.max(40, distance)
        this.controls.authoredUp = true
        this.controls.target.copy(lens.position).addScaledVector(direction, distance)
        this.orbitNearRatio = lens.near / distance
      }
      camera.near = Math.max(.001, Math.min(lens.near,
        this.orbitNearRatio * camera.position.distanceTo(this.controls.target)))
      camera.updateProjectionMatrix()
      return true
    }
    if (this.orbitLens) {
      this.orbitLens = undefined
      camera.fov = 30
      camera.near = .01
      this.controls.resetPitch()
      this.needsFrame = true
    }
    return false
  }

  private framedPickup?: object

  private syncCamera() {
    if (this.pickupDrag?.active) return
    const s = store.getState()
    const { x, y, width, height } = s.viewport.safe
    const native = s.slots.find((slot) => slot.id === s.activeId)?.exCamera
    const inspect = this.inspectionSlot()
    if (s.camera.exFree && !inspect && s.slots.some(v=>v.exCamera)) {
      if (this.revision !== s.camera.revision) {
        const lens=this.cutin.camera
        const direction=lens.getWorldDirection(new Vector3())
        this.camera.position.copy(lens.position)
        this.camera.quaternion.copy(lens.quaternion)
        this.camera.up.set(0,1,0).applyQuaternion(lens.quaternion)
        this.camera.fov=lens.fov
        this.camera.near=lens.near
        this.camera.far=lens.far
        this.controls.target.copy(lens.position).addScaledVector(direction,Math.max(1,lens.near*2))
        this.controls.authoredUp=true
        this.camera.updateProjectionMatrix()
        this.revision=s.camera.revision
        this.needsFrame=false
      }
      return
    }
    if(this.controls.authoredUp&&!this.orbitLens)this.controls.resetPitch()
    const orbit = s.slots.find(slot => slot.recast?.orbitFrom)?.recast?.orbitFrom
    if (this.syncStoryOrbit(inspect ? undefined : orbit)) return
    const focused = inspect && this.slots.get(inspect.id)
    const anchor = focused?.actor?.headAnchor
    const key = [
      inspect?.id, inspect && s.timeline.seekRevision,
      s.viewport.width, s.viewport.height, x, y, width, height, s.slots.length, s.activeId,
      native, native && s.timeline.trimStart, native && s.timeline.trimEnd, native && s.timeline.loop,
    ].join('/')
    // A few pickup/idle pairs use different drivers. Loading the second
    // driver must not recenter the view on the newly dropped student.
    const solo = s.slots.length === 1 ? s.slots[0] : undefined
    const track = solo?.recast
    const pickup = track?.pickupReady?.track ?? (track?.pickup ? track : undefined)
    const keepFrame = pickup && pickup === this.framedPickup
    if (!pickup || (solo && s.runtime[solo.id]?.status === 'ready')) this.framedPickup = pickup
    if (keepFrame) this.needsFrame = false
    if (this.needsFrame || key !== this.layoutKey || s.camera.revision !== this.revision ||
        this.trackedPart !== focused?.lastPart) {
      this.frameCamera(inspect ? (s.camera.recastFocus?.face ? 'face' : 'front') : s.camera.preset, inspect)
      this.trackedPart = focused?.lastPart
      anchor?.getWorldPosition(this.trackedPosition)
      this.layoutKey = key
      this.revision = s.camera.revision
      this.needsFrame = false
    } else if (anchor) {
      // Keep the user's orbit while following root motion. Re-fit expensive
      // skinned bounds only when seeking, loading or switching Director clips.
      anchor.getWorldPosition(this.trackedDelta).sub(this.trackedPosition)
      this.trackedPosition.add(this.trackedDelta)
      this.camera.position.add(this.trackedDelta)
      this.controls.target.add(this.trackedDelta)
    }
  }
  // Keep seeking responsive but replay the same warm-up, fine-cloth writer, and
  // 120 Hz pose steps as export. The last GPU buffer must finish before ready().
  private replaySeek(replay: NonNullable<SceneManager['seekReplay']>, start:number, time:number) {
    // Export waits for adapter selection too. Do not split the warm-up between
    // the CPU writer and a GPU which becomes available halfway through a seek.
    if (store.getState().gpu.status==='probing' && playbackRig(replay.slot).gpuCloth) return false
    const valid=()=>{
      const {slots,timeline}=store.getState()
      return this.seekReplay===replay && !this.disposed && !this.capturing && !timeline.playing &&
        timeline.seekRevision===replay.revision && slots[0]===replay.slot && timeline.time===time
    }
    if(replay.tick===-warmupTicks&&!replay.pending&&!replay.done)this.resetCapturePose()
    const finished=advanceFixedSeek(replay,start,time,springHz,
      (at,dt)=>this.samplePose(at,dt,false,true,'capture'),valid,error=>{
        this.seekReplay=undefined
        store.getState().updateRuntime(replay.slot.id,{status:'error',loadIssue:slotLoadIssue('clip',error)})
      })
    if(finished&&this.seekReplay===replay)this.seekReplay=undefined
    return finished
  }

  private samplePose(
    time: number,
    dt: number,
    wrapped: boolean,
    fixed: boolean,
    fine?: 'interactive' | 'capture',
  ) {
    this.poseTime = time
    const s = store.getState(),
      t = s.timeline
    const formationWindow = formationStartWindow(s.slots, s.runtime, t.chainStartEnd)
    for (const slot of s.slots) {
      const entry = this.slots.get(slot.id),
        engine = entry?.engine
      if (!entry || !engine) continue
      const rig = playbackRig(slot)
      entry.props?.restore()
      const battle = linkedExBattle(slot, engine.animations)
      const end = battle?.name ?? slot.endClip
      const chain = !!battle || t.chainStartEnd
      const startWindow = slot.endClip ? formationWindow : 0
      const changed =
        entry.lastWindow !== startWindow ||
        entry.lastEnd !== end ||
        entry.lastClip !== slot.clip ||
        entry.lastChain !== chain
      const samePickup = entry.lastClip && (slot.recast?.pickup || slot.recast?.pickupReady)
      if ((changed && !samePickup) || entry.lastRig?.rootMode !== rig.rootMode) this.needsFrame = true
      if (changed) engine.setClip(slot.clip, chain, end, startWindow)
      if (entry.exHalos && (!slot.jpEx || entry.exHalos.engine !== engine || changed || entry.lastRig !== rig)) {
        entry.exHalos.motion.restore()
        entry.exHalos = undefined
      }
      if (slot.jpEx && !entry.exHalos)
        entry.exHalos = { engine, motion: new ExHaloMotion(entry.group, [engine.actorModel, engine.driverModel], jpStudent(slot.jpEx)?.cutins.find(cut => cut.name === slot.clip)?.shot?.id) }
      const duration = engine.duration
      const loopSlot = loopsOnStage(slot, s)
      const localTime = loopSlot && duration && time > duration ? time % duration : Math.min(time, duration)
      const stageTrack = slot.recast
      // Director clips can travel below the studio origin. The studio plane is not their floor.
      if (engine.colliders) engine.colliders.floorEnabled = !stageTrack?.worldSpace
      const segment = stageTrack?.parts && activePart(stageTrack.parts, localTime, duration)
      if (stageTrack || slot.cafeWindows) {
        // EX partners use the director clock, even after their own clip has ended.
        const authoredSeat = stageTrack?.exSeat || stageTrack?.exCopyOf
        const visible = (!stageTrack?.parts || !!segment) &&
          activeWindow(stageTrack?.windows ?? slot.cafeWindows, authoredSeat ? time : localTime,
            stageTrack?.exCopyOf ? Infinity : stageTrack?.exSeat ? t.duration : duration)
        if (!visible) {
          entry.group.visible = false
          if (entry.overlay) entry.overlay.lines.visible = false
          entry.lastTime = undefined
          entry.lastPart = undefined
          continue
        }
        if (!slot.socket) entry.group.visible = true
      }
      const cutTime = battle && engine.animations.find((c) => c.name === slot.clip)?.duration
      const crossedCut =
        cutTime !== undefined &&
        entry.lastTime !== undefined &&
        beforeClipEnd(entry.lastTime, cutTime) !== beforeClipEnd(localTime, cutTime)
      const discontinuity =
        changed || crossedCut || segment?.part !== entry.lastPart || (!fixed && entry.placementChanged) || entry.lastSeek !== t.seekRevision
      const reset = discontinuity || wrapped || (entry.lastTime !== undefined && localTime < entry.lastTime)
      const cross = engine.actorModel !== engine.driverModel
      const grasping = rig.gripIK && (cross || rig.armSpread > 0)
      const cloth = rig.spring.enabled || (cross && rig.antiClip)
      const display =
        grasping || cloth ? (entry.props?.displayedWeapon(slot, this.props.donor(slot.id)) ?? null) : null
      const weaponChanged = entry.lastDisplay !== display || entry.lastWeapon !== slot.weapon
      entry.clothDt = undefined
      const pausedWeaponChange = cloth && weaponChanged && !t.playing
      if (reset || pausedWeaponChange) {
        // Natural playback loops carry bone inertia. A scrub, placement change or
        // capture starts from an independently reproducible pose.
        engine.reset(!discontinuity && !pausedWeaponChange && fine !== 'capture')
        if (fine) {
          entry.cpuCloth?.contact.reset()
          if (discontinuity || pausedWeaponChange || fine === 'capture') entry.gpuCloth?.reset()
          else entry.gpuCloth?.reseed()
        }
      }
      if (
        fixed ||
        reset ||
        entry.lastTime !== localTime ||
        entry.lastPart !== segment?.part ||
        entry.lastRig !== rig ||
        ((grasping || cloth) && (weaponChanged || entry.lastEmbedded !== slot.embedded)) ||
        (t.playing && engine.duration < time)
      ) {
        const sceneScale = stageTrack?.worldSpace && stageTrack.parts
          ? storyScale(engine.actorModel, engine.driverModel) : 1
        const solo = stageTrack?.storyClip?.follow
        if (stageTrack?.castScale || sceneScale !== 1 || solo) {
          applyTransform(entry.group, slot)
          entry.group.updateMatrixWorld(true)
        }
        if (cross && grasping && (entry.lastEmbedded !== slot.embedded || entry.lastClip !== slot.clip))
          entry.props?.setEmbedded(slot)
        entry.clothDt = fixed ? dt : discontinuity || !t.playing ? 0 : dt * t.speed
        const cinematic = cross && !slot.recast?.separateCopies && slot.jpEx && slot.exCamera &&
          jpStudent(slot.jpEx)?.cutins.some(cut => cut.shot?.id === slot.exCamera && cut.name === slot.clip)
        const source = cinematic ? engine.animations.find(clip => clip.name === slot.clip) : undefined
        const performers = cinematicClips(slot.exCamera, source, localTime)
        if (performers) {
          entry.cinematic ??= new ExCinematicCopies()
          entry.cinematic.begin(performers.length, cinematicSurface(slot.exCamera))
          for (const clip of performers.slice(1)) {
            const follower = entry.cinematic.halo(clip, entry.group, engine.actorModel, slot.exCamera)
            follower.prepare(localTime, tick => engine.sample(tick, 0, rig, false, null, true, clip), () => engine.checkpointSpring())
            engine.sample(time, 0, rig, loopSlot, null, true, clip)
            follower.apply(localTime)
            entry.cinematic.save(engine.actorModel.root)
          }
        } else if (entry.cinematic) {
          entry.cinematic.dispose()
          entry.cinematic = undefined
        }
        const follower = performers?.[0] && entry.cinematic
          ? entry.cinematic.halo(performers[0], entry.group, engine.actorModel, slot.exCamera)
          : entry.exHalos?.motion
        follower?.prepare(
          localTime, tick => engine.sample(tick, 0, rig, false, null, true, performers?.[0]),
          () => engine.checkpointSpring(),
        )
        releaseNativeMouth(engine.actorModel)
        engine.driverModel.releaseNativeEventMorphs()
        if (cross) engine.actorModel.releaseNativeEventMorphs()
        let index = -1
        let natural: ReturnType<typeof nativeEvents>
        engine.sample(
          time,
          entry.clothDt,
          rig,
          loopSlot,
          slot.weapon.attach === 'weaponTrack' ? display : null,
          !!entry.props && cloth,
          segment?.part.clip ?? performers?.[0],
          segment?.time,
          (clip, clipTime) => {
            // The selected original GLB owns its switches. Director tracks,
            // imports and native EX continue to use their own receivers.
            index = nativeOrdinal(slot, engine.driverModel, clip)
            natural = index >= 0 ? nativeEvents(slot.motion, clip, index) : undefined
            engine.driverModel.syncNativeRenderEvents(natural?.[3], clipTime)
            if (cross) engine.actorModel.syncNativeRenderEvents(undefined, 0)
          },
        )
        entry.lastPart = segment?.part
        const sample=engine.sampled
        if (cross && slot.jpEx && sample) applyExJoints(sample.clip, sample.time, engine.actorModel.root)
        const muted=!rig.expressionSync || rig.mixer.face==='rest'
        const ownFace=rig.mixer.face==='actorA'
        const ownClip=!muted&&ownFace&&index>=0
          ? (engine.actorModel.animations.find(c=>c.name===rig.secondaryClip)??engine.actorModel.animations[0]) : undefined
        const ownTime=ownClip?.duration?loopSlot&&time>ownClip.duration?time%ownClip.duration:Math.min(time,ownClip.duration):0
        const authored=muted?undefined:ownFace
          ? nativeMouthAt(ownClip?nativeEvents(slot.actor,ownClip,engine.actorModel.animations.indexOf(ownClip)):undefined,ownTime)
          : nativeMouthAt(natural,sample?.time??0)
        const tile = muted ? null : !ownFace&&segment ? mouthCue(segment.part,segment.time) : authored
        if(authored!==undefined)applyNativeMouth(engine.actorModel,authored,!ownFace&&cross)
        else if(stageTrack?.parts && tile!==undefined)applyMouthCue(engine.actorModel,tile)
        follower?.apply(localTime)
        entry.head?.swap?.sample(tile, authored !== undefined,
            slot.headActor === slot.motion ? slot.embedded : undefined,
            entry.head?.source === entry.motionSource ? engine.driverModel : undefined,
            slot.headActor === slot.motion && !slot.recast?.hideProps && !everydayCast(slot,cross))
        if (stageTrack?.castScale || sceneScale !== 1) {
          const hip = engine.driverModel.root.getObjectByName('Bip001')
          const scale = stageTrack?.castScale ? scaleAt(stageTrack.castScale, localTime) : sceneScale
          if (Math.abs(scale) < 1e-6) entry.group.visible = false
          else if (hip) scaleAroundRoot(entry.group, hip, slot, scale)
        }
        if (solo) placeStoryRole(entry.group, engine.actorModel, segment?.part.clip.name ?? slot.clip, localTime)
        entry.lastWeapon = slot.weapon
        entry.lastDisplay = display
        entry.lastEmbedded = slot.embedded
        entry.lastTime = localTime
        entry.lastRig = rig
        entry.lastClip = slot.clip
        entry.lastWindow = startWindow
        entry.lastEnd = end
        entry.lastChain = chain
        entry.lastSeek = t.seekRevision
      }
      // setShading may replace a material even while the timeline is paused.
      const rendered=engine.sampled
      const renderOrdinal=nativeOrdinal(slot,engine.driverModel,rendered?.clip)
      applyNativeRenderProperties(engine.driverModel,nativeRenderProperties(slot.motion,rendered?.clip,renderOrdinal),rendered?.time??0)
      applyNativeMaterialSwap(engine.driverModel,slot.motion,rendered?.clip,renderOrdinal,rendered?.time??0)
      applyNativeRigidFx(engine.driverModel,engine.actorModel,slot.motion,rendered?.clip,renderOrdinal,rendered?.time??0)
      applyNativeParticleFx(engine.driverModel,engine.actorModel,slot.motion,rendered?.clip,renderOrdinal,rendered?.time??0)
      if(cross){applyNativeRenderProperties(engine.actorModel,undefined,0);applyNativeMaterialSwap(engine.actorModel,'',undefined,-1,0)}
      if (!this.capturing && s.ui.skeleton && slot.id === s.activeId) {
        if (!entry.overlay) {
          entry.overlay = new SkeletonOverlay(engine.actorModel)
          this.scene.add(entry.overlay.lines)
        }
        entry.overlay.lines.visible = true
      } else if (entry.overlay) entry.overlay.lines.visible = false
    }
    this.props.sync(time, this.slots, this.resolve)
    const active = this.slots.get(s.activeId)
    if (active?.overlay?.lines.visible) active.overlay.update(active.lastRig?.selectedBone ?? '')
    if (fine) return this.stepFineCloth(fine === 'capture')
  }

  private createFineCloth(device: GpuDeviceLike, engine: RetargetEngine) {
    const actor = engine.actorModel,
      colliders = engine.colliders
    const cloth = buildFineClothMesh(actor, colliders)
    if (!cloth) return null
    device.pushErrorScope?.('validation')
    device.pushErrorScope?.('out-of-memory')
    try {
      return new WebGPUClothSolver(
        device,
        actor,
        colliders,
        cloth,
        () => this.fallbackGPU(device),
        new GarmentContact(actor, cloth, colliders),
      )
    } finally {
      for (let i = 0; i < 2; i++) {
        void device.popErrorScope?.().then(
          (error) => {
            if (!error) return
            if (error.message) console.warn('WebGPU cloth fallback:', error.message)
            this.fallbackGPU(device)
          },
          () => this.fallbackGPU(device),
        )
      }
    }
  }

  private stepFineCloth(capture: boolean) {
    const pending: Promise<void>[] = []
    for (const slot of store.getState().slots) {
      const entry = this.slots.get(slot.id)
      const device = this.device
      if (!entry?.engine || !entry.actor) continue
      const rig = playbackRig(slot)
      const body =
        rig.antiClip && (rig.spring.enabled || entry.engine.actorModel !== entry.engine.driverModel)
      if (entry.engine.hasAuthoredSurface || !(rig.spring.enabled || body)) {
        entry.cpuCloth?.clear()
        entry.gpuCloth?.clear()
        continue
      }
      const stride = capture ? 1 : (this.previewBudget?.stride ?? 1)
      const cpu = () => {
        if (entry.cpuCloth === undefined) {
          const cloth = buildFineClothMesh(entry.engine!.actorModel, entry.engine!.colliders)
          entry.cpuCloth = cloth
            ? new CPUContactSolver(
                new GarmentContact(entry.engine!.actorModel, cloth, entry.engine!.colliders),
              )
            : null
        }
        entry.cpuCloth?.step(body, stride, entry.clothDt ?? 0)
      }
      if (!device || !rig.gpuCloth) {
        entry.gpuCloth?.clear()
        if (entry.clothDt !== undefined || entry.cpuCloth === undefined) cpu()
        continue
      }
      entry.cpuCloth?.clear()
      const create = entry.gpuCloth === undefined
      if (!create && entry.clothDt === undefined) continue
      try {
        if (create) entry.gpuCloth = this.createFineCloth(device, entry.engine)
        const solver = entry.gpuCloth
        if (!solver) continue
        const dt = entry.clothDt ?? 0
        solver.prepareSurface(body, stride, dt)
        if (capture) {
          pending.push(
            solver
              .stepDeterministic(rig.spring, dt, rig.spring.enabled)
              .catch(() => this.fallbackGPU(device))
              .then(() => {
                if (!this.device && this.capturing) cpu()
              }),
          )
        } else solver.dispatch(rig.spring, dt, rig.spring.enabled)
      } catch {
        this.fallbackGPU(device)
        cpu()
      }
    }
    if (pending.length) return Promise.all(pending)
  }

  get canvas() {
    return this.renderer.domElement
  }

  private checkpointPose(time: number) {
    const entries = [...this.slots.values()]
    const springs = entries.map((entry) => entry.engine?.checkpointSpring())
    return () => {
      for (const entry of entries) entry.engine?.reset()
      this.samplePose(time, 0, false, true)
      for (const resume of springs) resume?.()
      // Reattach mounted props after restoring the original spring-driven sockets.
      for (const entry of entries) entry.props?.restore()
      this.props.sync(time, this.slots, this.resolve)
    }
  }

  /** A fractional output frame must be visible, without becoming a constraint
   * step on the following frame. Keep the committed on-grid pose/solver state
   * until the caller has taken its pixels; resume it before the next sample. */
  private checkpointDisplay(time:number) {
    const pose=this.checkpointPose(time)
    const clothes=store.getState().slots.flatMap(slot=>{
      const entry=this.slots.get(slot.id)
      if(!entry)return []
      // Restoring both caches could let an inactive backend overwrite the writer.
      const solver=this.device&&playbackRig(slot).gpuCloth ? entry.gpuCloth : entry.cpuCloth
      const resume=solver?.checkpoint()
      return resume?[resume]:[]
    })
    return ()=>{pose();for(const resume of clothes)resume()}
  }

  private releaseCaptureDisplay() {
    const resume=this.captureDisplayRestore
    this.captureDisplayRestore=undefined
    resume?.()
  }

  /** Freeze the camera and live clock. The returned lease also restores a paused spring pose. */
  beginCapture(background: StageSettings['background'], requestedRatio = 0, area?: {rect:Rect;width:number;height:number}) {
    this.idleState = undefined
    if (this.capturing || this.disposed) throw new Error('stageUnavailable')
    const s = store.getState()
    this.syncSlots()
    if (this.seekReplay) {
      // Invalidate in-flight preview continuations before capture; a new cursor
      // can restore the user's pending scrub afterwards.
      const {slot,revision,start,time}=this.seekReplay
      this.seekReplay={slot,revision,start,time,tick:-warmupTicks}
      this.resetCapturePose()
    }
    // A donor can change between the last animation frame and the export click.
    this.samplePose(s.timeline.time, 0, false, false)
    if (
      [...this.slots.values()].some(entry => [entry.faceDonor, entry.mouthDonor].some(d => d && !d.model && !d.failed)) ||
      s.slots.some(
        (slot) =>
          store.getState().runtime[slot.id]?.status !== 'ready' ||
          !this.slots.get(slot.id)?.engine ||
          (slot.headActor && store.getState().runtime[slot.id]?.headStatus !== 'ready') ||
          (slot.weapon.source === 'donorC' && !this.props.donor(slot.id)) ||
          (slot.halo.source === 'donorC' && !this.props.haloDonor(slot.id)),
      ) ||
      s.props.some((prop) => prop.visible && prop.status !== 'ready')
    )
      throw new Error('stageUnavailable')
    this.syncCamera()
    const { time, playing } = s.timeline
    const stageBackground = this.scene.background,
      alpha = this.renderer.getClearAlpha()
    const helpers: Object3D[] = [this.gizmo.getHelper(), this.grid, this.disc, this.rim, this.floor]
    const entries = [...this.slots.values()]
    for (const entry of entries) if (entry.overlay) helpers.push(entry.overlay.lines)
    const visibility = helpers.map((helper) => helper.visible)
    const restorePose = this.checkpointPose(time)
    const cpuPoses = entries.map((entry) => entry.cpuCloth?.checkpoint())
    const captureDevice = this.device
    const finePoses = entries.map(({ gpuCloth: solver }) => solver && ({ solver, resume: solver.checkpoint() }))
    const orbitEnabled = this.controls.enabled,
      gizmoEnabled = this.gizmo.enabled
    const width = this.host.clientWidth,
      height = this.host.clientHeight
    const enlarge = requestedRatio > 0 && requestedRatio > this.renderer.getPixelRatio()
    this.captureRevision++
    this.captureBackground = background
    this.capturing = true
    this.storyAudio?.pause()
    this.nativeSound.reset()
    this.exAudio.reset()
    cancelAnimationFrame(this.frameId)
    const restore = () => {
      if (!this.capturing || this.disposed) return
      try {
        this.releaseCaptureDisplay()
        restorePose()
        entries.forEach((entry, i) => {
          const cpu = cpuPoses[i], gpu = finePoses[i]
          const sameGPU = !!gpu && gpu.solver === entry.gpuCloth
          const discardCPU = !cpu && !!entry.cpuCloth
          const discardGPU = !sameGPU && !!entry.gpuCloth
          if (discardCPU) entry.cpuCloth?.clear()
          if (sameGPU) gpu.resume()
          else if (discardGPU) entry.gpuCloth?.reset()
          cpu?.()
          // The inactive backend can already be cached. Clearing it must not
          // invalidate a restored live pose: another dt=0 dispatch can overwrite
          // that exact GPU surface with a freshly constrained one at the same time.
          if (captureDevice !== this.device || (!cpu && !sameGPU && (discardCPU || discardGPU || gpu)))
            entry.lastTime = undefined
        })
      } finally {
        this.scene.background = stageBackground
        this.renderer.setClearAlpha(alpha)
        helpers.forEach((helper, i) => {
          helper.visible = visibility[i]
        })
        this.controls.enabled = orbitEnabled
        this.gizmo.enabled = gizmoEnabled
        s.setTimeline({ time, playing })
        this.restoreCapture = undefined
        this.captureBackground = undefined
        this.captureWindow = undefined
        this.capturing = false
        this.previous = 0
        if (enlarge || width !== this.host.clientWidth || height !== this.host.clientHeight) this.resize()
        this.frameId = requestAnimationFrame(this.frame)
        this.renderStage()
      }
    }
    try {
      if (enlarge) {
        // Render the crop at output density while keeping the preview camera and CSS framing.
        const gl = this.renderer.getContext()
        const compact = area && captureWindow(s.viewport, area.rect, area.width, area.height)
        const max = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)
        if (compact) {
          const [w,h] = compact.buffer
          if (w>max || h>max) throw Error('stageUnavailable')
          // Three floors its computed backing size. The sub-micro-pixel offset only
          // prevents integer rounding below e.g. 4032, preserving the requested DPR.
          this.renderer.setDrawingBufferSize((w+1e-7)/requestedRatio,(h+1e-7)/requestedRatio,requestedRatio)
          this.captureWindow = compact
        } else {
          if (Math.max(width, height) * requestedRatio > max) throw Error('stageUnavailable')
          this.renderer.setDrawingBufferSize(width, height, requestedRatio)
        }
        if (gl.drawingBufferWidth !== this.canvas.width || gl.drawingBufferHeight !== this.canvas.height)
          throw Error('stageUnavailable')
      }
      this.controls.enabled = this.gizmo.enabled = false
      this.scene.background = null
      this.renderer.setClearAlpha(0)
      this.gizmo.getHelper().visible = false
      for (const entry of entries) {
        if (entry.overlay) entry.overlay.lines.visible = false
      }
      this.resetCapturePose()
      this.floor.visible = s.stage.shadow && background !== 'transparent'
      this.grid.visible = s.stage.floorGrid && background !== 'transparent'
      this.disc.visible = this.rim.visible = s.stage.floorGrid && background === 'studio'
      s.setTimeline({ playing: false })
      this.restoreCapture = restore
      return restore
    } catch (error) {
      restore()
      throw error
    }
  }

  resetCapturePose(startTime?: number) {
    this.releaseCaptureDisplay?.()
    this.captureClock = undefined
    for (const entry of this.slots.values()) {
      entry.engine?.reset()
      entry.cpuCloth?.clear()
      entry.gpuCloth?.reset()
      entry.lastTime = undefined
    }
    if (startTime !== undefined && store.getState().slots.some((slot) => playbackRig(slot).spring.enabled)) {
      for (let i = 0; i < 15; i++) this.samplePose(startTime, 1 / 60, false, true)
    }
    // Some cloth tests call this method with a minimal `this` that has no timeline hook.
    if (startTime !== undefined) this.captureTimeline?.(startTime, false)
  }
  private checkCapture(revision: number) {
    if (
      !this.capturing ||
      this.disposed ||
      revision !== this.captureRevision ||
      this.renderer.getContext().isContextLost()
    )
      throw new Error('stageUnavailable')
  }

  async resetCapturePoseAsync(startTime?: number) {
    const revision = this.captureRevision
    await this.gpuReady
    this.checkCapture(revision)
    this.resetCapturePose()
    if (startTime !== undefined) this.captureTimeline(startTime, false)
    if (startTime !== undefined && store.getState().slots.some((slot) => playbackRig(slot).spring.enabled)) {
      for (let i = 0; i < warmupTicks; i++) {
        this.checkCapture(revision)
        await this.samplePose(startTime, 1 / springHz, false, true, 'capture')
      }
    }
  }

  async sampleDeterministicAsync(time: number, dt: number) {
    const revision = this.captureRevision
    await this.gpuReady
    this.checkCapture(revision)
    this.releaseCaptureDisplay()
    this.captureTimeline(time, dt > 0)
    const {clock,first,last,displayOnly}=fixedCaptureStepRange(this.captureClock,time,dt,springHz)
    for(let tick=first;tick<=last;tick++){
      this.checkCapture(revision)
      await this.samplePose(clock.origin+tick/springHz,1/springHz,false,true,'capture')
    }
    if(displayOnly){
      this.checkCapture(revision)
      if(dt>0)this.captureDisplayRestore=this.checkpointDisplay(clock.origin+clock.tick/springHz)
      await this.samplePose(time,0,false,true,'capture')
    }
    this.captureClock=clock
    const state = store.getState()
    const selected = state.slots.find(s => s.id === state.activeId)
    const slot = selected?.recast?.scene.startsWith('ex/')
      ? state.slots.find(s => s.recast?.scene === selected.recast?.scene && s.recast?.role === 'main') ?? selected
      : selected
    const pose = slot && this.slots.get(slot.id)?.engine?.sampled
    if (slot && pose) {
      const entry = this.slots.get(slot.id)
      const engine = entry?.engine
      const returning = pose.clip.name !== slot.clip && pose.time < transitionDuration && engine &&
        linkedExBattle(slot, engine.animations)?.name === pose.clip.name
      const source = returning ? engine.animations.find(clip => clip.name === slot.clip) :
        pose.clip.name === slot.clip ? pose.clip : undefined
      const shot = source && slot.exCamera && exShot(slot, source.duration)
      const cameraId = shot && shot.id === slot.exCamera ? shot.id : undefined
      const id = cameraId === slot.exEffects ? cameraId : undefined
      const sourceTime = returning && source ? lastProcessedCutFrame(source.duration) : pose.time
      if (id) {
        const halo = exActorHalo(id, entry?.props?.sourceModel(slot.halo.source, this.props.haloDonor(slot.id))?.root)
        const times = id === azusaPhoto.shot && sourceTime >= azusaPhoto.display ? [azusaPhoto.shutter, sourceTime] : [sourceTime]
        await Promise.all(times.flatMap(time => [prepareExEffectFrame(id, time),
          halo && loadExLayers(halo.id).then(() => prepareExEffectFrame(halo.id, time))]))
      }
      if (id || (cameraId && slot.jpEx))
        await Promise.all([...this.slots.values()].flatMap(e => [e.actor?.prepareExMaterials(), e.driver?.prepareExMaterials(), e.head?.swap?.donor.prepareExMaterials()]))
    }
    this.checkCapture(revision)
    this.renderStage()
  }

  sampleDeterministic(time: number, dt: number) {
    this.checkCapture(this.captureRevision)
    this.captureTimeline(time, dt > 0)
    this.samplePose(time, dt, false, true)
    this.renderStage()
  }
  dispose() {
    this.original?.bound?.dispose()
    this.original = undefined
    this.pickupDrag?.dispose()
    this.anime?.dispose()
    this.restoreCapture?.()
    this.exEffects?.dispose()
    this.haloEffects?.dispose()
    this.storySet?.dispose()
    this.storyAudio?.pause()
    this.nativeSound.reset()
    this.exAudio.reset()
    this.exLighting.dispose()
    this.exPost.dispose()
    this.photoTarget?.dispose()
    this.cutSnapshot?.dispose()
    this.host.ownerDocument.removeEventListener('visibilitychange', this.onVisibilityChange)
    this.stopWatchingGPU?.()
    this.disposed = true
    this.stopStoryProbe?.()
    detachStoryTimeline()
    cancelAnimationFrame(this.frameId)
    this.observer.disconnect()
    for (const id of this.slots.keys()) this.drop(id)
    this.gizmo.detach()
    this.gizmo.dispose()
    this.props.dispose()
    this.controls.dispose()
    for (const mesh of [this.floor, this.grid, this.disc, this.rim]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    this.scene.traverse((n) => {
      if (n instanceof DirectionalLight) n.shadow.dispose()
    })
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
