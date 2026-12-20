import {
  Bone, BufferGeometry, Float32BufferAttribute, GLSL3, Group, Matrix4, Mesh, RawShaderMaterial,
  TextureLoader, Vector4, type AnimationClip, type Object3D, type Texture,
} from 'three'
import { rigBones, type StudioModel } from './ModelLoader'
import { canonicalBoneName } from './RigDefinition'
import { exEffectRenderOrder } from './ExDrawOrder'
import { exEffectUniforms } from './ExEffectUniforms'
import { unityPassState, type UnityRenderState } from './ExPassState'
import { applyUnitySampler, type UnityTextureSampler } from './ExUnityTexture'

interface Layer {
  name: string
  material: string
  start: number
  life: number
  color: number[]
  rgb: number[][]
  alpha: number[][]
  positions: number[]
  indices: number[]
  uv: number[]
  order: number
  sort: number
}
type Source = UnityRenderState & {
  shader: string
  program: { vertex: string; fragment: string }
  floats: Record<string, number>
  vectors: Record<string, number[]>
  textures: Record<string,string>
}
interface Track {
  prefab_name: string
  name: string
  ordinal: number
  seconds: number
  time: number
  timer: number
  anchor: string
  anchor_index: number
  layers: Layer[]
}
interface Pack {
  actors: Record<string, Track>
  materials: Record<string, Source>
  textures: Record<string, UnityTextureSampler & { uri: string }>
}
interface Assets { pack: Pack; textures: Map<string, Texture> }
interface Prepared { who: string; track: Track; anchor: Object3D; assets: Assets }
interface RenderLayer { source: Layer; mesh: Mesh<BufferGeometry,RawShaderMaterial>; rgba: Float32BufferAttribute }

const supported = new Set(['Erika','Haruka (New Year)','Miyako (Swimsuit)','Hiyori (Swimsuit)','Sena (Casual)','Karin (School Uniform)'])
const donors = new WeakMap<StudioModel, Prepared>()
const targets = new WeakMap<StudioModel, Object3D | null>()
const playing = new WeakMap<StudioModel, { group: Group; owner: Prepared; layers: RenderLayer[] }>()
export const nativeParticleGroup = (actor: StudioModel) => playing.get(actor)?.group
let shared: Promise<Assets> | undefined

async function loadAuthored() {
  const pack: Pack = (await import('../data/nativeParticleFx.generated')).default
  const textures = new Map<string, Texture>()
  try {
    const results = await Promise.allSettled(Object.entries(pack.textures).map(async ([id,sampler]) => {
      // Same original PNG bytes as the EX dataset, in this small local chunk.
      const texture = await new TextureLoader().loadAsync(sampler.uri)
      textures.set(id, texture)
      await applyUnitySampler(texture, sampler, '')
    }))
    for (const loaded of results) if (loaded.status === 'rejected') throw loaded.reason
  } catch (error) {
    for (const t of textures.values()) t.dispose()
    throw error
  }
  return { pack, textures }
}

