import { fetchExAsset, loadExImage } from '../services/exAssetLoading'
import { jpAssets } from '../services/jpAssets'
import { exDataRoot, exVehicle } from './ExPerformance'
import { applyUnitySampler, type UnityTextureSampler } from './ExUnityTexture'
import { exEffectUniforms } from './ExEffectUniforms'
import textureTransforms from '../data/jpExEffectTextureTransforms.json' with { type: 'json' }
import { exEntranceForShot, isExEntrance } from './ExEntranceAssets'
import { ExDrawOrder, ExOpaqueDrawOrder, exEffectRenderOrder, type OpaqueDrawPair, type ExDrawOrderKeys } from './ExDrawOrder'
import drawOrderFiles from '../data/jpExDrawOrders.json' with { type: 'json' }
import { loadCinematicCast } from './ExCinematicCast'
import {
  BufferGeometry,
  Vector3,
  type Object3D,
  Float32BufferAttribute,
  GLSL3,
  Group,
  Matrix4,
  Quaternion,
  Mesh,
  PerspectiveCamera,
  type OrthographicCamera,
  RawShaderMaterial,
  HalfFloatType,
  MeshDepthMaterial,
  RGBADepthPacking,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Color,
  Texture,
  TextureLoader,
  Vector4,
  DepthTexture,
  UnsignedIntType,
  Vector2,
  WebGLRenderTarget,
  type Material,
  type ShaderMaterial,
  type Scene,
  type WebGLRenderer,
} from 'three'

import { unityPassState, type UnityRenderState } from './ExPassState'
import { ExOffscreen, type OffscreenPack } from './ExOffscreen'
import { characterLights, bindExShadows, exShadowColor, loadExLighting, sampleLight, sampleActorMaterials, type ActorMaterialTrack } from './ExLighting'
import { NativeExStream, type NativeChunk, type NativeTrack } from './NativeExGeometry'
import { useStudioStore } from '../store/useStudioStore'
import effectDepthBias from '../data/jpExEffectDepthBias.json' with { type: 'json' }
import opaqueDrawOrders from '../data/jpExOpaqueDrawOrders.json' with { type: 'json' }
import particleSortingLayerShots from '../data/jpExParticleSortingLayers.json' with { type: 'json' }
import nativeShots from '../data/jpExNative.json' with { type: 'json' }
import cinematicActors from '../data/jpExCinematicActors.json' with { type: 'json' }
import embeddedSkinShots from '../data/jpExEmbeddedSkins.json' with { type: 'json' }
import sceneShots from '../data/jpExSceneMeshes.json' with { type: 'json' }
import rigidMeshFiles from '../data/jpExRigidMeshes.json' with { type: 'json' }
import sceneShadowOff from '../data/jpExSceneShadowOff.json' with { type: 'json' }
import { ExGrabPass } from './ExGrabPass'
import { ExGlitchCamera } from './ExGlitchCamera'
import grabCameras from '../data/jpExGrabCameras.json' with { type: 'json' }
import blockFiles from '../data/jpExEffectMaterialBlocks.json' with { type: 'json' }
import objectMatrixFiles from '../data/jpExObjectMatrices.json' with { type: 'json' }
import { ExEffectMaterialBlocks, type EffectMaterialBlocks } from './ExEffectMaterialBlocks'
import particleShots from '../data/jpExParticles.json' with { type: 'json' }
import haloLayers from '../data/jpExHaloLayers.json' with { type: 'json' }
import measuredHaloOpacity from '../data/jpExHaloResponse.json' with { type: 'json' }

interface Layer {
  clipStart?: number
  clipEnd?: number
  space?: 'donor'
  billboardCenter?: number[]
  order?: number
  name: string
  material: string
  start: number
  life: number
  color: number[]
  rgb: number[][]
  alpha: number[][]
  sampledPositions?: string
  positions: number[]
  uv: number[]
  indices: number[]
  sort: number
}
interface SceneLayer extends Pick<Layer, 'space' | 'name' | 'material' | 'sort' | 'order' | 'positions' | 'uv' | 'indices'> {
  layer: number
  shadowCasting?: number
  vertexColors?: number[]
  uv1?: { values: number[]; width: number }
  uv2?: { values: number[]; width: number }
  scene: {
    fps: number
    camera: boolean
    active: [number, number][]
    matrices: number[][]
    properties: ActorMaterialTrack[]
  }
}
interface EffectPack {
  offscreen?: OffscreenPack
  layers: (Layer | SceneLayer)[]
  materials: Record<
    string,
    UnityRenderState & {
      surface?: {
        color: { r: number; g: number; b: number; a: number }
        metal: number
        smooth: number
        cutoff: number
      }
      shader?: string
      variant?: string[]
      shading?: string
      renderTargets?: Record<string, string>
      program: { vertex: string; fragment: string }
      floats: Record<string, number>
      vectors: Record<string, number[]>
      textures: Record<string, string>

    }
  >
  textures: Record<
    string,
    UnityTextureSampler & { source?: string; file?: string }
  >
}
const haloCameraMasks: Record<string, number> = haloLayers.cameras
const haloEmitterLayers: Record<string, Record<string, number>> = haloLayers.actors
const haloPackId = /^halo-(\d+)-(.+)$/
const haloOpacity: Record<string, Record<string, number>> = measuredHaloOpacity
const available = new Set(particleShots)
const embeddedSkins = new Set(embeddedSkinShots)
const sceneAvailable = new Set(sceneShots)
const rigidMeshes: Readonly<Record<string, string>> = rigidMeshFiles
const nativeAvailable = new Set(nativeShots)
const haloActors = new Map([
  ['Tsurugi_Original', '10013'], ['CH0060', '16005'],
  ['CH0069', '10059'], ['CH0294', '10122'],
])
type HaloMount = { actor: string; node: Object3D }
const mounts = new WeakMap<Object3D, HaloMount | null>()

export function exActorHalo(shot?: string, root?: Object3D) {
  if (!shot || !root || !nativeAvailable.has(shot)) return
  if (!mounts.has(root)) {
    let mount: HaloMount | null = null
    root.traverse(node => {
      const actor = haloActors.get(node.userData.name ?? node.name)
      const halo = actor && node.children.find(child => (child.userData.name ?? child.name) === 'HaloRoot')
      if (actor && halo) mount = { actor, node: halo }
    })
    mounts.set(root, mount)
  }
  const found = mounts.get(root)
  if (found) return { id: 'halo-' + found.actor + '-' + shot, node: found.node }
}

