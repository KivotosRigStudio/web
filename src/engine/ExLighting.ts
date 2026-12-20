import { fetchExAsset } from '../services/exAssetLoading'
import { jpAssets } from '../services/jpAssets'
import { exDataRoot, exVehicle } from './ExPerformance'
import type { UnityTextureSampler } from './ExUnityTexture'
import {
  Color,
  SRGBColorSpace,
  DepthTexture,
  LessEqualCompare,
  UnsignedIntType,
  type ShaderMaterial,
  DirectionalLight,
  Group,
  PointLight,
  SpotLight,
  Vector3,
  Vector4,
  type Object3D,
} from 'three'
import { resetExShadowCasterBias, setExShadowCasterBias } from './ExShadowCaster'
import { loadMXPost } from './ExMXPost'
import { loadFilmGrain } from './ExFilmGrain'
import available from '../data/jpExLighting.json' with { type: 'json' }
import cutinDefaults from '../data/jpExCutinDefaults.json' with { type: 'json' }
import rendererLightSelections from '../data/jpExRendererLights.json' with { type: 'json' }
import pipeline from '../data/jpExRenderPipeline.json' with { type: 'json' }

interface LightTrack {
  name: string
  type: number
  main: boolean
  shadows: number
  bias: number
  normalBias: number
  ownShadowBias?: boolean
  softShadowQuality?: number
  keys: number[][]
  fps?: number
}
type Keys = (number | null)[][]
type Parameter = {
  v: number | boolean | string | Record<string, number> | null
  keys: Keys
  limits?: [number | null, number | null]
  channels?: Record<string, { keys?: Keys; points?: [number, number][]; fixed?: boolean }>
  sampler?: UnityTextureSampler & { file: string }
}
export interface PostClip {
  kind: string
  start: number
  duration: number
  in: number
  rate: number
  weight?: number
  weightKeys?: number[][]
  fadeIn?: { duration: number; keys: Keys }
  fadeOut?: { duration: number; keys: Keys }
  params: Record<string, Parameter>
}
export interface ActorMaterialTrack {
  renderer?: string
  exact?: boolean
  channel?: number
  target: string
  property: string
  active: [number, number][]
  keys: number[][]
}
export interface ActorMaterialValue { renderer?: string; exact?: boolean; target: string; property: string; value: number[]; channel?: number }
interface LightPack {
  actorMaterials?: ActorMaterialTrack[]
  shadowDistances?: [number, number, number][]
  mainLightOverrides?: [number, number, string][]
  characterLightDirection?: number[][]
  background?: number[][]
  fps: number
  lights: LightTrack[]
  post: PostClip[]
}
const indexed = new Set(available)
const packs = new Map<string, Promise<LightPack>>()
const ready = new Map<string, LightPack>()

export async function loadExLighting(id: string) {
  if (!indexed.has(id) && id !== exVehicle.id) return
  if (!packs.has(id)) {
    const base = jpAssets.camera
    packs.set(
      id,
      fetchExAsset(id === exVehicle.id ? exDataRoot + 'vehicle/lighting.json' : base + id + '-lighting.json')
        .then(async (r) => {
          if (!r.ok) throw Error('effectLoadFailed')
          const pack: LightPack = await r.json()
          await Promise.all([loadMXPost(pack.post), loadFilmGrain(pack.post)])
          ready.set(id, pack)
          return pack
        })
        .catch((e) => {
          packs.delete(id)
          throw e
        }),
    )
  }
  await packs.get(id)
}

function interval<T>(keys: T[], time: number, at: (key: T) => number) {
  let low = 0,
    high = keys.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (at(keys[mid]) <= time) low = mid + 1
    else high = mid
  }
  return Math.max(0, low - 1)
}
const keyTime = (key: (number | null)[]) => key[0]!
export function sampleLight(keys: number[][], frame: number, out: number[]) {
  const index = interval(keys, frame, keyTime),
    a = keys[index],
    b = keys[Math.min(index + 1, keys.length - 1)]
  const t = Math.max(0, Math.min(1, (frame - a[0]) / (b[0] - a[0] || 1)))
  for (let j = 1; j < a.length; j++) out[j - 1] = a[j] + t * (b[j] - a[j])
}

