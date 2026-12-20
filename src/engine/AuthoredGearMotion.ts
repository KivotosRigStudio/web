import { Box3, Matrix4, PropertyBinding, Quaternion, SkinnedMesh, Vector3, type AnimationClip, type Object3D } from 'three'
import { smoothContact, type WeaponGrip } from './GripCalibration'
import type { RestTransform, StudioModel } from './ModelLoader'
import { canonicalBoneName } from './RigDefinition'

interface Piece {
  node: Object3D
  bind: RestTransform
  grip: RestTransform
  vertices: Vector3[]
  diameter: number
}
export interface AuthoredGearBinding {
  source: Piece
  target: Piece
}

const byGrip = new WeakMap<Object3D, Piece | null>()
const movingNames = new WeakMap<AnimationClip, Set<string>>()
const magazineKey = /^(?:bone_)?magazine(?:_(?:0?1|[rl]))?$/

function piece(model: StudioModel, grip: WeaponGrip) {
  if (byGrip.has(grip.node)) return byGrip.get(grip.node) ?? undefined
  byGrip.set(grip.node, null)
  const nodes = grip.node.children.filter(n => magazineKey.test(canonicalBoneName(n.name)))
  if (nodes.length !== 1) return
  const node = nodes[0], bind = model.rest.get(node), frame = model.rest.get(grip.node)
  if (!bind || !frame) return
  const vertices: Vector3[] = []
  const used = new Set<string>()
  for (const mesh of grip.meshes) {
    if (!(mesh instanceof SkinnedMesh)) continue
    const joint = mesh.skeleton.bones.findIndex(b => b === node), g = mesh.geometry
    const position = g.getAttribute('position'), bones = g.getAttribute('skinIndex'), weights = g.getAttribute('skinWeight')
    if (joint < 0 || !position || !bones || !weights || weights.count !== position.count) continue
    const inv = mesh.skeleton.boneInverses[joint].clone().multiply(mesh.bindMatrix)
    const indices = g.index ? new Set<number>(Array.from(g.index.array as ArrayLike<number>)) : Array.from({ length: position.count }, (_, i) => i)
    for (const i of indices) {
      let share = 0
      for (let k = 0; k < weights.itemSize; k++) if (bones.getComponent(i, k) === joint) share += weights.getComponent(i, k)
      // A similar hierarchy with an empty marker is not a removable piece.
      if (share < .92) continue
      const v = new Vector3().fromBufferAttribute(position, i).applyMatrix4(inv)
      const id = v.toArray().map(x => Math.round(x * 10000)).join(',')
      if (Number.isFinite(v.lengthSq()) && !used.has(id)) {
        vertices.push(v)
        used.add(id)
      }
    }
  }
  if (vertices.length < 3) return
  // Sample the actual authored surface, at a bounded cost per contact.
  const samples = vertices.length <= 256 ? vertices
    : Array.from({ length: 256 }, (_, i) => vertices[Math.floor(i * vertices.length / 256)])
  const bounds = new Box3().setFromPoints(samples)
  const diameter = bounds.getSize(new Vector3()).length()
  if (!(diameter > 1e-6)) return
  const entry = { node, bind, grip: frame, vertices: samples, diameter }
  byGrip.set(grip.node, entry)
  return entry
}

function authoredNames(clip: AnimationClip) {
  let result = movingNames.get(clip)
  if (result) return result
  result = new Set()
  for (const track of clip.tracks) {
    const { nodeName, propertyName } = PropertyBinding.parseTrackName(track.name)
    if (!/^(?:position|quaternion|scale)$/.test(propertyName) || !magazineKey.test(canonicalBoneName(nodeName ?? ''))) continue
    if (track.times.length < 2) continue
    const width = track.getValueSize()
    for (let i = width; i < track.values.length; i++) {
      if (Math.abs(track.values[i] - track.values[i % width]) > 1e-6) {
        result.add(nodeName!)
        break
      }
    }
  }
  movingNames.set(clip, result)
  return result
}

// The reference identity is a unique node under the same selected grip with
// substantial drawn skin, and an exact transform channel in the selected clip.
// This basic slot does not guess a counterpart for multiple/empty pieces.
export function authoredGearBinding(
  clip: AnimationClip | undefined,
  sourceModel: StudioModel,
  sourceGrip: WeaponGrip | undefined,
  targetModel: StudioModel,
  targetGrip: WeaponGrip | undefined,
): AuthoredGearBinding | undefined {
  if (!clip || !sourceGrip || !targetGrip || !sourceModel.animations.includes(clip) || !authoredNames(clip).size) return
  const source = piece(sourceModel, sourceGrip)
  if (!source || !authoredNames(clip).has(source.node.name)) return
  const target = piece(targetModel, targetGrip)
  if (target) return { source, target }
}

