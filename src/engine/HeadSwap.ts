import { Matrix4, Mesh, Quaternion, SkinnedMesh, Vector3, type BufferGeometry, type Object3D } from 'three'
import type { StudioModel } from './ModelLoader'
import { propHeadwear } from './PropManager'
import { canonicalBoneName, classifyBone } from './RigDefinition'
import { bindMouthTransfer } from './RetargetEngine'
import { applyMouthCue } from './RecastTrack'
import { applyNativeMouth, releaseNativeMouth } from './NativeMotionEvents'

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
    if (!(mesh instanceof SkinnedMesh) || names.length !== 1 || !(bodyLayer.test(names[0]) || /_alpha$/i.test(names[0]))) continue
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

// Halo rigs and companion subtrees can carry another identically named humanoid
// head. Choose the pivot referenced by the actual face/hair primitive; two
// independently weighted performers are not one detachable head.
function resolveHead(model: StudioModel, layers: Set<Mesh>) {
  const candidates = [...model.rest.keys()].filter(n => canonicalBoneName(n.name) === 'bip001_head' ||
    (typeof n.userData?.name === 'string' && canonicalBoneName(n.userData.name) === 'bip001_head'))
  if (candidates.length < 2) return candidates[0]
  const owner = new Map<Object3D, Object3D>()
  for (const h of candidates) h.traverse(n => owner.set(n,h))
  const used = new Set<Object3D>()
  for (const mesh of layers) {
    if (!(mesh instanceof SkinnedMesh)) {
      for (let p: Object3D | null = mesh.parent; p; p=p.parent) {
        const h=owner.get(p); if (h) { used.add(h); break }
      }
      continue
    }
    const g=mesh.geometry, ids=g.getAttribute('skinIndex'), weights=g.getAttribute('skinWeight')
    if (!ids || !weights || ids.count !== weights.count) continue
    const owners=mesh.skeleton.bones.map(b=>owner.get(b)), ix=g.index
    if (!owners.some(Boolean)) continue
    for (let i=0,n=ix?.count ?? ids.count;i<n;i++) {
      const v=ix ? ix.getX(i) : i
      for(let k=0;k<Math.min(ids.itemSize,weights.itemSize);k++) {
        const h=owners[ids.getComponent(v,k)]
        if(h && weights.getComponent(v,k)>1e-5) used.add(h)
      }
      if(used.size>1) return undefined
    }
  }
  return used.size===1 ? [...used][0] : undefined
}

export function headLayers(model: StudioModel) {
  const layers = new Set<Mesh>(model.mouthMeshes)
  let face = false, hair = false, eyes = false, body = false
  for (const mesh of model.bodyMeshes) {
    const names = model.materialNames(mesh)
    // Only complete face layers are hidden here. Body islands are handled separately.
    if (!names.length || !names.every(name => headLayer.test(name) || eyeLayer.test(name))) {
      if (names.some(name => bodyLayer.test(name))) body = true
      continue
    }
    face ||= names.some(name => /(?:^|_)face(?:_?\d+)?$/i.test(name))
    hair ||= names.some(name => /(?:^|_)hair(?:_?\d+)?$/i.test(name))
    eyes ||= names.some(name => eyeLayer.test(name))
    layers.add(mesh)
  }
  if (body && face && hair && eyes) {
    const head=resolveHead(model,layers)
    if (head) return { head, layers }
  }
}

// Reuse a motion's head descendants only for two instances of the exact same asset.
// Match original sibling path and bind TRS; do not guess ear/hair names across outfits.
export function authoredHeadPairs(src: StudioModel, srcHead: Object3D, dst: StudioModel, dstHead: Object3D) {
  const pairs: [Object3D,Object3D][]=[]
  const label=(n:Object3D)=>typeof n.userData?.name==='string' ? n.userData.name : n.name
  const children=(n:Object3D,m:StudioModel)=>n.children.filter(c=>m.rest.has(c)&&!(c instanceof Mesh))
  const visit=(s:Object3D,d:Object3D)=>{
    const sc=children(s,src), dc=children(d,dst)
    for (let i=0;i<sc.length;i++) {
      const a=sc[i], b=dc[i]
      if (!b || a.type!==b.type || label(a)!==label(b) || /halo|weapon|camera/i.test(label(a)) ||
          classifyBone(canonicalBoneName(label(a)))==='face') continue
      const x=src.rest.get(a)!, y=dst.rest.get(b)!
      if (x.restLocalPos.distanceToSquared(y.restLocalPos)>1e-10 ||
          x.restLocalScale.distanceToSquared(y.restLocalScale)>1e-10 ||
          Math.abs(1-Math.abs(x.restLocalQuat.dot(y.restLocalQuat)))>1e-5) continue
      pairs.push([a,b]); visit(a,b)
    }
  }
  visit(srcHead,dstHead)
  return pairs
}