const bezier = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const s = 1 - t
  return s * s * s * p0 + 3 * s * s * t * p1 + 3 * s * t * t * p2 + t * t * t * p3
}
export function sampleCurve(keys: Keys, t: number): number {
  if (t <= keys[0][0]!) return keys[0][1]!
  const i = interval(keys, t, keyTime),
    a = keys[i],
    b = keys[i + 1]
  if (!b || a[3] === null || b[2] === null) return a[1]!
  const dt = b[0]! - a[0]!,
    phase = (t - a[0]!) / dt
  const w1 = a[4]! & 2 ? a[6]! : 1 / 3,
    w2 = b[4]! & 1 ? b[5]! : 1 / 3
  let u = phase
  if (a[4]! & 2 || b[4]! & 1) {
    let lo = 0,
      hi = 1
    for (let j = 0; j < 18; j++) {
      if (bezier(0, w1, 1 - w2, 1, u) < phase) lo = u
      else hi = u
      u = (lo + hi) / 2
    }
  }
  return bezier(a[1]!, a[1]! + a[3]! * dt * w1, b[1]! - b[2]! * dt * w2, b[1]!, u)
}
export function curveValue(param: Parameter, t: number): Parameter['v'] {
  if (param.channels && typeof param.v === 'object' && param.v) {
    const result = { ...param.v }
    for (const [k, channel] of Object.entries(param.channels)) {
      if (channel.keys?.length) result[k] = sampleCurve(channel.keys, t)
      if (channel.points?.length) {
        const points = channel.points,
          i = interval(points, t, (row) => row[0])
        const a = points[i],
          b = points[i + 1]
        const f = b && !channel.fixed ? Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0] || 1))) : 0
        result[k] = a[1] + f * ((b?.[1] ?? a[1]) - a[1])
      }
    }
    return result
  }
  if (!param.keys.length) return param.v
  return Math.max(
    param.limits?.[0] ?? -Infinity,
    Math.min(param.limits?.[1] ?? Infinity, sampleCurve(param.keys, t)),
  )
}

const defaultPostNumbers: Record<string, number> = {
  scale: 1,
  smoothness: 0.2,
  aperture: 5.6,
  focusDistance: 10,
  focalLength: 50,
  gaussianStart: 10,
  gaussianEnd: 30,
  gaussianMaxRadius: 1,
  bladeCount: 5,
  bladeCurvature: 1,
  response: 0.8,
  xMultiplier: 1,
  yMultiplier: 1,
  scatter: 0.7,
  threshold: 0.9,
  shadowsEnd: 0.3, highlightsStart: 0.55, highlightsEnd: 1,
  redOutRedIn: 100, greenOutGreenIn: 100, blueOutBlueIn: 100,
  noiseSpeed: 1,
  activeRatio: 1,
  jitterScale: 100,
  jitterSharpness: 5,
  jitterIntensity: 3,
  jitterPower: 0.1,
}
const defaultComponentNumbers: Record<string, Record<string, number>> = {
  bloom: { clamp: 65472 },
  motion: { clamp: 0.05 },
  mxGlitch: { threshold: 0 },
}
const discretePostParameters = new Set([
  'mode',
  'type',
  'quality',
  'blend',
  'rounded',
  'use',
  'useJitter',
  'useShakeAnimation',
  'horizontalMode',
])
function volumeWeight(c: PostClip, time: number, progress: number) {
  const weight = c.params.weight
  let authored = weight ? Number(curveValue(weight, progress)) : (c.weight ?? 1)
  if (c.weightKeys?.length) {
    const animated: number[] = []
    sampleLight(c.weightKeys, time, animated)
    authored = animated[0]
  }
  let w = Math.max(0, Math.min(1, authored))
  if (weight?.keys.length) return w
  for (const [fade, age, entering] of [
    [c.fadeIn, time - c.start, true],
    [c.fadeOut, c.start + c.duration - time, false],
  ] as const) {
    if (!fade || age >= fade.duration) continue
    const f = Math.max(0, Math.min(1, age / fade.duration))
    w *= fade.keys.length ? sampleCurve(fade.keys, entering ? f : 1 - f) : f
  }
  return w
}

