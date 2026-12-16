import { Matrix4, Mesh, Quaternion, SkinnedMesh, Vector3, type BufferGeometry, type Object3D } from 'three'
import type { StudioModel } from './ModelLoader'
import { canonicalBoneName, classifyBone } from './RigDefinition'
import { bindMouthTransfer } from './RetargetEngine'
import { applyMouthCue } from './RecastTrack'

// Story rigs use EyeMouth_Cutin. Other skins also ship as EyeMoutn or Eye.
const eyeLayer = /(?:^|_)eye(?:mout[hn](?:_cutin)?|s)?(?:_?\d+)?$/i
const headLayer = /(?:^|_)(?:hair|face|eyebrow|eyeblow|eyelash|iris|pupil|mouth|cheek)(?:_?\d+)?$/i

const bodyLayer = /(?:^|_)body(?:_?\d+)?$/i

// One Body material often covers both the torso and items such as glasses.
// Classify connected components of this primitive's own index buffer, since
// several primitives can share one GLB position/skin buffer. A single vertex
// supported by the neck or torso keeps the whole component with the body.
function accessoryIndices(mesh: SkinnedMesh, bones: Set<Object3D>, include: boolean) {
  const g = mesh.geometry
  const { skinIndex: ids, skinWeight: weights } = g.attributes
  const index = g.index
  if (!index || index.count % 3 || !ids || !weights || ids.count !== weights.count ||
      g.drawRange.start || g.drawRange.count < index.count) return
  const parent = new Int32Array(ids.count).fill(-1)
  function root(i: number) {
    if (parent[i] < 0) parent[i] = i
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  for (let t = 0; t < index.count; t += 3) {
    const a = root(index.getX(t))
    parent[root(index.getX(t + 1))] = a
    parent[root(index.getX(t + 2))] = a
  }
  const keepOnBody = new Set<number>()
  for (let i = 0; i < parent.length; i++) {
    if (parent[i] < 0) continue
    const component = root(i)
    if (keepOnBody.has(component)) continue
    let sum = 0
    for (let j = 0; j < ids.itemSize; j++) {
      if (bones.has(mesh.skeleton.bones[ids.getComponent(i, j)])) sum += weights.getComponent(i, j)
    }
    if (!(sum >= .95)) keepOnBody.add(component)
  }
  const result: number[] = []
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t)
    if (keepOnBody.has(root(a)) !== include) result.push(a, index.getX(t + 1), index.getX(t + 2))
  }
  if (include ? result.length : result.length < index.count) return result
}

function setGeometry(mesh: Mesh, geometry: BufferGeometry) {
  for (const hull of mesh.children) {
    if (hull instanceof Mesh && hull.userData.isOutline && hull.geometry === mesh.geometry) hull.geometry = geometry
  }
  mesh.geometry = geometry
}

export function selectHeadAccessories(model: StudioModel, head: Object3D, include: boolean) {
  const bones = new Set<Object3D>()
  head.traverse(node => bones.add(node))
  const originals = new Map<Mesh, BufferGeometry>()
  for (const mesh of model.bodyMeshes) {
    const names = model.materialNames(mesh)
    if (!(mesh instanceof SkinnedMesh) || names.length !== 1 || !bodyLayer.test(names[0])) continue
    const indices = accessoryIndices(mesh, bones, include)
    if (!indices) continue
    const source = mesh.geometry
    const copy = source.clone()
    copy.clearGroups()
    copy.setIndex(indices)
    copy.setDrawRange(0, indices.length)
    // The running cloth solver writes to the original dynamic attribute.
    if (source.attributes.clothOffset) copy.setAttribute('clothOffset', source.attributes.clothOffset)
    originals.set(mesh, source)
    setGeometry(mesh, copy)
  }
  return {
    has: (mesh: Mesh) => originals.has(mesh),
    restore() {
      for (const [mesh, source] of originals) {
        const copy = mesh.geometry
        setGeometry(mesh, source)
        copy.dispose()
      }
      originals.clear()
    },
  }
}

