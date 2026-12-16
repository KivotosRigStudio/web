import { fetchExAsset } from '../services/exAssetLoading'
import { ExHaloMotion } from './ExHaloMotion'
import type { StudioModel } from './ModelLoader'
import {
  AnimationClip,
  GLSL3,
  Matrix3,
  Matrix4,
  Mesh,
  ShaderMaterial,
  type BufferGeometry,
  type RawShaderMaterial,
  Object3D,
  QuaternionKeyframeTrack,
  SkinnedMesh,
  VectorKeyframeTrack,
} from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import castMotions from '../data/jpExCastMotions.json' with { type: 'json' }
import { copyExSkinRoot, skinExVertex } from './ExCharacterMaterial'
import { unityPassState } from './ExPassState'
import { isBakedOutline } from './OutlineEffect'

interface CastMotion {
  first: number
  end: number
  tracks: [string, number, number][]
}
interface CastFile {
  role?: 'primary' | 'copy'
  surface?: string
  fps: number
  frames: number
  file: string
  actors: CastMotion[]
}

const sources: Record<string, string> = castMotions
const motions = new Map<string, { data: CastFile; values: Float32Array }>()
// Seat discovery needs only the small manifest. Keep the transform stream
// lazy until this EX shot actually plays.
const manifests = new Map<string, Promise<CastFile>>()
async function castManifest(id: string, base: string) {
  if (!Object.hasOwn(sources, id)) return
  const url = base + sources[id]
  let request = manifests.get(url)
  if (!request) {
    request = fetchExAsset(url).then(async res => {
      if (!res.ok) throw new Error('effectLoadFailed')
      const data: CastFile = await res.json()
      if (!Number.isFinite(data.fps) || data.fps <= 0 || !Array.isArray(data.actors) ||
          data.actors.some(a => !Number.isInteger(a.first) || a.first < 0 || !Number.isInteger(a.end) ||
            a.end <= a.first || !Array.isArray(a.tracks))) throw Error('invalidCinematicMotion')
      return data
    }).catch(error => { manifests.delete(url); throw error })
    manifests.set(url, request)
  }
  return request
}

export async function loadCinematicCast(id: string, base: string) {
  if (motions.has(id)) return
  const data = await castManifest(id, base)
  if (!data) return
  const response = await fetchExAsset(base + data.file)
  if (!response.ok) throw new Error('effectLoadFailed')
  const values = new Float32Array(await response.arrayBuffer())
  for (const actor of data.actors)
    for (const [name, offset, count] of actor.tracks) {
      const width = name.endsWith('.quaternion') ? 4 : 3
      if (
        offset < 0 ||
        offset + width * count > values.length ||
        (count !== 1 && count !== actor.end - actor.first)
      )
        throw new Error('invalidCinematicMotion')
    }
  motions.set(id, { data, values })
}

export const cinematicSurface = (id?: string) => id ? motions.get(id)?.data.surface : undefined

const clips = new WeakMap<AnimationClip, { first: number; end: number; clip: AnimationClip }[]>()
export function cinematicClips(id: string | undefined, source: AnimationClip | undefined, time: number) {
  const pack = id && motions.get(id)
  if (!pack || !source) return
  let tracks = clips.get(source)
  if (!tracks) {
    const { data, values } = pack
    tracks = data.actors.map((actor, index) => {
      const original = new Set(source.tracks.map((track) => track.name))
      const replace = actor.tracks.filter(
        ([name]) => original.has(name) || name.startsWith('bone_root.'),
      )
      const replaced = new Set(replace.map(([name]) => name))
      const merged = source.tracks.filter((track) => !replaced.has(track.name))
      for (const [name, offset, count] of replace) {
        const rotation = name.endsWith('.quaternion')
        const size = rotation ? 4 : 3
        const times = Float32Array.from(
          { length: count },
          (_, frame) => (actor.first + frame) / data.fps,
        )
        const lane = values.subarray(offset, offset + count * size)
        merged.push(
          rotation
            ? new QuaternionKeyframeTrack(name, times, lane)
            : new VectorKeyframeTrack(name, times, lane),
        )
      }
      return {
        first: actor.first,
        end: actor.end,
        clip: new AnimationClip(source.name + ' #' + index, source.duration, merged),
      }
    })
    clips.set(source, tracks)
  }
  const frame = Math.min(pack.data.frames - 1, Math.max(0, Math.floor(time * pack.data.fps + 1e-6)))
  const active = tracks.filter(track => track.first <= frame && frame < track.end).map(track => track.clip)
  if (pack.data.role && !active.length) return
  // A separately staged performer can share the camera with the regular actor.
  return pack.data.role === 'copy' ? [source, ...active] : active
}

export async function cinematicCopyWindows(id: string, base: string) {
  const data = motions.get(id)?.data ?? await castManifest(id, base)
  if (data?.role !== 'copy') return []
  return data.actors.map(({ first, end }) => ({
    start: first / data.fps, end: end / data.fps, projection: !!data.surface,
  }))
}

/** Expose authored copy lanes without promoting primary camera corrections to new actors. */
export function separateCinematicCopies(id: string, source: AnimationClip) {
  const data = motions.get(id)?.data
  if (data?.role !== 'copy') return []
  cinematicClips(id, source, 0)
  return (clips.get(source) ?? []).map(({ first, end, clip }) => ({
    clip, start: first / data.fps, end: end / data.fps,
  }))
}

type EffectMesh = Mesh<BufferGeometry, RawShaderMaterial>