function defaultChannel(field: string, channel: string) {
  if (['shadows', 'midtones', 'highlights'].includes(field)) {
    if ('xyz'.includes(channel)) return 1
    if ('rgb'.includes(channel)) return 0.5
  }
  if (field === 'center') return 0.5
  if (field === 'blend') return channel === 'y' ? 1 : 0
  return Number(channel === 'a' || field === 'colorA' || field === 'colorFilter' || field === 'tint')
}

export type PostFrame = Record<string, Record<string, Parameter['v']>>
export function samplePost(clips: PostClip[], time: number) {
  const frame: PostFrame = {}
  for (const c of clips) {
    if (time < c.start || time >= c.start + c.duration) continue
    const progress = ((time - c.start) * c.rate + c.in) / c.duration
    const w = volumeWeight(c, time, progress)
    if (w <= 0) continue
    const values = (frame[c.kind] ??= {})
    for (const [k, p] of Object.entries(c.params)) {
      if (k === 'weight') continue
      const value = curveValue(p, progress)
      if (
        w >= 1 ||
        (typeof value === 'number' && discretePostParameters.has(k)) ||
        typeof value === 'boolean' ||
        typeof value === 'string' ||
        value === null
      ) {
        values[k] = value
      } else if (typeof value === 'number') {
        const prior = Number(
          values[k] ?? defaultComponentNumbers[c.kind]?.[k] ?? defaultPostNumbers[k] ?? 0,
        )
        const blended = prior + (value - prior) * w
        values[k] = k === 'bladeCount' ? Math.trunc(blended) : blended
      } else {
        const prior = values[k]
        const mixed: Record<string, number> = {}
        for (const [channel, n] of Object.entries(value)) {
          const initial = defaultChannel(k, channel)
          const before = prior && typeof prior === 'object' ? (prior[channel] ?? initial) : initial
          mixed[channel] = before + (n - before) * w
        }
        values[k] = mixed
      }
    }
  }
  return frame
}

type StageLight = DirectionalLight | PointLight | SpotLight
const pointCount = 32
interface RendererLightSelection {
  rig: string
  lamps: string[]
  nodes: Record<string, number>
  spans: number[][][]
}

const rendererLightBindings: Record<string, RendererLightSelection> = rendererLightSelections
let rendererSelection: RendererLightSelection | undefined
let rendererFrame = 0
let activeAdditionalCount = 0
const activeLightSlots = new Map<string, number>()
const activeLightRanges = new Float32Array(pointCount)
const candidateSlots = new Int32Array(pointCount)
const candidateMargins = new Float64Array(pointCount)
const shimikoShot = 'jp-10155-0'
const shimikoRopeLightGain = 0.08
const shimikoRecastLightColors = new Float32Array(pointCount * 4)
let shimikoRopeLightOffset = -1

export function exAdditionalLightColors(recastShot?: string) {
  return recastShot === shimikoShot && shimikoRopeLightOffset !== -1
    ? shimikoRecastLightColors : characterLights._AdditionalLightsColor.value
}