export class AuthoredGearMotion {
  private readonly rotation = new Quaternion()
  private readonly position = new Vector3()
  private readonly scale = new Vector3()
  private readonly inverse = new Quaternion()
  private readonly local = new Matrix4()
  private readonly targetFrame = new Matrix4()
  private readonly point = new Vector3()
  private readonly hand = new Vector3()
  private readonly nearest = new Vector3()
  private readonly projected = new Vector3()
  private readonly nativePosition = new Vector3()
  private readonly seatPosition = new Vector3()
  private readonly inverseGrip = new Matrix4()

  transform(binding: AuthoredGearBinding, targetGrip = binding.target.node.parent!.matrixWorld) {
    const { node, bind, grip } = binding.source, target = binding.target
    const same = binding.source === target
    this.position.copy(node.position)
    const src = grip.restWorldScale, dst = target.grip.restWorldScale
    const s = bind.restLocalScale, t = target.bind.restLocalScale
    if (!same) this.position.sub(bind.restLocalPos)
      .multiply(this.scale.set(Math.abs(src.x), Math.abs(src.y), Math.abs(src.z)))
      .divide(this.point.set(Math.max(1e-8, Math.abs(dst.x)), Math.max(1e-8, Math.abs(dst.y)), Math.max(1e-8, Math.abs(dst.z))))
      .add(target.bind.restLocalPos)
    const sourceGrip = node.parent!.matrixWorld
    const determinant = targetGrip.determinantAffine()
    if (Math.abs(determinant) > 1e-15) {
      // Once this piece is physically away from its native socket, the toss
      // belongs to the stage. Turning a differently held donor must not fling
      // the loose piece underground or pivot it around the new socket.
      const span = binding.source.diameter * sourceGrip.getMaxScaleOnAxis()
      const distance = this.seatPosition.copy(bind.restLocalPos).applyMatrix4(sourceGrip)
        .distanceTo(this.nativePosition.setFromMatrixPosition(node.matrixWorld))
      const detached = 1 - smoothContact(distance, Math.max(.25, 2 * span), Math.max(.46, 3 * span))
      if (detached) {
        this.nativePosition.applyMatrix4(this.inverseGrip.copy(targetGrip).invert())
        this.position.lerp(this.nativePosition, detached)
      }
    }
    this.rotation.copy(node.quaternion)
    this.scale.copy(node.scale)
    if (!same) {
      this.rotation.multiply(this.inverse.copy(bind.restLocalQuat).invert()).multiply(target.bind.restLocalQuat).normalize()
      this.scale.set(node.scale.x * t.x / (s.x || 1), node.scale.y * t.y / (s.y || 1), node.scale.z * t.z / (s.z || 1))
    }
    return this.local.compose(this.position, this.rotation, this.scale)
  }

  contact(out: Vector3, binding: AuthoredGearBinding, targetGripWorld: Matrix4, sourceHand: Vector3) {
    const sourceWorld = binding.source.node.matrixWorld
    const { node, bind } = binding.source
    if (!sourceWorld.determinantAffine() || Math.min(
      Math.abs(node.scale.x / (bind.restLocalScale.x || 1)),
      Math.abs(node.scale.y / (bind.restLocalScale.y || 1)),
      Math.abs(node.scale.z / (bind.restLocalScale.z || 1)),
    ) < .05) return 0
    const src = binding.source.vertices
    let distance = Infinity, i = -1
    for (let k = 0; k < src.length; k++) {
      const d = this.point.copy(src[k]).applyMatrix4(sourceWorld).distanceToSquared(sourceHand)
      if (d < distance) { i = k; distance = d }
    }
    const weight = smoothContact(Math.sqrt(distance), .052, .087)
    if (!weight || i < 0) return 0
    this.targetFrame.multiplyMatrices(targetGripWorld, this.transform(binding, targetGripWorld))
    if (!this.targetFrame.determinantAffine()) return 0
    // Carry the source palm's small offset from actual skin. If the replacement
    // piece has different proportions, use its own nearest real surface.
    this.projected.copy(src[i]).applyMatrix4(this.targetFrame)
    distance = Infinity
    for (const v of binding.target.vertices) {
      const d = this.point.copy(v).applyMatrix4(this.targetFrame).distanceToSquared(this.projected)
      if (d < distance) { this.nearest.copy(this.point); distance = d }
    }
    const tangent = this.hand.copy(src[i]).applyMatrix4(sourceWorld)
    this.hand.subVectors(sourceHand, tangent).clampLength(0, .055)
    out.copy(this.nearest).add(this.hand)
    return weight
  }

  apply(binding: AuthoredGearBinding) {
    if (binding.source === binding.target) return
    const n = binding.target.node
    this.transform(binding)
    n.position.copy(this.position)
    n.quaternion.copy(this.rotation)
    n.scale.copy(this.scale)
    n.updateWorldMatrix(false, true)
  }
}