class CastCopy {
  private effect?: { source: EffectMesh; material: ShaderMaterial }
  private readonly effectMesh = new Set<Mesh>()
  readonly root: Object3D
  private readonly nodes = new Map<Object3D, Object3D>()
  private readonly skeletons = new Set<SkinnedMesh['skeleton']>()
  constructor(source: Object3D) {
    this.root = clone(source)
    const index = (a: Object3D, b: Object3D) => {
      this.nodes.set(a, b)
      if (b instanceof SkinnedMesh) this.skeletons.add(b.skeleton)
      if (a instanceof Mesh && !a.userData.isOutline && !isBakedOutline(a)) {
        let halo = false
        for (let node: Object3D | null = a; node; node = node.parent) {
          if (/halo/i.test(node.name)) halo = true
          if (node === source) break
        }
        if (!halo) this.effectMesh.add(a)
      }
      a.children.forEach((child, i) => index(child, b.children[i]))
    }
    index(source, this.root)
    for (const [a, b] of this.nodes) copyExSkinRoot(a, b, this.nodes)
    source.parent?.add(this.root)
  }
  snapshot() {
    for (const [a, b] of this.nodes) {
      if (!a.matrixAutoUpdate) b.matrix.copy(a.matrix)
      b.position.copy(a.position)
      b.quaternion.copy(a.quaternion)
      b.scale.copy(a.scale)
      if (a instanceof Mesh && b instanceof Mesh && a.morphTargetInfluences && b.morphTargetInfluences)
        for (let i = 0; i < a.morphTargetInfluences.length; i++)
          b.morphTargetInfluences[i] = a.morphTargetInfluences[i]
    }
    this.root.updateWorldMatrix(true, true)
  }
  syncDraws(surface?: EffectMesh) {
    if (surface && this.effect?.source !== surface) {
      this.effect?.material.dispose()
      const raw = surface.material
      const material = new ShaderMaterial({
        name: raw.name + '/performer',
        glslVersion: GLSL3,
        vertexShader: skinExVertex(raw.vertexShader),
        fragmentShader: raw.fragmentShader,
        uniforms: {
          ...raw.uniforms,
          exObjectToWorld: { value: new Matrix4() }, exWorldToObject: { value: new Matrix4() },
          exMeshToObject: { value: new Matrix4() }, exMeshNormalToObject: { value: new Matrix3() },
        },
        ...unityPassState(surface.userData.exRenderState),
        toneMapped: false,
      })
      material.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
        material.uniforms.exObjectToWorld.value.copy(object.matrixWorld)
        material.uniforms.exWorldToObject.value.copy(object.matrixWorld).invert()
        material.uniformsNeedUpdate = true
      }
      this.effect = { source: surface, material }
    }
    for (const [a, b] of this.nodes) {
      b.visible = a.visible
      if (a instanceof Mesh && b instanceof Mesh) {
        b.geometry = a.geometry
        if (surface && this.effect) {
          b.visible = a.visible && this.effectMesh.has(a) &&
            (Array.isArray(a.material) ? a.material : [a.material]).some(material => material.visible)
          b.material = this.effect.material
          b.renderOrder = surface.renderOrder
          b.castShadow = false
          b.receiveShadow = false
          continue
        }
        b.material = a.material
        b.customDepthMaterial = a.customDepthMaterial
        b.castShadow = a.castShadow
        b.receiveShadow = a.receiveShadow
        b.renderOrder = a.renderOrder
      }
    }
  }
  dispose() {
    this.effect?.material.dispose()
    this.root.removeFromParent()
    for (const skeleton of this.skeletons) skeleton.dispose()
  }
}

// Draw an independently cast silhouette with its authored effect material. The
// original skin stays available to the retargeter and is hidden only for the draw.
export class CastProjection {
  private copy?: CastCopy
  private source?: Object3D
  project(root: Object3D | undefined, surface?: EffectMesh) {
    if (!root || !surface) {
      if (this.copy) this.copy.root.visible = false
      return
    }
    if (!this.copy || this.source !== root) {
      this.dispose()
      this.source = root
      this.copy = new CastCopy(root)
    }
    this.copy.snapshot()
    this.copy.syncDraws(surface)
  }
  dispose() {
    this.copy?.dispose()
    this.source = undefined
    this.copy = undefined
  }
}

// Multiple source performers overlap during the moving-camera transitions.
export class ExCinematicCopies {
  private copies: CastCopy[] = []
  private active = 0
  private readonly followers = new Map<AnimationClip, ExHaloMotion>()
  hideActor = false
  surface?: string
  begin(visible: number, surface?: string) {
    this.surface = surface
    this.active = 0
    this.hideActor = visible === 0
    for (const copy of this.copies) copy.root.visible = false
  }
  halo(clip: AnimationClip, stage: Object3D, model: StudioModel, shot?: string) {
    let motion = this.followers.get(clip)
    if (!motion) {
      motion = new ExHaloMotion(stage, [model], shot)
      this.followers.set(clip, motion)
    }
    return motion
  }
  save(actor: Object3D) {
    const i = this.active++
    const copy = (this.copies[i] ??= new CastCopy(actor))
    copy.snapshot()
  }
  activeRoots() {
    return this.copies.slice(0, this.active).map((copy) => copy.root)
  }
  syncDraws(surface?: EffectMesh) {
    for (let i = 0; i < this.active; i++) this.copies[i].syncDraws(surface)
  }
  dispose() {
    for (const copy of this.copies) copy.dispose()
    this.followers.clear()
    this.copies = []
  }
}