/** Per-draw light indices read back from Unity at times with more than four active secondary lights. */
export function selectExRendererLights(
  rig: string | undefined,
  node: string,
  data: Vector4,
  indices: Float32Array,
  worldX?: number,
  worldY?: number,
  worldZ?: number,
) {
  data.copy(characterLights.unity_LightData.value)
  indices.set(characterLights.unity_LightIndices.value)
  if (rendererSelection && rendererSelection.rig === rig) {
    const group = rendererSelection.nodes[node]
    const match = rendererSelection.spans[group]?.find(([begin, end]) => begin <= rendererFrame && rendererFrame < end)
    if (!match) return
    let count = 0
    for (let i = 2; i < match.length; i++) {
      const slot = activeLightSlots.get(rendererSelection.lamps[match[i]])
      if (slot !== undefined) indices[count++] = slot
    }
    data.y = count
    return
  }
  const limit = pipeline.additionalLightLimit
  if (activeAdditionalCount <= limit || worldX === undefined || worldY === undefined || worldZ === undefined) return
  const positions = characterLights._AdditionalLightsPosition.value
  for (let i = 0; i < activeAdditionalCount; i++) {
    candidateSlots[i] = i
    const range = activeLightRanges[i]
    if (range === Infinity) {
      candidateMargins[i] = -Infinity
    } else {
      const j = i * 4
      const dx = positions[j] - worldX, dy = positions[j + 1] - worldY, dz = positions[j + 2] - worldZ
      candidateMargins[i] = Math.hypot(dx, dy, dz) - range
    }
  }
  // Pick the `limit` slots whose influence spheres best cover this renderer, preserving original slot order.
  for (let i = 0; i < limit; i++) {
    let best = i
    for (let k = i + 1; k < activeAdditionalCount; k++) {
      if (candidateMargins[k] < candidateMargins[best]) best = k
    }
    if (best !== i) {
      const s = candidateSlots[i]; candidateSlots[i] = candidateSlots[best]; candidateSlots[best] = s
      const m = candidateMargins[i]; candidateMargins[i] = candidateMargins[best]; candidateMargins[best] = m
    }
  }
  for (let i = 1; i < limit; i++) {
    const s = candidateSlots[i]
    let j = i - 1
    while (j >= 0 && candidateSlots[j] > s) { candidateSlots[j + 1] = candidateSlots[j]; j-- }
    candidateSlots[j + 1] = s
  }
  for (let i = 0; i < limit; i++) indices[i] = candidateSlots[i]
  data.y = limit
}

let mainShadow: DirectionalLight | undefined
// A comparison sampler needs a depth allocation even while Unity has disabled shadows.
const unshadowed = new DepthTexture(1, 1, UnsignedIntType)
unshadowed.compareFunction = LessEqualCompare
unshadowed.needsUpdate = true

export function bindExShadows(material: ShaderMaterial) {
  const matrices = new Float32Array(80)
  const shadows = {
    hlslcc_mtx4x4_MainLightWorldToShadow: { value: matrices },
    hlslcc_zcmp_MainLightShadowmapTexture: { value: unshadowed },
    _MainLightShadowParams: { value: new Vector4() },
    _MainLightShadowmapSize: { value: new Vector4() },
    _MainLightShadowOffset0: { value: new Vector4() },
    _MainLightShadowOffset1: { value: new Vector4() },
    _ShadowCoordModifier: { value: new Vector4(0, 0, 0, 0) },
  }
  Object.assign(material.uniforms, shadows)
  material.onBeforeRender = () => {
    const shadow = mainShadow?.shadow
    const texture = shadow?.map?.depthTexture
    shadows.hlslcc_zcmp_MainLightShadowmapTexture.value = texture ?? unshadowed
    shadows._MainLightShadowParams.value.set(texture && shadow ? shadow.intensity : 0, 1, 0, 0)
    if (!texture || !shadow) return
    matrices.set(shadow.matrix.elements)
    const { x: w, y: h } = shadow.mapSize
    shadows._MainLightShadowmapSize.value.set(1 / w, 1 / h, w, h)
    shadows._MainLightShadowOffset0.value.set(-0.5 / w, -0.5 / h, 0.5 / w, -0.5 / h)
    shadows._MainLightShadowOffset1.value.set(-0.5 / w, 0.5 / h, 0.5 / w, 0.5 / h)
  }
}
// Unity's CopySHCoefficientArraysFrom packing, with Unity X reflected into studio space.
export const exShadowColor = new Color().setRGB(
  cutinDefaults.shadow[0], cutinDefaults.shadow[1], cutinDefaults.shadow[2], SRGBColorSpace,
)