// Anchor the complete donor skin at the actor's head pivot. This preserves bind
// distances, expression helpers and outlines without reparenting skinned bones.
export class HeadSwap {
  private readonly donorHead: Object3D
  private authoredSource?: StudioModel
  private authoredPairs: [Object3D,Object3D][]=[]
  private readonly head: Object3D
  private readonly hidden: Set<Mesh>
  private readonly headwear = new Map<Mesh, string>()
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
    const validBind = (model: StudioModel, head: Object3D) => {
      const r=model.rest.get(head)!
      return r.restWorldPos.toArray().every(Number.isFinite) && r.restWorldQuat.toArray().every(Number.isFinite) &&
        r.restWorldScale.toArray().every(v=>Number.isFinite(v) && Math.abs(v)>1e-8)
    }
    if (!validBind(actor,to.head) || !validBind(donor,from.head)) throw Error('invalid_head_pivot')
    this.transferMouth = bindMouthTransfer(actor, donor)
    this.head = to.head
    this.donorHead = from.head
    this.hidden = to.layers
    const bind = actor.rest.get(to.head)!
    this.inverseBind.copy(bind.restWorldQuat).invert()
    this.inverseScale.setScalar(1).divide(bind.restWorldScale)
    if (!this.inverseScale.toArray().every(Number.isFinite)) throw Error('invalid_head_pivot')
    const center = donor.rest.get(from.head)!.restWorldPos
    this.pivot.makeTranslation(-center.x, -center.y, -center.z)
    const faceHelpers=(head:Object3D, m:StudioModel)=>{
      const result=new Map<string,Object3D|null>()
      head.traverse(node=>{
        const raw=typeof node.userData.name==='string'?node.userData.name:node.name
        const key=canonicalBoneName(raw)
        if(m.rest.has(node)&&!(node instanceof Mesh)&&classifyBone(key)==='face')
          result.set(key,result.has(key)?null:node)
      })
      return result
    }
    const helpers=faceHelpers(to.head,actor)
    for(const [key,dst] of faceHelpers(from.head,donor)) {
      const src=helpers.get(key)
      if(src&&dst)this.face.push([src,dst])
    }
    const accessories = selectHeadAccessories(donor, from.head, true)
    const body = selectHeadAccessories(actor, to.head, false)
    this.restoreAccessories = () => { body.restore(); accessories.restore() }
    const wearable=propHeadwear(donor)
    for (const mesh of donor.propMeshes) {
      const name=donor.meshGroups.get(mesh)
      if (name && wearable.has(name)) this.headwear.set(mesh,name)
    }
    for (const mesh of donor.meshGroups.keys())
      donor.setPartEnabled(mesh, from.layers.has(mesh) || accessories.has(mesh) || this.headwear.has(mesh))
    for (const mesh of this.hidden) actor.setHeadSwapExcluded(mesh, true)
    donor.root.matrixAutoUpdate = false
  }

  private setAuthoredSource(src?: StudioModel) {
    if (src===this.authoredSource) return
    // A different motion/target must not inherit the previous last ear or hair pose.
    for (const [,n] of this.authoredPairs) {
      const r=this.donor.rest.get(n)!
      n.position.copy(r.restLocalPos); n.quaternion.copy(r.restLocalQuat); n.scale.copy(r.restLocalScale)
    }
    this.authoredSource=src
    const from=src && headLayers(src)
    this.authoredPairs=from && src ? authoredHeadPairs(src,from.head,this.donor,this.donorHead) : []
  }

  sample(tile?: number | null, exactNative=false, sameMotionProps?: Readonly<Record<string, boolean>>, exactHeadMotion?: StudioModel, motionWearsDefault=false) {
    const stage = this.donor.root.parent
    if (!stage) return
    this.head.updateWorldMatrix(true, false)
    this.frame.copy(stage.matrixWorld).invert().multiply(this.head.matrixWorld)
    // A released or collapsed actor must not leave an orphan head or a NaN quaternion.
    const det=this.frame.determinant()
    this.donor.root.visible=this.actor.root.visible && Number.isFinite(det) && Math.abs(det)>1e-14
    if (!this.donor.root.visible) return
    for (const [mesh,name] of this.headwear)
      this.donor.setHeadSwapExcluded(mesh, motionWearsDefault || sameMotionProps?.[name] !== undefined)
    this.frame.decompose(this.position, this.rotation, this.scale)
    this.rotation.multiply(this.inverseBind).normalize()
    this.scale.multiply(this.inverseScale)
    this.donor.root.matrix.compose(this.position, this.rotation, this.scale).multiply(this.pivot)
    this.setAuthoredSource(exactHeadMotion)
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
    for (const [s,d] of this.authoredPairs) {
      const q=s.quaternion, p=s.position, z=s.scale
      if (!Number.isFinite(p.x+p.y+p.z+z.x+z.y+z.z+q.x+q.y+q.z+q.w) || q.lengthSq()<1e-12) {
        const r=this.donor.rest.get(d)!
        d.position.copy(r.restLocalPos); d.quaternion.copy(r.restLocalQuat); d.scale.copy(r.restLocalScale)
      } else {
        d.position.copy(p); d.quaternion.copy(q).normalize(); d.scale.copy(z)
      }
    }
    releaseNativeMouth(this.donor)
    if (tile === undefined) this.transferMouth()
    else if (exactNative) applyNativeMouth(this.donor,tile,true)
    else applyMouthCue(this.donor, tile)
    this.donor.root.updateMatrixWorld(true)
  }

  dispose() {
    this.restoreAccessories()
    for (const mesh of this.hidden) this.actor.setHeadSwapExcluded(mesh, false)
    this.donor.root.removeFromParent()
    this.donor.dispose()
  }
}