function fromFile(source: string | File | ArrayBuffer) {
  if (typeof source !== 'string') return
  const m = /(?:^|\/)studio-models\/([^/?#]+)\.glb(?:[?#].*)?$/.exec(source)
  if (m) {
    try { return decodeURIComponent(m[1]) } catch { return }
  }
}
function matches(track: Track, clip: Pick<AnimationClip,'name'|'duration'> | undefined, ordinal: number) {
  return track.ordinal === ordinal && clip?.name === track.name && Math.abs(clip.duration - track.seconds) < .001
}

export async function prepareNativeParticleFx(model: StudioModel, src: string | File | ArrayBuffer,
  indexOf: (node: Object3D) => number | undefined, signal?: AbortSignal) {
  const who = fromFile(src)
  if (!who || !supported.has(who)) return
  const load = shared ??= loadAuthored()
  let assets: Assets
  try { assets = await load }
  catch {
    if (shared === load) shared = undefined
    return // Never hide the character when an optional visual could not load.
  }
  signal?.throwIfAborted()
  const track = assets.pack.actors[who]
  if (!track || !matches(track, model.animations[track.ordinal], track.ordinal)) return
  const anchor = rigBones(model).find(n => n instanceof Bone && indexOf(n) === track.anchor_index &&
    canonicalBoneName(n.name) === canonicalBoneName(track.anchor))
  if (anchor) donors.set(model, {who, track, anchor, assets})
}

function recipient(model: StudioModel) {
  if (!targets.has(model)) {
    const heads = rigBones(model).filter(n => n instanceof Bone && canonicalBoneName(n.name) === 'bip001_head')
    targets.set(model, heads.length === 1 ? heads[0] : null)
  }
  return targets.get(model)
}
function drop(model: StudioModel) {
  const current = playing.get(model)
  if (!current) return
  for (const {mesh} of current.layers) {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
  current.group.visible = false
  current.group.removeFromParent()
  playing.delete(model)
}
export function releaseNativeParticleFx(model: StudioModel) {
  drop(model)
  donors.delete(model)
  targets.delete(model)
}

function build(source: Layer, assets: Assets): RenderLayer {
  const original = assets.pack.materials[source.material]
  const geo = new BufferGeometry()
  const positions = new Float32BufferAttribute(source.positions, 3)
  const rgba = new Float32BufferAttribute(new Float32Array(16), 4)
  geo.setAttribute('position', positions)
  geo.setAttribute('in_POSITION0', positions)
  geo.setAttribute('in_TEXCOORD0', new Float32BufferAttribute(source.uv, 2))
  geo.setAttribute('in_TEXCOORD1', new Float32BufferAttribute(new Float32Array(16), 4))
  geo.setAttribute('in_COLOR0', rgba)
  geo.setIndex(source.indices)
  const uniforms = exEffectUniforms(original)
  for (const [name,id] of Object.entries(original.textures)) uniforms[name] = { value: assets.textures.get(id) }
  const world = new Float32Array(16), viewProjection = new Float32Array(16), vp = new Matrix4()
  uniforms.hlslcc_mtx4x4unity_ObjectToWorld = { value: world }
  uniforms.hlslcc_mtx4x4unity_MatrixVP = { value: viewProjection }
  uniforms._Time = { value: new Vector4() } // Validated zero scroll speeds for every shader.
  const material = new RawShaderMaterial({
    name: original.shader,
    glslVersion: GLSL3,
    vertexShader: original.program.vertex,
    fragmentShader: original.program.fragment,
    uniforms,
    ...unityPassState(original),
  })
  const mesh = new Mesh(geo, material)
  mesh.name = source.name
  mesh.renderOrder = exEffectRenderOrder(original.renderQueue ?? 3000, source.order, source.sort, false)
  mesh.onBeforeRender = (_r,_s,camera) => {
    world.set(mesh.matrixWorld.elements)
    viewProjection.set(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements)
    material.uniformsNeedUpdate = true
  }
  return { source, mesh, rgba }
}

function gradient(keys: number[][], component: number, t: number) {
  const i = keys.findIndex(k => k[0] >= t)
  if (i <= 0) return keys[i === 0 ? 0 : keys.length - 1][component]
  const [left,right] = [keys[i - 1], keys[i]]
  return left[component] + (right[component]-left[component]) * ((t-left[0])/(right[0]-left[0]))
}

export function applyNativeParticleFx(driver: StudioModel, actor: StudioModel, donorId: string,
  clip: Pick<AnimationClip,'name'|'duration'> | undefined, ordinal: number, time: number) {
  const record = donors.get(driver)
  const current = playing.get(actor)
  if (!record || donorId !== record.who || !matches(record.track,clip,ordinal)) {
    if (current) drop(actor)
    return
  }
  const mount = actor === driver ? record.anchor : recipient(actor)
  const dt = time - record.track.time
  if (!mount || dt < 0 || dt >= record.track.timer ||
      !record.track.layers.some(l => dt >= l.start && dt < l.start+l.life)) {
    if (current) current.group.visible = false
    return
  }
  if (current?.owner !== record) drop(actor)
  let rendered = playing.get(actor)
  if (!rendered) {
    const group = new Group()
    group.name = 'native-particles/' + record.track.prefab_name
    const layers = record.track.layers.map(l => build(l,record.assets))
    group.add(...layers.map(l => l.mesh))
    mount.add(group)
    playing.set(actor, rendered = { group, owner: record, layers })
  }
  rendered.group.visible = true
  for (const {source,mesh,rgba} of rendered.layers) {
    const t = (dt - source.start) / source.life
    mesh.visible = t >= 0 && t < 1
    if (!mesh.visible) continue
    const c = source.color.map((v,i) => v * gradient(i === 3 ? source.alpha : source.rgb, i === 3 ? 1 : i+1, t))
    for (let j=0;j<rgba.count;j++) rgba.setXYZW(j, c[0],c[1],c[2],c[3])
    rgba.needsUpdate = true
  }
}