export function ambientUniforms(coefficients: readonly number[]) {
  const at = (channel: number, basis: number) => coefficients[channel * 9 + basis]
  const a = (c: number) => ({ value: new Vector4(-at(c, 3), at(c, 1), at(c, 2), at(c, 0) - at(c, 6)) })
  const b = (c: number) => ({ value: new Vector4(-at(c, 4), at(c, 5), 3 * at(c, 6), -at(c, 7)) })
  return {
    unity_SHAr: a(0), unity_SHAg: a(1), unity_SHAb: a(2),
    unity_SHBr: b(0), unity_SHBg: b(1), unity_SHBb: b(2),
    unity_SHC: { value: new Vector4(at(0, 8), at(1, 8), at(2, 8), 1) },
  }
}
export const characterLights = {
  ...ambientUniforms(cutinDefaults.coefficients),
  unity_OrthoParams: { value: new Vector4(0, 0, 0, 0) },
  _MainLightColor: { value: new Vector4(1, 1, 1, 1) },
  _MainLightPosition: { value: new Vector4(0, 1, 0, 0) },
  _MxCharLightDir: { value: new Vector3(0, 1, 0) },
  _MxCharLightTone: { value: new Vector3(1, 1, 1) },
  _MxCharShadowTone: { value: new Vector3(1, 1, 1) },
  _MxCharLightData: { value: new Vector4(1, 0, 0, 0) },
  _AdditionalLightsCount: { value: new Vector4() },
  unity_LightData: { value: new Vector4(0, 0, 1, 0) },
  unity_LightIndices: { value: new Float32Array([0, 1, 2, 3, 4, 5, 6, 7]) },
  _AdditionalLightsPosition: { value: new Float32Array(pointCount * 4) },
  _AdditionalLightsColor: { value: new Float32Array(pointCount * 4) },
  _AdditionalLightsAttenuation: { value: new Float32Array(pointCount * 4) },
  _AdditionalLightsSpotDir: { value: new Float32Array(pointCount * 4) },
}

/** JP ForwardLights.SetupMainLightConstants uses the visible light's linear HDR color. */
export function setCharacterLightTones(color: Vector3, intensity: number) {
  const r = color.x * intensity,
    g = color.y * intensity,
    b = color.z * intensity
  const maximum = Math.max(r, g, b),
    minimum = Math.min(r, g, b)
  const normalizer = Math.max(0.0001, maximum)
  const saturation = Math.min(1, Math.max(0, (0.88 * (maximum - minimum)) / normalizer))
  const lit = characterLights._MxCharLightTone.value
  lit.set(r, g, b).divideScalar(normalizer)
  characterLights._MxCharShadowTone.value
    .copy(lit)
    .multiplyScalar(0.5 * saturation)
    .addScalar(1 - saturation)
  lit.multiplyScalar(0.75).addScalar(0.25)
  characterLights._MxCharLightData.value.set(0.85 * maximum + 0.15, 0.5 * (maximum + minimum), 0, 0)
}

export function sampleActorMaterials(tracks: ActorMaterialTrack[] | undefined, frame: number): ActorMaterialValue[] {
  if (!tracks) return []
  const result: ActorMaterialValue[] = []
  for (const track of tracks) {
    if (!track.active.some(([start, end]) => frame >= start - 1e-5 && frame < end - 1e-5)) continue
    const value: number[] = []
    sampleLight(track.keys, frame, value)
    result.push({ target: track.target, property: track.property, value,
      ...(track.renderer ? { renderer: track.renderer } : {}),
      ...(track.exact ? { exact: true } : {}),
      ...(track.channel === undefined ? {} : { channel: track.channel }) })
  }
  return result
}
export class ExLighting {
  readonly group = new Group()
  private pack?: LightPack
  private tracks: StageLight[] = []
  private lightSamples: number[][] = []
  private values: number[] = []
  private direction = new Vector3()
  private position = new Vector3()
  private focus = new Vector3()
  private world = new Vector3()
  private color = new Vector3()
  actorMaterials: ActorMaterialValue[] = []
  background: number[] = []
  post: PostFrame = {}
  get active() {
    return !!this.pack?.lights.length
  }

