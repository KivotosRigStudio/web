import { AnimationClip, KeyframeTrack, Object3D, Quaternion, Vector3 } from 'three'
import { AuthoredStowedFlag } from './AuthoredStowedFlag'
import { embeddedProps } from '../data/embeddedProps'
import { normalizeClipName } from './AnimationUtils'
import type { StudioModel } from './ModelLoader'
import type { RigSettings } from './RigDefinition'

const eps = 0.01

// GLTF cubic triples are [in tangent, value, out tangent], not three scales.
// Bounding the Bezier controls also rules out a curve that opens between two
// tiny end keys (an aperture frequently used to switch a prop in one frame).
export function hiddenScale(track: KeyframeTrack) {
  const stride = track.getValueSize(), values = track.values, times = track.times
  if (!times.length || (stride !== 3 && stride !== 9)) return
  const cubic = stride === 9, offset = cubic ? 3 : 0
  for (let i = 0; i < times.length; ++i) {
    for (let axis = 0; axis < 3; ++axis) {
      const at = i * stride + offset + axis, value = values[at]
      if (!(Math.abs(value) < eps)) return
      if (!cubic) continue
      if (i && !(Math.abs(value - values[at - 3] * (times[i] - times[i - 1]) / 3) < eps)) return
      if (i + 1 < times.length && !(Math.abs(value + values[at + 3] * (times[i + 1] - times[i]) / 3) < eps)) return
    }
  }
  return new Vector3().fromArray(values, offset)
}

function branchPath(node: Object3D, root: Object3D) {
  const path = []
  for (let n: Object3D | null = node; n && n !== root; n = n.parent) {
    path.push(n.name)
    if (/^(?:bone_root|Bip001)$/i.test(n.name)) break
  }
  return path.reverse().join('/')
}

function materials(model: StudioModel) {
  return new Set(model.bodyMeshes.flatMap(mesh => model.materialNames(mesh)))
}

function unique(model: StudioModel, name: string) {
  const nodes = model.root.getObjectsByProperty('name', name)
  return nodes.length === 1 && model.rest.has(nodes[0]) ? nodes[0] : undefined
}

type Route = {
  node: Object3D
  donor?: Object3D
  isolated: boolean
  fallback?: Vector3
  hidden: Map<string, Vector3>
  saved: { p: Vector3; q: Quaternion; s: Vector3 } | null
  touched: boolean
}

const axes = ['x', 'y', 'z'] as const
export class EmbeddedPropPlayback {
  private readonly routes: Route[] = []
  private readonly flag?: AuthoredStowedFlag
  private readonly channels = new WeakMap<AnimationClip, Set<string>>()
  private readonly delta = new Quaternion()

  constructor(private actor: StudioModel, private driver: StudioModel) {
    this.flag = AuthoredStowedFlag.create(actor, driver)
    const donorMaterials = materials(driver)
    const byNode = new Map<Object3D, Route>()
    for (const material of materials(actor)) {
      for (const [name, isolated] of Object.entries(embeddedProps[material] ?? {})) {
        const node = unique(actor, name)
        if (!node) continue
        const route = byNode.get(node) ?? {
          node, donor: undefined, isolated: true, hidden: new Map<string, Vector3>(), saved: null, touched: false,
        }
        route.isolated &&= isolated
        if (donorMaterials.has(material)) {
          const donor = unique(driver, name)
          if (donor && branchPath(node, actor.root) === branchPath(donor, driver.root)) route.donor = donor
        }
        byNode.set(node, route)
      }
    }
    this.routes = [...byNode.values()]
    if (!this.routes.length) return
    const byTrack = new Map(this.routes.map(r => [r.node.name + '.scale', r]))
    for (const action of actor.animations) {
      for (const track of action.tracks) {
        const r = byTrack.get(track.name)
        if (!r) continue
        const scale = hiddenScale(track)
        if (scale) {
          r.hidden.set(action.name, scale)
          r.fallback ??= scale
        }
      }
    }
  }

  restore() {
    this.flag?.restore()
    for (const r of this.routes) {
      if (!r.saved || !r.touched) continue
      r.node.position.copy(r.saved.p)
      r.node.quaternion.copy(r.saved.q)
      r.node.scale.copy(r.saved.s)
      r.node.updateWorldMatrix(true, true)
      r.touched = false
    }
  }

  apply(clip: AnimationClip, rig: RigSettings, ordinary: boolean) {
    this.flag?.apply(clip,rig)
    if (!this.routes.length) return
    let tracks = this.channels.get(clip)
    if (!tracks) {
      tracks = new Set(clip.tracks.map(t => t.name))
      this.channels.set(clip, tracks)
    }
    const common = ordinary && /^(?:cafe|normal|kneel|move|formation|vital)_/.test(normalizeClipName(clip.name))
    for (const r of this.routes) {
      const { node, donor } = r
      if (rig.overrides[node.name]) continue
      const key = node.name + '.'
      // A matching generic name is not evidence another outfit owns the same
      // object. Share keyed channels only for the proven material AND branch.
      const compatible = !!donor && !rig.mirror
      const s = compatible && tracks.has(key + 'scale')
      const p = compatible && tracks.has(key + 'position')
      const q = compatible && tracks.has(key + 'quaternion')
      const hidden = ordinary && !s
        ? r.hidden.get(clip.name) ?? (!compatible && common && r.isolated ? r.fallback : undefined)
        : undefined
      if (!hidden && !s && !p && !q) continue
      r.saved ??= { p: new Vector3(), q: new Quaternion(), s: new Vector3() }
      r.saved.p.copy(node.position)
      r.saved.q.copy(node.quaternion)
      r.saved.s.copy(node.scale)
      r.touched = true
      if (hidden) node.scale.copy(hidden)
      if (compatible) {
        const a = this.actor.rest.get(node)!, b = this.driver.rest.get(donor)!
        if (s) for (const axis of axes) {
          if (Math.abs(b.restLocalScale[axis]) > 1e-8)
            node.scale[axis] = a.restLocalScale[axis] * donor.scale[axis] / b.restLocalScale[axis]
        }
        if (p) node.position.copy(donor.position).sub(b.restLocalPos).add(a.restLocalPos)
        if (q) node.quaternion.copy(donor.quaternion).multiply(this.delta.copy(b.restLocalQuat).invert())
          .multiply(a.restLocalQuat).normalize()
      }
      node.updateWorldMatrix(true, true)
    }
  }
}
