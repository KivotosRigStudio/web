import { bindPickupDrag } from './PickupDrag'
import { RecastBackground } from './RecastBackground'
import { storyHeading } from './StoryHeading'
import { frameShoulder, frameStoryRole, placeStoryRole } from './StoryPreview'
import { CameraFitBounds } from './CameraFitBounds'
import { compareExTransparent } from './ExDrawOrder'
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
  propGroupNames,
  readTransform,
  styleModel,
} from './PropManager'
import { ModelOrbitControls } from './ModelOrbitControls'
import {
  useStudioStore as store,
  initialRuntime,
  formationStartWindow,
  type CameraPreset,
  type Slot,
  type StageSettings,
} from '../store/useStudioStore'
import { snapshotModels } from '../services/wikiCatalog'
import { ModelLoader, StudioModel } from './ModelLoader'
import { cafeClips } from './CafeClips'
import { activePart, activeWindow, applyMouthCue, mouthCue, notifyRecastDraw, storyTime, type RecastCamera, type RecastPart } from './RecastTrack'
import { cafeWindowFor } from './CafeMotionWindow'
import { RetargetEngine } from './RetargetEngine'
import { beforeClipEnd, describeClip } from './AnimationUtils'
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
import { exMouthTile } from './ExMouth'
import { scaleAroundRoot, scaleAt, storyScale } from './RecastScale'
import { HeadSwap, headLayers } from './HeadSwap'
import { ExLighting } from './ExLighting'
import { jpActorURL, jpCastActorURL } from '../services/jpActors'
import { jpMotionStudent, jpStudent } from './jpRoster'
import { ExHaloMotion } from './ExHaloMotion'
import { ExPostProcessing } from './ExPostProcessing'
import { allowsAnime } from './anime/settings'
import { AnimePreview } from './anime/AnimePreview.js'
import { ExCamera, exShot, isExShotLoaded } from './ExCamera'
import { cropRect } from './exportSpec'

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
  if (!slot.recast?.exCopyOf && (!slot.exCamera ||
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

export class SceneManager {
  private anime?: AnimePreview
  private readonly pickupDrag: ReturnType<typeof bindPickupDrag>
  readonly renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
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
  private captureBackground?: StageSettings['background']
  private readonly exClear = new Color()
  private capturing = false
  private gpuReady: Promise<void>
  private gpuLost = false
  private device?: GpuDeviceLike
  private stopWatchingGPU?: () => void
  private readonly previewBudget = new ClothPreviewBudget()
  private captureTime?: number
  private captureRemainder = 0
  private captureRevision = 0
  private disposed = false
  private frameId = 0
  private previous = 0
  private lastStage?: StageSettings
  private lastBackdrop = ''
  private lastTheme = ''
  private revision = -1
  private needsFrame = true
  private layoutKey = ''

  constructor(private readonly host: HTMLElement) {
    const renderer = this.renderer
    renderer.outputColorSpace = SRGBColorSpace
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    renderer.setClearColor(0, 0)
    host.appendChild(renderer.domElement)
    this.pickupDrag = bindPickupDrag(renderer.domElement, this.camera,
      id => this.capturing ? undefined : this.slots.get(id)?.actor?.root)
    this.controls = new ModelOrbitControls(this.camera, renderer.domElement)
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
    this.renderer.setTransparentSort(compareExTransparent)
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
    const progress = (received: number, total: number | null) => {
      if (!signal.aborted) store.getState().updateRuntime(slot.id, { received, total })
    }
    try {
      const actor = await this.loader.load(entry.actorSource, progress, signal)
      if (signal.aborted) {
        actor.dispose()
        return
      }
      entry.actor = actor
      entry.group.add(actor.root)
      styleModel(actor, store.getState().stage)
      this.needsFrame = true
      if (entry.motionSource !== entry.actorSource || (!slot.jpEx && !slot.recast && entry.externalClips.length)) {
        const driver = await this.loader.load(entry.motionSource, progress, signal)
        if (signal.aborted) {
          driver.dispose()
          return
        }
        entry.driver = driver
        entry.group.add(driver.root)
        styleModel(driver, store.getState().stage)
      }
      this.bindSlot(slot.id, entry, actor)
    } catch {
      if (!signal.aborted) store.getState().updateRuntime(slot.id, { status: 'error', clips: [] })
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
      attachmentNames: attachmentNames(actor),
    })
  }

  private async replaceActor(id: number, entry: StageSlot, source: string | File) {
    entry.pendingCast?.controller.abort()
    const controller = new AbortController()
    entry.pendingCast = { source, controller }
    const progress = (received: number, total: number | null) => {
      if (!controller.signal.aborted) store.getState().updateRuntime(id, { received, total })
    }
    store.getState().updateRuntime(id, { status: 'loading', received: 0, total: null })
    try {
      // Keep B, its running clip, passenger sockets and all prop meshes on stage
      // while the replacement is streaming. Only exchange the visible rig on success.
      const motion = entry.engine!.driverModel
      const slot = store.getState().slots.find(s => s.id === id)
      const native = source === entry.motionSource &&
        (!entry.externalClips.length || !!slot?.jpEx || !!slot?.recast)
      const actor = native ? motion : await this.loader.load(source, progress, controller.signal)
      if (controller.signal.aborted) {
        actor.dispose()
        return
      }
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
    } catch {
      if (!controller.signal.aborted) store.getState().updateRuntime(id, { status: 'error' })
    }
  }

  private drop(id: number) {
    const entry = this.slots.get(id)
    if (!entry) return
    entry.controller.abort()
    this.dropHead(entry)
    entry.pendingCast?.controller.abort()
    entry.faceDonor?.controller.abort()
    entry.faceDonor?.model?.dispose()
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
    state.updateRuntime(slot.id, { headStatus: 'loading' })
    void this.loader.load(source, undefined, controller.signal).then(model => {
      if (controller.signal.aborted) return model.dispose()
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
      if (controller.signal.aborted) return
      head.failed = true
      store.getState().updateRuntime(slot.id, { headStatus: 'error' })
    })
  }

  private syncFaceDonor(slot: Slot, entry: StageSlot) {
    const { eyeSource, mouthSource, faceDonor } = slot.rig
    const selected = slot.jpEx && slot.exCamera && (eyeSource === 'donorC' || mouthSource === 'donorC') && faceDonor
    const source = selected
      ? store.getState().localFiles[selected] ?? jpActorURL(selected) ?? this.resolve(selected)
      : undefined
    if (entry.faceDonor?.source === source) return
    entry.faceDonor?.controller.abort()
    entry.faceDonor?.model?.dispose()
    entry.faceDonor = undefined
    if (!source) return
    const controller = new AbortController()
    const donor: NonNullable<StageSlot['faceDonor']> = { source, controller }
    entry.faceDonor = donor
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
      s.localFiles[id] ??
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

  private frameCamera(preset: CameraPreset, inspect?: Slot) {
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
  private frame = (now: number) => {
    if (this.renderer.getPixelRatio() !== Math.min(window.devicePixelRatio || 1, 2)) this.resize()
    const elapsed = this.previous && !this.host.ownerDocument.hidden ? (now - this.previous) / 1000 : 0
    if (elapsed > 0) this.previewBudget?.update(elapsed)
    this.previous = now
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
    const waitingForCast = s.slots.some(slot => slot.recast && (
      s.runtime[slot.id]?.status !== 'ready' || s.runtime[slot.id]?.headStatus === 'loading' ||
      s.props.some(prop => prop.visible && prop.status === 'loading')
    )) || s.joint.members.some((member) =>
      s.slots.some(
        (slot) =>
          slot.id === member.slotId && slot.motion === member.modelId && !this.slots.get(slot.id)?.engine,
      ),
    )
    if (t.playing && !waitingForCast && end > start) {
      time += elapsed * t.speed
      if (time >= end) {
        wrapped = t.loop
        time = t.loop ? start + ((time - start) % (end - start)) : end
      }
      s.setTimeline({ time, playing: t.loop || time < end })
    }
    // Sample the pose on the playback clock, but bound the physics work after a long frame.
    this.samplePose(time, Math.min(elapsed, 0.1), wrapped, false, 'interactive')
    this.syncGizmo()
    this.syncCamera()
    this.controls.update()
    if (this.renderStage()) notifyRecastDraw()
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
        this.captureBackground, engine, entry?.faceDonor?.model, cycle, w, h]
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

  private drawStage(capture?: WebGLRenderTarget,
    returning?: { shot: string; time: number; snapshot?: WebGLRenderTarget },
    takingPhoto = false): boolean | undefined {
    const s = store.getState()
    const focused = s.slots.find((item) => item.id === s.activeId)
    const slot = focused?.recast?.exCopyOf
      ? s.slots.find(item => item.id === focused.recast?.exCopyOf) : focused
    const entry = slot && this.slots.get(slot.id)
    const pose = entry?.engine?.sampled
    const inspecting = this.inspectionSlot()
    if (!inspecting && !takingPhoto && slot?.exEffects === azusaPhoto.shot && slot.exCamera === azusaPhoto.shot &&
      pose?.clip.name === slot.clip && pose.time >= azusaPhoto.display) {
      const crop = cropRect(s.viewport, s.exportSettings.aspect), canvas = this.renderer.domElement
      const width = Math.max(1, Math.round(canvas.width * crop.width / s.viewport.width))
      const height = Math.max(1, Math.round(canvas.height * crop.height / s.viewport.height))
      const key = [entry?.engine, entry?.faceDonor?.model, s.slots, s.props, s.stage, s.joint, s.activeId, width, height]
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
    const preview = stageSlot?.recast?.storyClip
    const stageTime = storyTime(preview, this.poseTime)
    const camera = inspecting ? undefined : storyCamera
      ? this.cutin.sample(storyCamera.shot, stageTime, this.scene,
          cropRect(s.viewport, s.exportSettings.aspect), s.viewport.width, s.viewport.height, storyCamera)
      : shot && entry && shot.id === slot?.exCamera
        ? this.cutin.sample(
            shot,
            sampled.time,
            entry.group,
            cropRect(s.viewport, s.exportSettings.aspect),
            s.viewport.width,
            s.viewport.height,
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
    const environment = stageSlot?.recast?.background
    if (environment) {
      if (!this.storySet) {
        this.storySet = new RecastBackground()
        this.scene.add(this.storySet.group)
      }
      const backdrop = this.captureBackground ?? previewBackground(s)
      this.storySet.sync(environment, stageTime, !inspecting && backdrop === 'studio')
    } else if (this.storySet) {
      this.storySet.group.removeFromParent()
      this.storySet.dispose()
      this.storySet = undefined
    }
    this.studioFloor.visible = !camera && !this.storySet?.group.visible
    const storyLit = !!this.storySet?.lit
    if (storyLit && stageSlot) {
      const anchor = this.slots.get(stageSlot.id)?.actor?.headAnchor
      if (anchor) this.storySet?.focusShadow(anchor.getWorldPosition(new Vector3()))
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
        const crop = cropRect(s.viewport, s.exportSettings.aspect)
        const prior = post?.motion && !preview?.follow
          ? this.previousCutin.sample(storyCamera.shot, Math.max(0, stageTime - 1/60), this.scene,
              crop, s.viewport.width, s.viewport.height, storyCamera)
          : undefined
        this.exPost.render(this.renderer, this.scene, camera, post ?? {}, crop, s.viewport, true, true,
          stageTime, prior, undefined, this.storySet?.grab, capture, undefined, this.storySet?.postMask(post?.mxBlur?.maskTexture))
      } else if (anime) {
        this.anime ??= new AnimePreview()
        const actors = s.slots.flatMap(seat => this.slots.get(seat.id)?.actor ?? [])
        this.anime.render(this.renderer, this.scene, this.camera, actors, s.stage)
      } else this.renderer.render(this.scene,camera||this.camera)
      return true
    }
    this.lastNativeFrame = native
    if (!this.capturing) {
      this.controls.enabled = !camera && !this.gizmo.dragging
      this.gizmo.camera = camera || this.camera
    }
    const effects = camera && slot?.exEffects === slot?.exCamera ? slot?.exEffects : undefined
    if (effects && !this.exEffects) {
      this.exEffects = new ExEffects()
      this.scene.add(this.exEffects.group)
    }
    const haloModel = slot && entry?.props?.sourceModel(slot.halo.source, this.props.haloDonor(slot.id))
    if (this.exEffects) {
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
    const faceActor = slot?.jpEx && slot.exCamera && driver && !entry?.pendingCast ? entry?.actor : undefined
    const faceDonor = entry?.faceDonor
    if (slot && faceActor) {
      const actor = faceActor.exFaceTextures, motion = driver?.exFaceTextures, donor = faceDonor?.model?.exFaceTextures
      const donorStatus = faceDonor ? faceDonor.failed ? 'error' : donor ? 'ready' : 'loading' : undefined
      const current = s.runtime[slot.id]?.faceTextures
      if (actor !== current?.actor || motion !== current?.motion || donor !== current?.donor || donorStatus !== current?.donorStatus)
        s.updateRuntime(slot.id, { faceTextures: { actor, motion, donor, donorStatus } })
    }
    const actorDepthReaders = []
    this.studioLights.visible = !nativeLit && !storyLit
    for (const item of this.slots.values()) {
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
        const syncMouth = item === entry && slot?.rig.expressionSync !== false && slot?.rig.mixer.face !== 'rest'
        const faceRig = nativeLit && model === faceActor ? slot?.rig : undefined
        const eyeDonor = faceRig?.eyeSource === 'donorC' ? faceDonor?.model
          : faceRig?.eyeSource === 'motionB' && model !== driver ? driver : undefined
        const mouthDonor = faceRig?.mouthSource === 'donorC' ? faceDonor?.model
          : faceRig?.mouthSource === 'motionB' && model !== driver ? driver : undefined
        const autoCue = syncMouth && model !== driver && (!faceRig || faceRig.mouthSource === 'auto')
        model.setExMouth(syncMouth ? mouthTile : null, autoCue ? driver : undefined, eyeDonor, mouthDonor)
      }
    }
    const backdrop = this.captureBackground ?? previewBackground(s)
    const background = this.scene.background, color = this.exLighting.background
    entry?.cinematic?.syncDraws(this.exEffects?.castSurface(entry.cinematic.surface))
    if (effects && color.length && (takingPhoto || backdrop === 'studio'))
      this.scene.background = this.exClear.setRGB(color[0],color[1],color[2],SRGBColorSpace)
    const hiddenActor = entry?.cinematic?.hideActor || this.exEffects?.replacesOriginalActor ? entry?.actor?.root : undefined
    const actorVisible = hiddenActor?.visible
    const projected: Object3D[] = []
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
      const crop = cropRect(s.viewport, s.exportSettings.aspect)
      const time = sampled?.time ?? 0
      const previous = effects && shot && entry && this.exLighting.post.motion
        ? this.previousCutin.sample(shot, Math.max(0,time-1/60), entry.group,crop,s.viewport.width,s.viewport.height)
        : undefined
      const monitor = effects && this.exEffects?.glitchCamera
      const display = monitor && camera && monitor.active(time) ? monitor : undefined
      if (display && camera) {
        display.render(this.renderer, this.scene, camera, crop, s.viewport, time, (source, mask) => {
          this.exEffects!.update(effects, time, source, entry?.group, mask)
          updateHalos(source, mask)
        })
      }
      this.exPost.render(this.renderer, display?.scene ?? this.scene, display?.view ?? camera ?? this.camera, this.exLighting.post,
        cropRect(s.viewport, s.exportSettings.aspect), s.viewport, !!effects,
        !!effects && color.length > 0 && backdrop === 'studio', time, previous, effects, effects && this.exEffects?.group.visible ? this.exEffects.grabPass : undefined,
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
        const visible = (!stageTrack?.parts || !!segment) &&
          activeWindow(stageTrack?.windows ?? slot.cafeWindows, localTime, stageTrack?.exCopyOf ? Infinity : duration)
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
        if (cross && grasping && entry.lastEmbedded !== slot.embedded) entry.props?.setEmbedded(slot.embedded)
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
        engine.sample(
          time,
          entry.clothDt,
          rig,
          loopSlot,
          slot.weapon.attach === 'weaponTrack' ? display : null,
          !!entry.props && cloth,
          segment?.part.clip ?? performers?.[0],
          segment?.time,
        )
        entry.lastPart = segment?.part
        const tile = !rig.expressionSync || rig.mixer.face === 'rest' ? null
          : segment ? mouthCue(segment.part, segment.time) : undefined
        if (stageTrack?.parts && tile !== undefined) applyMouthCue(engine.actorModel, tile)
        follower?.apply(localTime)
        entry.head?.swap?.sample(tile)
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

  /** Freeze the camera and live clock. The returned lease also restores a paused spring pose. */
  beginCapture(background: StageSettings['background']) {
    if (this.capturing || this.disposed) throw new Error('stageUnavailable')
    const s = store.getState()
    this.syncSlots()
    // A donor can change between the last animation frame and the export click.
    this.samplePose(s.timeline.time, 0, false, false)
    const faceDonor = this.slots.get(s.activeId)?.faceDonor
    if (
      (faceDonor && !faceDonor.model && !faceDonor.failed) ||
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
    const finePoses = entries.map((entry) => entry.gpuCloth?.checkpoint())
    const orbitEnabled = this.controls.enabled,
      gizmoEnabled = this.gizmo.enabled
    const width = this.host.clientWidth,
      height = this.host.clientHeight
    this.captureRevision++
    this.captureBackground = background
    this.capturing = true
    cancelAnimationFrame(this.frameId)
    const restore = () => {
      if (!this.capturing || this.disposed) return
      try {
        restorePose()
        entries.forEach((entry, i) => {
          if (!cpuPoses[i] && entry.cpuCloth) {
            entry.cpuCloth.clear()
            entry.lastTime = undefined
          }
          const resume = finePoses[i]
          if (resume) resume()
          else if (entry.gpuCloth) {
            // This solver first appeared during capture. Re-sample the restored pose on the next frame.
            entry.gpuCloth.reset()
            entry.lastTime = undefined
          }
          cpuPoses[i]?.()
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
        this.capturing = false
        this.previous = 0
        if (width !== this.host.clientWidth || height !== this.host.clientHeight) this.resize()
        this.frameId = requestAnimationFrame(this.frame)
        this.renderStage()
      }
    }
    try {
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
    this.captureTime = undefined
    this.captureRemainder = 0
    for (const entry of this.slots.values()) {
      entry.engine?.reset()
      entry.cpuCloth?.clear()
      entry.gpuCloth?.reset()
      entry.lastTime = undefined
    }
    if (startTime !== undefined && store.getState().slots.some((slot) => playbackRig(slot).spring.enabled)) {
      for (let i = 0; i < 15; i++) this.samplePose(startTime, 1 / 60, false, true)
    }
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
    if (startTime !== undefined && store.getState().slots.some((slot) => playbackRig(slot).spring.enabled)) {
      for (let i = 0; i < 30; i++) {
        this.checkCapture(revision)
        await this.samplePose(startTime, 1 / 120, false, true, 'capture')
      }
    }
  }

  async sampleDeterministicAsync(time: number, dt: number) {
    const revision = this.captureRevision
    await this.gpuReady
    this.checkCapture(revision)
    const h = 1 / 120,
      elapsed = Math.max(0, dt)
    const start = this.captureTime ?? time - elapsed
    let remainder = elapsed ? this.captureRemainder || 0 : 0
    let steps = 0
    for (let at = h - remainder; at <= elapsed + 1e-9; at += h) {
      this.checkCapture(revision)
      await this.samplePose(start + (time - start) * Math.min(1, at / elapsed), h, false, true, 'capture')
      steps++
    }
    remainder = Math.max(0, remainder + elapsed - steps * h)
    if (!steps || remainder > 1e-9) {
      this.checkCapture(revision)
      await this.samplePose(time, 0, false, true, 'capture')
    }
    this.captureRemainder = remainder
    this.captureTime = time
    const state = store.getState()
    const slot = state.slots.find(s => s.id === state.activeId)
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
        await Promise.all([...this.slots.values()].flatMap(e => [e.actor?.prepareExMaterials(),e.driver?.prepareExMaterials()]))
    }
    this.checkCapture(revision)
    this.renderStage()
  }

  sampleDeterministic(time: number, dt: number) {
    this.checkCapture(this.captureRevision)
    this.samplePose(time, dt, false, true)
    this.renderStage()
  }
  dispose() {
    this.pickupDrag?.dispose()
    this.anime?.dispose()
    this.restoreCapture?.()
    this.exEffects?.dispose()
    this.haloEffects?.dispose()
    this.storySet?.dispose()
    this.exLighting.dispose()
    this.exPost.dispose()
    this.photoTarget?.dispose()
    this.cutSnapshot?.dispose()
    this.host.ownerDocument.removeEventListener('visibilitychange', this.onVisibilityChange)
    this.stopWatchingGPU?.()
    this.disposed = true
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