function isNativePack(id: string) {
  const halo = haloPackId.exec(id)
  return isExEntrance(id) || nativeAvailable.has(halo?.[2] ?? id)
}

export function hasExLayers(id: string) {
  return isNativePack(id) || available.has(id) || id === exVehicle.id
}

interface LoadedPack {
  drawOrder?: ExDrawOrderKeys
  materialBlocks?: EffectMaterialBlocks
  objectMatrices?: Record<string, number[][]>
  native?: {
    geometry: NativeExStream
    tracks: NativeTrack[]
    fps: number
    mount?: Float32Array
    supplements: { geometry: NativeExStream; tracks: NativeTrack[] }[]
  }
  pack: EffectPack
  textures: Map<string, Texture>
}
async function fetchEffectJson<T>(url: string): Promise<T> {
  const response = await fetchExAsset(url)
  if (!response.ok) throw new Error('effectLoadFailed')
  return response.json()
}

async function loadEffectPack(id: string, base: string) {
  const files = [
    ...(id === exVehicle.id ? ['scene.json'] : []),
    ...(isNativePack(id) ? [id + '-native.json'] : []),
    ...(embeddedSkins.has(id) ? [id + '-embedded-native.json'] : []),
    ...(sceneAvailable.has(id) ? [id + '-scene.json'] : []),
    ...(available.has(id) && !isNativePack(id) ? [id + '-particles.json'] : []),
  ]
  const pack: EffectPack = { layers: [], materials: {}, textures: {} }
  let native: LoadedPack['native']
  const loadPart = async (file: string) => [file, await fetchEffectJson<EffectPack>(base + file)] as const
  const parts = await Promise.all(files.map(loadPart))
  for (const [file, part] of parts) {
    if (file.endsWith('-native.json')) {
      const baked = part as unknown as Omit<EffectPack, 'layers'> & {
        fps: number
        tracks: NativeTrack[]
        rigidMeshes?: string
        sharedMaterials?: string
        mount?: string
        chunks?: NativeChunk[]
        file: string
      }
      const geometry = new NativeExStream(
        baked.chunks ?? [{ file: baked.file, start: 0, end: Infinity }],
        base,
      )
      const [mount, shared] = await Promise.all([
        baked.mount ? fetchExAsset(base + baked.mount).then(async response => {
          if (!response.ok) throw new Error('effectLoadFailed')
          const poses = new Float32Array(await response.arrayBuffer())
          if (poses.length !== (baked.chunks?.at(-1)?.end ?? 0) * 10) throw new Error('invalidHaloMount')
          return poses
        }) : undefined,
        baked.sharedMaterials ? fetchEffectJson<Pick<EffectPack, 'materials' | 'textures'>>(base + baked.sharedMaterials) : undefined,
        geometry.prepare(0),
      ])
      if (shared) {
        Object.assign(pack.materials, shared.materials)
        Object.assign(pack.textures, shared.textures)
      }
      if (file !== id + '-native.json') {
        if (!native || native.fps !== baked.fps) throw new Error('invalidEmbeddedShot')
        native.supplements.push({ geometry, tracks: baked.tracks })
      } else {
        native = { geometry, tracks: baked.tracks, fps: baked.fps, mount, supplements: [] }
        pack.offscreen = baked.offscreen
        const supplement = baked.rigidMeshes ?? rigidMeshes[id]
        if (supplement) parts.push(await loadPart(supplement))
      }
    } else {
      pack.layers.push(...part.layers)
    }
    Object.assign(pack.materials, part.materials)
    Object.assign(pack.textures, part.textures)
  }
  return { pack, native }
}

const cache = new Map<string, LoadedPack>()
const requests = new Map<string, Promise<void>>()
export async function loadExLayers(id: string) {
  if (cache.has(id)) return
  const pending = requests.get(id)
  if (pending) return pending
  const job = (async () => {
    if (!hasExLayers(id)) throw new Error('unknownEX')
    const base = id === exVehicle.id ? exDataRoot + 'vehicle/' : jpAssets.camera
    const entrance = exEntranceForShot(id)
    const orderFile = (drawOrderFiles as Record<string,string>)[id]
    const blockFile = (blockFiles as Record<string,string>)[id]
    const objectMatrixFile = (objectMatrixFiles as Record<string, string>)[id]
    const [{ pack, native }, drawOrder, materialBlocks, objectMatrices] = await Promise.all([
      loadEffectPack(id, base),
      orderFile ? fetchEffectJson<ExDrawOrderKeys>(base + orderFile) : undefined,
      blockFile ? fetchEffectJson<EffectMaterialBlocks>(base + blockFile) : undefined,
      objectMatrixFile ? fetchEffectJson<Record<string, number[][]>>(base + objectMatrixFile) : undefined,
      !id.startsWith('halo-') && !isExEntrance(id) && loadExLighting(id),
      loadCinematicCast(id, base),
      entrance && loadExLayers(entrance).then(() => prepareExEffectFrame(entrance, 0)),
    ])
    const textureLoader = new TextureLoader()
    const textures = new Map<string, Texture>()
    try {
      // Network latency per texture otherwise adds up across more than a hundred
      // images in one shot. Keep six decodes in flight and dispose the batch on failure.
      const sources = Object.entries(pack.textures)
      const queue = sources.values()
      const controller = new AbortController()
      const load = async () => {
        try {
          for (const [key, source] of queue) {
            controller.signal.throwIfAborted()
            const texture = await loadExImage(textureLoader, source.source ?? base + source.file, controller.signal)
            textures.set(key, texture)
            await applyUnitySampler(texture, source, base, controller.signal)
          }
        } catch (error) {
          controller.abort(error)
          throw error
        }
      }
      const settled = await Promise.allSettled(Array.from({ length: Math.min(6, sources.length) }, load))
      const failed = settled.find(result => result.status === 'rejected')
      if (failed) throw failed.reason
      const pinned = new Set(useStudioStore.getState().slots.map((slot) => slot.exEffects))
      pinned.add(id)
      for (const [key, entry] of cache) {
        if (isExEntrance(key) || isExEntrance(id)) continue
        if (key.startsWith('halo-') !== id.startsWith('halo-') || pinned.has(key)) continue
        // Keep recently used cast packs when switching actors or finishing overlapping loads.
        if (key.startsWith('halo-') && [...cache.keys()].filter(k => k.startsWith('halo-')).length < 4) continue
        for (const tex of entry.textures.values()) tex.dispose()
        cache.delete(key)
      }
      cache.set(id, { pack, textures, native, drawOrder, materialBlocks, objectMatrices })
    } catch (error) {
      for (const texture of textures.values()) texture.dispose()
      throw error
    }
  })().finally(() => requests.delete(id))
  requests.set(id, job)
  return job
}