export function headLayers(model: StudioModel) {
  const head = [...model.rest.keys()].find(node => canonicalBoneName(node.name) === 'bip001_head')
  const layers = new Set<Mesh>(model.mouthMeshes)
  let face = false, hair = false, eyes = false, body = false
  for (const mesh of model.bodyMeshes) {
    const names = model.materialNames(mesh)
    // Only complete face layers are hidden here. Body islands are handled separately.
    if (!names.length || !names.every(name => headLayer.test(name) || eyeLayer.test(name))) {
      if (names.some(name => bodyLayer.test(name))) body = true
      continue
    }
    face ||= names.some(name => /_face(?:_?\d+)?$/i.test(name))
    hair ||= names.some(name => /_hair(?:_?\d+)?$/i.test(name))
    eyes ||= names.some(name => eyeLayer.test(name))
    layers.add(mesh)
  }
  if (head && body && face && hair && eyes) return { head, layers }
}

// Anchor the complete donor skin at the actor's head pivot. This preserves bind
// distances, expression helpers and outlines without reparenting skinned bones.
export class HeadSwap {
  private readonly head: Object3D
  private readonly hidden: Set<Mesh>
  private readonly inverseBind = new Quaternion()
  private readonly inverseScale = new Vector3()
  private readonly pivot = new Matrix4()
  private readonly frame = new Matrix4()
  private readonly position = new Vector3()
  private readonly rotation = new Quaternion()
  private readonly scale = new Vector3()
  private readonly delta = new Quaternion()
  private readonly offset = new Vector3()
  private readonly restoreAccessories: () => void
  private readonly transferMouth: () => void
  private readonly face: [Object3D, Object3D][] = []
  constructor(readonly actor: StudioModel, readonly donor: StudioModel) {
    const from = headLayers(donor), to = headLayers(actor)
    if (!from || !to) throw Error('head_layers_unavailable')
    this.transferMouth = bindMouthTransfer(actor, donor)
    this.head = to.head
    this.hidden = to.layers
    const bind = actor.rest.get(to.head)!
    this.inverseBind.copy(bind.restWorldQuat).invert()
    this.inverseScale.setScalar(1).divide(bind.restWorldScale)
    if (!this.inverseScale.toArray().every(Number.isFinite)) throw Error('invalid_head_pivot')
    const center = donor.rest.get(from.head)!.restWorldPos
    this.pivot.makeTranslation(-center.x, -center.y, -center.z)
    const helpers = new Map([...actor.rest.keys()].map(node => [canonicalBoneName(node.name), node]))
    for (const dst of donor.rest.keys()) {
      const key = canonicalBoneName(dst.name)
      const src = helpers.get(key)
      if (src && classifyBone(key) === 'face') this.face.push([src, dst])
    }
    const accessories = selectHeadAccessories(donor, from.head, true)
    const body = selectHeadAccessories(actor, to.head, false)
    this.restoreAccessories = () => { body.restore(); accessories.restore() }
    for (const mesh of donor.meshGroups.keys()) donor.setPartEnabled(mesh, from.layers.has(mesh) || accessories.has(mesh))
    for (const mesh of this.hidden) actor.setPartEnabled(mesh, false)
    donor.root.matrixAutoUpdate = false
  }

  sample(tile?: number | null) {
    const stage = this.donor.root.parent
    if (!stage) return
    this.head.updateWorldMatrix(true, false)
    this.frame.copy(stage.matrixWorld).invert().multiply(this.head.matrixWorld)
    this.frame.decompose(this.position, this.rotation, this.scale)
    this.rotation.multiply(this.inverseBind).normalize()
    this.scale.multiply(this.inverseScale)
    this.donor.root.matrix.compose(this.position, this.rotation, this.scale).multiply(this.pivot)
    for (const [src, dst] of this.face) {
      const a = this.actor.rest.get(src)!, b = this.donor.rest.get(dst)!
      this.offset.subVectors(src.position, a.restLocalPos)
      dst.position.copy(b.restLocalPos)
      if (this.offset.lengthSq() < .01) dst.position.add(this.offset)
      this.delta.copy(a.restLocalQuat).invert().premultiply(src.quaternion)
      dst.quaternion.copy(this.delta).multiply(b.restLocalQuat).normalize()
      dst.scale.copy(b.restLocalScale)
      for (const axis of ['x', 'y', 'z'] as const) {
        const ratio = src.scale[axis] / a.restLocalScale[axis]
        if (Number.isFinite(ratio) && ratio >= .001 && ratio <= 4) dst.scale[axis] *= ratio
      }
    }
    if (tile === undefined) this.transferMouth()
    else applyMouthCue(this.donor, tile)
    this.donor.root.updateMatrixWorld(true)
  }

  dispose() {
    this.restoreAccessories()
    for (const mesh of this.hidden) this.actor.setPartEnabled(mesh, true)
    this.donor.root.removeFromParent()
    this.donor.dispose()
  }
}