  update(id: string | undefined, time: number, anchor?: Object3D) {
    const pack = id && anchor ? ready.get(id) : undefined
    if (pack !== this.pack) {
      this.dispose()
      this.pack = pack
      for (const r of pack?.lights ?? []) {
        const lamp =
          r.type === 1 ? new DirectionalLight() : r.type === 0 ? new SpotLight() : new PointLight()
        lamp.name = r.name
        lamp.castShadow = !!r.shadows && (r.main || pipeline.additionalLightShadows)
        lamp.shadow.mapSize.set(pipeline.mainShadowSize, pipeline.mainShadowSize)
        this.group.add(lamp)
        if ('target' in lamp) this.group.add(lamp.target)
        this.tracks.push(lamp)
        this.lightSamples.push([])
      }
    }
    this.post = pack ? samplePost(pack.post, time) : {}
    rendererSelection = id && pack ? rendererLightBindings[id] : undefined
    rendererFrame = pack ? Math.floor(time * pack.fps + 1e-7) : 0
    activeLightSlots.clear()
    shimikoRopeLightOffset = -1
    activeAdditionalCount = 0
    this.actorMaterials = pack ? sampleActorMaterials(pack.actorMaterials, time * pack.fps) : []
    this.background.length = 0
    if (pack?.background) sampleLight(pack.background, time * pack.fps, this.background)
    resetExShadowCasterBias()
    if (!pack || !anchor) return
    anchor.updateWorldMatrix(true, false)
    this.group.matrixAutoUpdate = false
    this.group.matrix.copy(anchor.matrixWorld)
    this.group.matrixWorldNeedsUpdate = true
    const uniforms = characterLights
    uniforms._MxCharLightTone.value.setScalar(1)
    uniforms._MxCharShadowTone.value.setScalar(1)
    uniforms._MxCharLightData.value.set(1, 1, 0, 0)
    uniforms._MainLightColor.value.set(1, 1, 1, 1)
    uniforms._MainLightPosition.value.set(0, 1, 0, 0)
    uniforms._MxCharLightDir.value.set(0, 1, 0)
    const override = pack.mainLightOverrides?.find(([start,end]) => start <= rendererFrame && rendererFrame < end)?.[2]
    let primary = -1, brightest = -1
    for (const [i, track] of pack.lights.entries()) {
      const sample = this.lightSamples[i]
      sampleLight(track.keys, time * (track.fps ?? pack.fps), sample)
      if (override === undefined ? track.main : track.name === override) primary = i
      if (track.type === 1 && sample[9] > (brightest < 0 ? 0 : this.lightSamples[brightest][9])) brightest = i
    }
    // A zero-intensity sun is absent from Unity's visible lights. URP then selects
    // the brightest remaining directional, including ones instantiated by the Timeline.
    if (brightest >= 0 && (primary < 0 || this.lightSamples[primary][9] <= 0)) primary = brightest
    let extra = 0
    for (let i = 0; i < this.tracks.length; i++) {
      const r = pack.lights[i],
        lamp = this.tracks[i],
        v = this.lightSamples[i]
      this.position.fromArray(v)
      this.direction.fromArray(v, 3).normalize()
      lamp.color.setRGB(v[6], v[7], v[8], SRGBColorSpace)
      lamp.intensity = v[9]
      const isMain = i === primary
      lamp.castShadow = !!r.shadows && (isMain || pipeline.additionalLightShadows)
      lamp.position.copy(this.position)
      if ('target' in lamp) lamp.target.position.copy(this.position).add(this.direction)
      if (lamp instanceof DirectionalLight && lamp.castShadow) {
        const configuredDistance = pack.shadowDistances?.find(([start, end]) => start <= rendererFrame && rendererFrame < end)?.[2]
        const range = Math.max(1, Number(this.post.shadow?.ShadowDistance ?? configuredDistance ?? pipeline.shadowDistance))
        this.focus.set(0, 1, 0)
        lamp.position.copy(this.focus).addScaledVector(this.direction, -range)
        lamp.target.position.copy(this.focus)
        Object.assign(lamp.shadow.camera, {
          left: -range / 2,
          right: range / 2,
          top: range / 2,
          bottom: -range / 2,
          near: 0.01,
          far: 2 * range,
        })
        lamp.shadow.camera.updateProjectionMatrix()
        lamp.shadow.normalBias = (r.normalBias * range) / lamp.shadow.mapSize.x
        lamp.shadow.bias = -r.bias / lamp.shadow.mapSize.x
      }
      if (lamp instanceof PointLight || lamp instanceof SpotLight) lamp.distance = v[10]
      if (lamp instanceof SpotLight) {
        lamp.angle = (v[11] * Math.PI) / 360
        lamp.penumbra = Math.max(0, 1 - v[12] / (v[11] || 1))
      }
      lamp.shadow.intensity = v[13]
      if (isMain) {
        mainShadow = lamp instanceof DirectionalLight && lamp.castShadow ? lamp : undefined
        uniforms._MxCharLightDir.value
          .copy(this.direction)
          .transformDirection(anchor.matrixWorld)
          .negate()
        this.color.set(lamp.color.r, lamp.color.g, lamp.color.b)
        const dir = uniforms._MxCharLightDir.value
        uniforms._MainLightPosition.value.set(dir.x, dir.y, dir.z, 0)
        if (mainShadow) {
          const shadow = mainShadow.shadow
          const quality = r.softShadowQuality || pipeline.softShadowQuality
          const radius = r.shadows === 2 ? [1, 1.5, 2.5, 3.5][quality] : 1
          const texel = 2 / (shadow.camera.projectionMatrix.elements[0] * shadow.mapSize.x)
          setExShadowCasterBias(dir, r.ownShadowBias ? r.bias : pipeline.shadowDepthBias,
            r.ownShadowBias ? r.normalBias : pipeline.shadowNormalBias, texel * radius)
        }
        uniforms._MainLightColor.value.set(this.color.x * v[9], this.color.y * v[9], this.color.z * v[9], 1)
        setCharacterLightTones(this.color, v[9])
      } else if (v[9] > 0 && extra < pointCount) {
        if (rendererSelection) activeLightSlots.set(r.name, extra)
        activeLightRanges[extra] = r.type === 1 ? Infinity : v[10]
        const j = extra++ * 4
        const pos = this.world.copy(this.position).applyMatrix4(anchor.matrixWorld)
        const dir = this.direction.transformDirection(anchor.matrixWorld).negate()
        uniforms._AdditionalLightsPosition.value.set(
          r.type === 1 ? [dir.x, dir.y, dir.z, 0] : [pos.x, pos.y, pos.z, 1],
          j,
        )
        uniforms._AdditionalLightsColor.value.set(
          [lamp.color.r * v[9], lamp.color.g * v[9], lamp.color.b * v[9], 1],
          j,
        )
        if (id === shimikoShot && r.name.endsWith('/light_3[4]')) shimikoRopeLightOffset = j
        const outer = Math.cos((v[11] * Math.PI) / 360),
          inner = Math.cos((v[12] * Math.PI) / 360)
        const angle = 1 / Math.max(0.001, inner - outer)
        uniforms._AdditionalLightsAttenuation.value.set(
          [
            1 / Math.max(0.0001, v[10] * v[10]),
            1 / (1 - 0.64),
            r.type === 0 ? angle : 0,
            r.type === 0 ? -outer * angle : 1,
          ],
          j,
        )
        uniforms._AdditionalLightsSpotDir.value.set([dir.x, dir.y, dir.z, 0], j)
      }
    }
    if (pack.characterLightDirection) {
      sampleLight(pack.characterLightDirection, time * pack.fps, this.values)
      if (this.values[3] > .5) {
        uniforms._MxCharLightDir.value.fromArray(this.values).transformDirection(anchor.matrixWorld).negate()
      }
    }
    if (shimikoRopeLightOffset !== -1) {
      // This small point source skirts Shimiko's costume. On a replacement it
      // can intersect a sleeve or hair and burn out the surface under bloom.
      shimikoRecastLightColors.set(uniforms._AdditionalLightsColor.value)
      for (let i = shimikoRopeLightOffset; i < shimikoRopeLightOffset + 3; i++)
        shimikoRecastLightColors[i] *= shimikoRopeLightGain
    }
    activeAdditionalCount = extra
    uniforms._AdditionalLightsCount.value.x = uniforms.unity_LightData.value.y = Math.min(extra, pipeline.additionalLightLimit)
  }
  dispose() {
    for (const light of this.tracks) light.shadow.dispose()
    mainShadow = undefined
    activeAdditionalCount = 0
    shimikoRopeLightOffset = -1
    this.group.clear()
    this.tracks = []
    this.lightSamples = []
    this.pack = undefined
    this.post = {}
  }
}