const retryAfter = new Map<string, number>()
export function requestExEffectPreview(id: string) {
  if (cache.has(id)) return true
  if (!requests.has(id) && Date.now() >= (retryAfter.get(id) ?? 0)) {
    void loadExLayers(id).then(() => retryAfter.delete(id)).catch(() => {
      retryAfter.set(id, Date.now() + 2000)
    })
  }
  return false
}

export function prepareExEffectFrame(id: string | undefined, time: number) {
  const native = id && cache.get(id)?.native
  if (native) {
    const frame = Math.round(time * native.fps)
    return Promise.all([native.geometry.prepare(frame), ...native.supplements.map(s => s.geometry.prepare(frame))])
  }
}

function sample(keys: number[][], component: number, age: number) {
  const next = keys.findIndex((k) => k[0] >= age)
  if (next < 0) return keys[keys.length - 1][component]
  if (!next) return keys[0][component]
  const a = keys[next - 1],
    b = keys[next]
  return a[component] + (b[component] - a[component]) * ((age - a[0]) / (b[0] - a[0]))
}

/** ActivationTrack enables FxRenderTexture six 60 Hz frames before the photo prefab starts. */
export const azusaPhoto = {
  shot: 'jp-10021-0', shutter: 3.7, display: 3.8, mask: 16786176,
  material: 'cab-17012cfb5f4173ca5c6563bebea54cee:-502121689011202292',
  paperAspect: 1.6699999570846558,
}

// Mine's stage capture froze Mari's HaloRoot. These face vertices are weighted
// to her head, and the reference positions use the baked halo's neutral space.
const mariHeadVertices = [7551, 7638, 7648] as const
function mariHeadBasis(origin: Vector3, x: Vector3, y: Vector3, target: Matrix4) {
  x.sub(origin)
  y.sub(origin)
  return target.makeBasis(x, y, new Vector3().crossVectors(x, y).normalize()).setPosition(origin)
}
const mariHaloToHead = mariHeadBasis(
  new Vector3(-0.0013462, 0.8885205, 0.1104745),
  new Vector3(-0.0012675, 0.6778462, -0.021105),
  new Vector3(-0.0012573, 0.6456946, 0.0923206),
  new Matrix4(),
).invert()

export class ExEffects {
  readonly group = new Group()
  showOriginalActor = true
  showOriginalHalo = true
  showBackground = true
  showParticles = true
  readonly hiddenSeats = new Set<number>()
  private shot?: string
  private mainMask?: number
  private readonly depthReaders: Mesh<BufferGeometry, RawShaderMaterial>[] = []
  private readonly bufferSize = new Vector2()
  private depthTarget?: WebGLRenderTarget
  private readonly nativeOrder = new ExDrawOrder()
  private readonly opaqueOrder = new ExOpaqueDrawOrder()
  private nativeMeshes: Mesh<BufferGeometry, RawShaderMaterial>[] = []
  private nativeGeometries: BufferGeometry[] = []
  private supplementGeometries: BufferGeometry[][] = []
  private sceneMeshes = new Map<Mesh, Mesh<BufferGeometry, MeshLambertMaterial | MeshStandardMaterial>>()
  private readonly cinematicActorMeshes: Mesh[] = []
  private readonly castSurfaces = new Map<string, Mesh<BufferGeometry, RawShaderMaterial>>()
  castSurface(key?: string) {
    return key ? this.castSurfaces.get(key) : undefined
  }
  get replacesOriginalActor() {
    return this.showOriginalActor && this.group.visible && this.cinematicActorMeshes.some(mesh => mesh.visible)
  }
  private nativeActors = new Set<Mesh>()
  private fragmentMatrices = new Map<Mesh, number[][]>()
  private readonly fragmentToWorld = new Matrix4()
  private readonly donorToWorld = new Matrix4()
  private readonly worldToDonor = new Matrix4()
  private readonly vp = new Matrix4()
  private photoMaterial?: RawShaderMaterial
  private optics?: ExOffscreen
  private readonly embedded: {
    source: SceneLayer
    mesh: Mesh<BufferGeometry, RawShaderMaterial>
    defaults: Map<string, number | Vector4>
  }[] = []
  private readonly sceneMatrix: number[] = []
  private nativeFrame = -1
  private draws: {
    source: Layer
    mesh: Mesh<BufferGeometry, RawShaderMaterial>
    colors: Float32BufferAttribute
    frames?: Float32Array
  }[] = []
  private readonly unityView = new Matrix4().makeScale(1, 1, -1)
  private readonly projection = new Matrix4()
  private readonly worldView = new Matrix4()
  glitchCamera?: ExGlitchCamera
  grabPass?: ExGrabPass
  private readonly materialBlocks = new ExEffectMaterialBlocks()
  private readonly worldProjection = new Matrix4()
  private mariFace?: BufferGeometry
  private mariHalo?: Mesh<BufferGeometry, RawShaderMaterial>
  private readonly mariHaloProjection = new Matrix4()
  private readonly mariHeadPoints = [new Vector3(), new Vector3(), new Vector3()] as const
  private readonly sampledMount = new Matrix4()
  private readonly mountPosition = new Vector3()
  private readonly mountRotation = new Quaternion()
  private readonly mountScale = new Vector3()
  private readonly mirrorX = new Matrix4().makeScale(-1, 1, 1)
  private readonly billboardProjection = new Matrix4()
  private readonly offset = new Vector3()
  private readonly center = new Vector3()

  private bind(id: string, { pack, textures, native, materialBlocks, objectMatrices }: LoadedPack) {
    this.dispose()
    this.shot = id
    const halo = haloPackId.exec(id)
    const actorLayers = halo && haloEmitterLayers[halo[1]]
    this.mainMask = pack.offscreen?.mainMask ?? haloCameraMasks[halo?.[2] ?? id]
    if (pack.offscreen) this.optics = new ExOffscreen(pack.offscreen)
    const supplementTracks = new Map<NativeTrack, BufferGeometry[]>()
    this.supplementGeometries = (native?.supplements ?? []).map(({ tracks }) => {
      const geometries: BufferGeometry[] = []
      for (const track of tracks) supplementTracks.set(track, geometries)
      return geometries
    })
    const cinematicBody = new Set((cinematicActors as Record<string, string[]>)[id])
    // Previously baked geometry omits the renderer's ShadowCastingMode.
    const nonCasters = new Set((sceneShadowOff as Record<string, string[]>)[id])
    const layered = particleSortingLayerShots.includes(id)
    const depthBias = (effectDepthBias as Record<string, Record<string, number[]>>)[id]
    for (const layer of [...pack.layers, ...(native?.tracks ?? []), ...supplementTracks.keys()]) {
      const source = pack.materials[layer.material]
      const shadowCasting = 'shadowCasting' in layer ? layer.shadowCasting : undefined
      const castsShadows = shadowCasting === undefined ? !nonCasters.has(layer.name) : shadowCasting !== 0
      const geometry = new BufferGeometry()
      let colors: Float32BufferAttribute | undefined
      if ('positions' in layer) {
        const vertices = new Float32BufferAttribute(layer.positions, 3)
        geometry.setAttribute('position', vertices)
        geometry.setAttribute('in_POSITION0', vertices)
        geometry.setAttribute('in_TEXCOORD0', new Float32BufferAttribute(layer.uv, 2))
        const unused = new Float32BufferAttribute(new Float32Array(vertices.count * 4), 4)
        geometry.setAttribute('in_TEXCOORD1', unused)
        geometry.setAttribute('in_TEXCOORD2', unused)
        colors = new Float32BufferAttribute(new Float32Array(vertices.count * 4), 4)
        geometry.setAttribute('in_COLOR0', colors)
        if ('scene' in layer) {
          // A Unity MeshRenderer repeats the previous UV stream when a higher channel is absent.
          const uv0 = geometry.getAttribute('in_TEXCOORD0')
          const uv1 = layer.uv1 ? new Float32BufferAttribute(layer.uv1.values, layer.uv1.width) : uv0
          const uv2 = layer.uv2 ? new Float32BufferAttribute(layer.uv2.values, layer.uv2.width) : uv1
          geometry.setAttribute('in_TEXCOORD1', uv1)
          geometry.setAttribute('in_TEXCOORD2', uv2)
          colors.array.fill(1)
          if (layer.vertexColors) colors.array.set(layer.vertexColors)
          const indices = layer.indices.slice()
          // Unity mesh triangles face clockwise in the authored camera projection.
          for (let i = 0; i < indices.length; i += 3) [indices[i+1], indices[i+2]] = [indices[i+2], indices[i+1]]
          geometry.setIndex(indices)
        } else geometry.setIndex(layer.indices)
      }
      const transforms = (textureTransforms as Record<string, Record<string, number[]>>)[layer.material]
      const uniforms = exEffectUniforms(source, transforms)
      // A measured opacity belongs to the emitter in this cast and shot. The material is shared by other skills.
      const opacity = haloOpacity[id]?.[layer.name]
      if (opacity !== undefined && uniforms._Color) uniforms._Color.value.w *= opacity
      for (const [key, texture] of Object.entries(source.textures))
        uniforms[key] = { value: textures.get(texture) }
      for (const [key, name] of Object.entries(source.renderTargets ?? {}))
        uniforms[key] = { value: this.optics?.texture(name) }
      uniforms.hlslcc_mtx4x4unity_ObjectToWorld = { value: new Float32Array(new Matrix4().elements) }
      uniforms.hlslcc_mtx4x4unity_MatrixVP = { value: new Float32Array(16) }
      uniforms._Time = { value: new Vector4() }
      uniforms._TimeParameters = { value: new Vector4() }
      uniforms._ProjectionParams = { value: new Vector4() }
      if (
        source.shading === 'scene-forward' || source.shading === 'character' ||
        /\bhlslcc_mtx4x4unity_WorldToObject\[/.test(source.program.vertex)
      ) {
        Object.assign(uniforms, characterLights)
        if (source.shading === 'scene-forward') {
          uniforms._SubtractiveShadowColor = { value: new Vector4(exShadowColor.r, exShadowColor.g, exShadowColor.b, 1) }
          uniforms._ShadowCoordModifier = { value: new Vector4(0, 0, 0, 0) }
          uniforms.unity_SpecCube0 = { value: null }
          uniforms.unity_SpecCube0_HDR = { value: new Vector4(1, 1, 0, 0) }
        }
        uniforms._WorldSpaceCameraPos = { value: new Vector3() }
        uniforms.hlslcc_mtx4x4unity_WorldToObject = { value: new Float32Array(16) }
        uniforms._GlobalMipBias = { value: new Vector2(0, 1) }
      }
      uniforms._GlobalMipBias ??= { value: new Vector2(0, 1) }
      if (/\bhlslcc_mtx4x4unity_MatrixV\[/.test(source.program.vertex))
        uniforms.hlslcc_mtx4x4unity_MatrixV = { value: new Float32Array(16) }
      const grabOnly = source.shader === 'DSFX/FX_SHADER_GrabPassDistortion'
      if (grabOnly) {
        uniforms._GrabPassTexture = { value: null }
        uniforms._ScaledScreenParams = { value: new Vector4() }
      }
      if (source.program.fragment.includes('_CameraOpaqueTexture')) {
        uniforms._CameraOpaqueTexture = { value: null }
        uniforms._CameraOpaqueTexture_TexelSize = { value: new Vector4() }
      }
      if (source.program.fragment.includes('_CameraDepthTexture')) {
        uniforms._CameraDepthTexture = { value: null }
        uniforms._CameraDepthTexture_TexelSize = { value: new Vector4() }
        uniforms._ZBufferParams = { value: new Vector4() }
        uniforms._RTHandleScale = { value: new Vector4(1, 1, 1, 1) }
      }
      // Sampled geometry vertices already include the Unity renderer transform.
      // The fragment program still needs the original object space for face and hair lighting.
      const basis = objectMatrices?.[layer.name]
      let fragmentShader = source.program.fragment
      const usesBasis = basis && /hlslcc_mtx4x4unity_(?:WorldToObject|ObjectToWorld)\[/.test(fragmentShader.slice(fragmentShader.indexOf('void main')))
      if (usesBasis) {
        fragmentShader = fragmentShader.replaceAll('hlslcc_mtx4x4unity_WorldToObject', 'exFragmentWorldToObject')
          .replaceAll('hlslcc_mtx4x4unity_ObjectToWorld', 'exFragmentObjectToWorld')
        uniforms.exFragmentWorldToObject = { value: new Float32Array(16) }
        uniforms.exFragmentObjectToWorld = { value: new Float32Array(16) }
      }
      const material = new RawShaderMaterial({
        name: source.shader,
        glslVersion: GLSL3,
        vertexShader: source.program.vertex,
        fragmentShader,
        uniforms,
        ...unityPassState(source),
      })
      if (id === azusaPhoto.shot && layer.material === azusaPhoto.material) this.photoMaterial = material
      Object.assign(material.defaultAttributeValues, {
        in_COLOR0: [1, 1, 1, 1],
        in_TEXCOORD0: [0, 0, 0, 0], in_TEXCOORD1: [0, 0, 0, 0],
        in_TEXCOORD2: [0, 0, 0, 0], in_TEXCOORD3: [0, 0, 0, 0],
      })
      const mesh = new Mesh(geometry, material)
      if (usesBasis) this.fragmentMatrices.set(mesh, basis)
      const actorLayer = actorLayers?.[layer.name]
      // The cut-in player moves the Unit layer (9) to ExSkillCutScene (24).
      // Default-layer particle children keep their own layer when the unit moves.
      mesh.userData.exLayer = actorLayer === 9 ? 24 : actorLayer ?? ('layer' in layer ? layer.layer : undefined)
      const cinematicActor = 'cinematicActor' in layer && layer.cinematicActor
      if (cinematicActor === 'primary') this.cinematicActorMeshes.push(mesh)
      // The baked glow follows Shimiko's eye geometry and spills onto a replacement's cheek.
      const shimikoEyeGlow = id === 'jp-10155-0' &&
        /\/FX_CH0327_EX01_Motion_C02_Xtra_eye[LR]\[\d+\]\/eye_glow_always\[\d+\]$/i.test(layer.name)
      mesh.userData.exSourceActor = !!cinematicActor || cinematicBody.has(layer.name) || shimikoEyeGlow
      // Unity cut-ins can animate the performer's halo in the shot itself. Other
      // performers and scenery have their own nested halo roots in the same pack.
      mesh.userData.exSourceHalo = /^\/HaloRoot(?:\[\d+\])?\//.test(layer.name)
      // Some cut-ins store the background, props and baked partner in the particle pack.
      const actor = mesh.userData.exSourceActor || mesh.userData.exSourceHalo || layer.name.includes('/HaloRoot[')
      mesh.userData.exBackground = !actor && (source.shading?.startsWith('scene-') ||
        /(?:^|[/_])(?:bg|background)(?=[/_\d\[\] -]|$)/i.test(layer.name))
      mesh.userData.exParticle = !actor && !mesh.userData.exBackground && !source.renderTargets &&
        !layer.name.endsWith('/@Mesh') && source.shading !== 'character'
      if (cinematicBody.has(layer.name)) {
        mesh.userData.exRenderState = source
        this.castSurfaces.set(layer.material, mesh)
      }
      mesh.userData.exDisplay = !!source.renderTargets
      if (uniforms.hlslcc_mtx4x4unity_WorldToObject) this.nativeActors.add(mesh)
      if (uniforms._CameraDepthTexture || uniforms._CameraOpaqueTexture) this.depthReaders.push(mesh)
      if (source.program.fragment.includes('sampler2DShadow hlslcc_zcmp_MainLightShadowmapTexture'))
        bindExShadows(material)
      if (source.shading === 'scene-forward') {
        mesh.userData.exForward = true
        mesh.matrixAutoUpdate = false
        mesh.castShadow = castsShadows && !!source.depthWrite && source.shader !== 'Universal Render Pipeline/Particles/Simple Lit'
        mesh.receiveShadow = true
        if (mesh.castShadow && source.variant?.includes('_ENV_CUTOUT_MODE')) {
          mesh.customDepthMaterial = new MeshDepthMaterial({
            depthPacking: RGBADepthPacking,
            map: textures.get(source.textures._MainTex),
            alphaTest: source.floats._Cutoff ?? 0.5,
            side: material.side,
          })
        }
      }
      if (source.surface) {
        const surface = source.surface,
          tint = surface.color
        const options = {
          map: textures.get(source.textures._MainTex) ?? null,
          color: new Color(tint.r, tint.g, tint.b),
          opacity: tint.a,
          side: material.side,
          transparent: material.transparent,
          depthWrite: material.depthWrite,
          alphaTest: surface.cutoff,
        }
        const mat =
          source.shading === 'particle-lit'
            ? new MeshLambertMaterial({ ...options, vertexColors: true })
            : new MeshStandardMaterial({
                ...options,
                metalness: surface.metal,
                roughness: 1 - surface.smooth,
              })
        const obj = new Mesh(geometry, mat)
        obj.frustumCulled = false
        obj.matrixAutoUpdate = false
        obj.castShadow = castsShadows
        obj.receiveShadow = true
        obj.userData.exLayer = mesh.userData.exLayer
        this.sceneMeshes.set(mesh, obj)
        this.group.add(obj)
      }
      if (source.shading === 'scene-albedo') {
        const mat = new MeshLambertMaterial({
          map: textures.get(source.textures._MainTex),
          alphaTest: Math.max(0, source.floats.exCutoff ?? 0),
          side: material.side,
          depthWrite: material.depthWrite,
          transparent: material.transparent,
          toneMapped: false,
        })
        const st = source.vectors._MainTex_ST ?? [1, 1, 0, 0]
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.exST = { value: new Vector4().fromArray(st) }
          shader.uniforms.exLightTone = characterLights._MxCharLightTone
          shader.uniforms.exShadowTint = { value: exShadowColor }
          shader.vertexShader =
            'uniform vec4 exST;\n' +
            shader.vertexShader.replace(
              '#include <uv_vertex>',
              '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = uv*exST.xy+exST.zw;\n#endif',
            )
          shader.fragmentShader =
            'uniform vec3 exLightTone, exShadowTint;\n' +
            shader.fragmentShader
              .replace(
                '#include <shadowmap_pars_fragment>',
                '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>',
              )
              .replace(
                '#include <opaque_fragment>',
                'outgoingLight=diffuseColor.rgb*exLightTone*mix(exShadowTint,vec3(1.),getShadowMask());\n#include <opaque_fragment>',
              )
        }
        const surface = new Mesh(geometry, mat)
        surface.userData.exLayer = mesh.userData.exLayer
        surface.frustumCulled = false
        surface.matrixAutoUpdate = false
        surface.castShadow = castsShadows
        surface.receiveShadow = true
        this.sceneMeshes.set(mesh, surface)
        this.group.add(surface)
      }
      mesh.name = layer.name
      mesh.frustumCulled = false
      if (isExEntrance(id)) material.depthTest = false
      mesh.renderOrder = exEffectRenderOrder(source.renderQueue ?? 3000, layer.order ?? 0, layer.sort, layered)
      if (material === this.photoMaterial) {
        // The original GPU draws this queue-4000 photo after the queue-3000 paper
        // in sortingOrder 0 and before the flash and filters in sortingOrder 1.
        mesh.renderOrder = exEffectRenderOrder(3000, (layer.order ?? 0) + 0.5, 0, true)
      }
      if (grabOnly) {
        // StandardRenderer never submits this shader's sole LightMode pass.
        mesh.layers.disableAll()
        if (grabCameras.includes(id)) (this.grabPass ??= new ExGrabPass()).bind(mesh)
      }
      this.group.add(mesh)
      const surface = this.sceneMeshes.get(mesh)
      if (shadowCasting === 3) {
        // Unity ShadowsOnly uses this geometry in the light pass. It writes
        // neither color nor camera depth in the regular scene and offscreen cameras.
        const shadow = surface ?? mesh
        shadow.material.colorWrite = false
        shadow.material.depthWrite = false
        shadow.material.stencilWrite = false
        shadow.material.shadowSide = shadow.material.side
        shadow.matrixAutoUpdate = false
        shadow.castShadow = true
        mesh.userData.exShadowOnly = true
      }
      const offset = depthBias?.[layer.material]
      if (offset) {
        for (const pass of surface ? [material, surface.material] : [material]) {
          pass.polygonOffset = true
          pass.polygonOffsetFactor = offset[0]
          pass.polygonOffsetUnits = offset[1]
        }
      }
      if (surface) {
        surface.name = mesh.name
        surface.renderOrder = mesh.renderOrder
      }
      if (!('positions' in layer)) {
        if (id === 'jp-16016-0' && source.shader === 'MX/C-Face' && layer.name.endsWith('/CH0273[3]/CH0273_Body[0]/@Mesh'))
          this.mariFace = geometry
        if (id === 'jp-16016-0' && layer.name.endsWith('/CH0273[3]/HaloRoot[3]/Mari_Original_Halo[0]/@Mesh'))
          this.mariHalo = mesh
        this.materialBlocks.bind(materialBlocks?.[layer.name], material.uniforms)
        // Three changes the GL front face for these meshes' mirrored matrixWorld.
        // The raw Unity triangle list is clockwise in its original mesh space.
        geometry.userData.unityClockwise = !!mesh.userData.exForward || !!mesh.userData.exShadowOnly || !!surface
        this.nativeMeshes.push(mesh)
        const group = supplementTracks.get(layer) ?? this.nativeGeometries
        group.push(geometry)
        continue
      }
      if ('scene' in layer) {
        const defaults = new Map<string, number | Vector4>()
        for (const { property } of layer.scene.properties) {
          const value = uniforms[property]?.value
          if (typeof value === 'number') defaults.set(property, value)
          if (value instanceof Vector4) defaults.set(property, value.clone())
        }
        if ((id === '10013' || id === '16005') && source.shader === 'DSFX/FX_SHADER_Glitch_Tex' &&
          layer.name.endsWith('/Camera/glitch')) {
          this.glitchCamera = new ExGlitchCamera(id, layer.scene, material, geometry)
        }
        this.embedded.push({ source: layer, mesh, defaults })
        continue
      }
      const frames = layer.sampledPositions
        ? new Float32Array(Uint8Array.from(atob(layer.sampledPositions), (c) => c.charCodeAt(0)).buffer)
        : undefined
      this.draws.push({ source: layer, mesh, colors: colors!, frames })
    }
    this.opaqueOrder.bind((opaqueDrawOrders as Record<string, OpaqueDrawPair[]>)[id], this.nativeMeshes)
  }

  update(
    id: string | undefined,
    time: number,
    camera?: PerspectiveCamera | OrthographicCamera,
    donor?: Object3D,
    mask?: number,
  ) {
    const loaded = id && cache.get(id)
    this.group.visible = !!loaded && !!camera
    if (!id || !loaded || !camera) return
    if (this.shot !== id) this.bind(id, loaded)
    this.projection.multiplyMatrices(camera.projectionMatrix, this.unityView)
    if (donor) {
      camera.updateMatrixWorld()
      donor.updateWorldMatrix(true, false)
      this.donorToWorld.copy(donor.matrixWorld)
      const mount = loaded.native?.mount
      if (mount && loaded.native) {
        const offset = 10 * Math.min(mount.length / 10 - 1, Math.max(0, Math.round(time * loaded.native.fps)))
        this.sampledMount.compose(this.mountPosition.fromArray(mount, offset),
          this.mountRotation.fromArray(mount, offset + 3), this.mountScale.fromArray(mount, offset + 7))
        if (Math.abs(this.sampledMount.determinant()) < 1e-12 || Math.abs(donor.matrixWorld.determinant()) < 1e-12) {
          this.group.visible = false
          return
        }
        this.donorToWorld.multiply(this.sampledMount.invert())
      }
      this.donorToWorld.multiply(this.mirrorX)
      this.worldToDonor.copy(this.donorToWorld).invert()
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      this.worldView.multiplyMatrices(camera.matrixWorldInverse, this.donorToWorld)
      this.worldProjection.multiplyMatrices(camera.projectionMatrix, this.worldView)
    }
    if (loaded.native) {
      const { geometry, fps, tracks } = loaded.native
      const frame = Math.round(time * fps)
      if (frame !== this.nativeFrame) {
        let ready = geometry.apply(frame, this.nativeGeometries, tracks)
        for (const [i, stream] of loaded.native.supplements.entries()) {
          if (!stream.geometry.apply(frame, this.supplementGeometries[i], stream.tracks)) ready = false
        }
        if (ready) {
          this.materialBlocks.sample(frame)
          this.nativeFrame = frame
        }
        else {
          this.group.visible = false
          return false
        }
      }
      const layerMask = mask ?? this.mainMask
      const mariFace = this.mariFace?.drawRange.count ? this.mariFace.getAttribute('position') : undefined
      if (mariFace && this.mariHalo?.geometry.drawRange.count) {
        this.mariHeadPoints.forEach((point, i) => point.fromBufferAttribute(mariFace, mariHeadVertices[i]))
        mariHeadBasis(...this.mariHeadPoints, this.mariHaloProjection)
          .multiply(mariHaloToHead).premultiply(this.worldProjection)
      }
      for (const [ordinal, mesh] of this.nativeMeshes.entries()) {
        mesh.visible =
          !!donor && this.layerVisible(mesh) && !this.hiddenSeats.has(ordinal) && (this.showOriginalActor || !mesh.userData.exSourceActor) &&
          (this.showOriginalHalo || !mesh.userData.exSourceHalo) &&
          (mesh !== this.mariHalo || !!mariFace) &&
          mesh.geometry.drawRange.count > 0 &&
          (layerMask === undefined ||
            mesh.userData.exLayer === undefined ||
            !!((1 << mesh.userData.exLayer) & layerMask))
        if (mesh.userData.exForward || mesh.userData.exShadowOnly) {
          mesh.matrix.copy(this.donorToWorld)
          mesh.matrixWorldNeedsUpdate = true
        }
        const uniforms = mesh.material.uniforms
        const surface = this.sceneMeshes.get(mesh)
        if (surface) {
          surface.visible = mesh.visible
          surface.matrix.copy(this.donorToWorld)
          surface.matrixWorldNeedsUpdate = true
          mesh.visible = false
          continue
        }
        if (this.nativeActors.has(mesh)) {
          uniforms.hlslcc_mtx4x4unity_MatrixVP.value.set(this.vp.elements)
          uniforms.hlslcc_mtx4x4unity_ObjectToWorld.value.set(this.donorToWorld.elements)
          uniforms.hlslcc_mtx4x4unity_WorldToObject.value.set(this.worldToDonor.elements)
          const basis = this.fragmentMatrices.get(mesh)
          if (basis) {
            sampleLight(basis, frame, this.sceneMatrix)
            this.fragmentToWorld.fromArray(this.sceneMatrix).premultiply(this.donorToWorld)
            uniforms.exFragmentObjectToWorld.value.set(this.fragmentToWorld.elements)
            uniforms.exFragmentWorldToObject.value.set(this.fragmentToWorld.invert().elements)
          }
          camera.getWorldPosition(uniforms._WorldSpaceCameraPos.value)
        } else {
          const projection = mesh === this.mariHalo && mariFace ? this.mariHaloProjection : this.worldProjection
          uniforms.hlslcc_mtx4x4unity_MatrixVP.value.set(projection.elements)
        }
        uniforms._Time.value.set(time / 20, time, 2 * time, 3 * time)
        uniforms._TimeParameters.value.set(time, Math.sin(time), Math.cos(time), 0)
        if (uniforms.hlslcc_mtx4x4unity_MatrixV)
          uniforms.hlslcc_mtx4x4unity_MatrixV.value.set(camera.matrixWorldInverse.elements)
        uniforms._ProjectionParams.value.set(1, camera.near, camera.far, 1 / camera.far)
      }
    }
    this.opaqueOrder.apply(this.nativeFrame, mask === undefined)
    if (loaded.drawOrder) {
      if (mask === undefined) this.nativeOrder.apply(loaded.drawOrder, this.nativeFrame, camera, this.nativeMeshes)
      else this.nativeOrder.clear()
    }
    for (const { source, mesh, defaults } of this.embedded) {
      const track = source.scene
      const frame = Math.max(0, time * track.fps)
      const layerMask = mask ?? this.optics?.data.mainMask
      mesh.visible = !!donor && this.layerVisible(mesh) && (layerMask === undefined || !!(layerMask & (1 << source.layer))) &&
        track.active.some(([start, end]) => frame >= start - 1e-5 && frame < end - 1e-5)
      if (!mesh.visible) continue
      const u = mesh.material.uniforms
      sampleLight(track.matrices, frame, this.sceneMatrix)
      u.hlslcc_mtx4x4unity_ObjectToWorld.value.set(this.sceneMatrix)
      u.hlslcc_mtx4x4unity_MatrixVP.value.set((track.camera ? this.projection : this.worldProjection).elements)
      for (const [name, base] of defaults) {
        if (typeof base === 'number') u[name].value = base
        else u[name].value.copy(base)
      }
      for (const { property, value, channel } of sampleActorMaterials(track.properties, frame)) {
        if (!defaults.has(property)) continue
        if (channel === undefined) u[property].value = value[0]
        else u[property].value.setComponent(channel, value[0])
      }
      u._Time.value.set(time / 20, time, 2 * time, 3 * time)
      u._TimeParameters.value.set(time, Math.sin(time), Math.cos(time), 0)
      u._ProjectionParams.value.set(1, camera.near, camera.far, 1 / camera.far)
    }
    for (const { source, mesh, colors, frames } of this.draws) {
      const age = (time - source.start) / source.life
      mesh.visible =
        this.layerVisible(mesh) && age >= 0 &&
        age < 1 &&
        time >= (source.clipStart ?? 0) &&
        time < (source.clipEnd ?? Infinity) &&
        (source.space !== 'donor' || !!donor)
      if (!mesh.visible) continue
      if (frames) {
        const positions = mesh.geometry.getAttribute('position') as Float32BufferAttribute
        const stride = positions.array.length
        const last = frames.length / stride - 1
        const frame = age * last,
          i = Math.floor(frame),
          blend = frame - i
        const a = i * stride,
          b = Math.min(last, i + 1) * stride
        for (let k = 0; k < stride; k++)
          positions.array[k] = frames[a + k] + (frames[b + k] - frames[a + k]) * blend
        positions.needsUpdate = true
      }
      const color = source.color.map(
        (v, i) => v * sample(i === 3 ? source.alpha : source.rgb, i === 3 ? 1 : i + 1, age),
      )
      for (let i = 0; i < colors.count; i++) colors.setXYZW(i, color[0], color[1], color[2], color[3])
      colors.needsUpdate = true
      const u = mesh.material.uniforms
      let projection = source.space === 'donor' ? this.worldProjection : this.projection
      if (source.billboardCenter && donor) {
        this.center.fromArray(source.billboardCenter)
        this.offset.copy(this.center).applyMatrix4(this.worldView)
        this.offset.z *= -1
        const scale = this.worldView.getMaxScaleOnAxis()
        this.offset.addScaledVector(this.center, -scale)
        this.billboardProjection.makeScale(scale, scale, scale).setPosition(this.offset)
        projection = this.billboardProjection.premultiply(this.projection)
      }
      u.hlslcc_mtx4x4unity_MatrixVP.value.set(projection.elements)
      u._Time.value.set(time / 20, time, 2 * time, 3 * time)
    }
  }
  private layerVisible(mesh: Mesh) {
    return (this.showBackground || !mesh.userData.exBackground) && (this.showParticles || !mesh.userData.exParticle)
  }
  showPhotograph(target: WebGLRenderTarget) {
    if (!this.photoMaterial) return
    const uniforms = this.photoMaterial.uniforms
    uniforms._Texture.value = target.texture
    // FxCropTextureToFit.Refresh centers the captured camera on the physical paper.
    const ratio = azusaPhoto.paperAspect * target.height / target.width
    const x = Math.min(1, ratio), y = Math.min(1, 1 / ratio)
    uniforms._Texture_ST.value.set(x, y, (1 - x) / 2, (1 - y) / 2)
  }

  renderOffscreen(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: PerspectiveCamera,
    donor: Object3D | undefined,
    id: string | undefined,
    time: number,
    updateHalos: (camera: PerspectiveCamera, mask?: number) => void,
  ) {
    if (!id || !donor || !this.optics || !this.group.visible) return
    try {
      this.optics.render(renderer, scene, donor, this.nativeFrame, (aux, mask) => {
        this.update(id, time, aux, donor, mask)
        updateHalos(aux, mask)
      })
    } finally {
      this.update(id, time, camera, donor)
      updateHalos(camera)
    }
  }
  renderDepth(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, actorReaders: ShaderMaterial[] = []) {
    if (!actorReaders.length && (!this.group.visible || !this.depthReaders.some(mesh => mesh.visible))) return
    const { x: width, y: height } = renderer.getDrawingBufferSize(this.bufferSize)
    if (!this.depthTarget) {
      this.depthTarget = new WebGLRenderTarget(width, height, { type: HalfFloatType })
      this.depthTarget.depthTexture = new DepthTexture(width, height, UnsignedIntType)
    } else this.depthTarget.setSize(width, height)
    const hidden = new Set<Material>()
    scene.traverseVisible((object) => {
      if (!(object instanceof Mesh)) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) {
        if (
          material.visible &&
          (material.transparent ||
            material.uniforms?._CameraDepthTexture ||
            material.uniforms?._CameraOpaqueTexture)
        ) {
          hidden.add(material)
          material.visible = false
        }
      }
    })
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(this.depthTarget)
      renderer.render(scene, camera)
    } finally {
      renderer.setRenderTarget(previous)
      for (const material of hidden) material.visible = true
    }
    const ratio = camera.far / camera.near
    for (const material of [...this.depthReaders.map(mesh => mesh.material), ...actorReaders]) {
      const uniforms = material.uniforms
      if (uniforms._CameraOpaqueTexture) {
        uniforms._CameraOpaqueTexture.value = this.depthTarget.texture
        uniforms._CameraOpaqueTexture_TexelSize.value.set(1 / width, 1 / height, width, height)
      }
      if (!uniforms._CameraDepthTexture) continue
      uniforms._CameraDepthTexture.value = this.depthTarget.depthTexture
      uniforms._CameraDepthTexture_TexelSize.value.set(1 / width, 1 / height, width, height)
      uniforms._ZBufferParams.value.set(1 - ratio, ratio, (1 - ratio) / camera.far, 1 / camera.near)
    }
  }

  dispose() {
    this.glitchCamera?.dispose()
    this.glitchCamera = undefined
    this.grabPass?.dispose()
    this.grabPass = undefined
    this.photoMaterial = undefined
    this.optics?.dispose()
    this.optics = undefined
    this.depthTarget?.dispose()
    this.depthTarget = undefined
    this.depthReaders.length = 0
    for (const surface of this.sceneMeshes.values()) surface.material.dispose()
    this.sceneMeshes.clear()
    this.cinematicActorMeshes.length = 0
    this.castSurfaces.clear()
    this.nativeActors.clear()
    this.fragmentMatrices.clear()
    this.materialBlocks.clear()
    for (const mesh of [...this.nativeMeshes, ...this.draws.map((d) => d.mesh), ...this.embedded.map((d) => d.mesh)]) {
      mesh.customDepthMaterial?.dispose()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    this.nativeOrder.clear()
    this.opaqueOrder.clear()
    this.nativeMeshes = []
    this.mariFace = undefined
    this.mariHalo = undefined
    this.nativeGeometries = []
    this.supplementGeometries = []
    this.nativeFrame = -1
    this.group.clear()
    this.shot = undefined
    this.draws = []
    this.embedded.length = 0
  }
}
