import { AnimationClip, MathUtils, Matrix4, Object3D, Quaternion, SkinnedMesh, Vector3, type Mesh } from 'three'

export const trainPanelName = /^bone_dress(?:cover|ribborn)?_(?:b|bl|br|l|r|fl|fr|f|body)_\d+$/i
const plate = ['bone_dresscover_b_03','bone_dress_bl_03','bone_dress_br_03']
const locomotion = /(?:^|_)(?:move_(?:ing|start|end)|(?:cafe_)?walk|run)(?:_|$)/i
const tracked = (clip: AnimationClip) => new Set(clip.tracks.map(t=>t.name.slice(0,t.name.lastIndexOf('.')).toLowerCase()))

const groundClip=new WeakMap<AnimationClip,boolean>()
export function isTrainWalk(clip?: AnimationClip) {
  if(!clip)return false
  const cached=groundClip.get(clip)
  if(cached!==undefined)return cached
  // Another dress might author the same whole skirt: never layer our reference over those tracks.
  const yes=locomotion.test(clip.name)&&!/(?:^|_)(?:ex\d*|cutin|skill|jump|fall)(?:_|$)/i.test(clip.name)&&!clip.tracks.some(t=>trainPanelName.test(t.name.slice(0,t.name.lastIndexOf('.'))))
  groundClip.set(clip,yes)
  return yes
}

// A bone palette can list unused joints. Resolve real, nonzero influences before
// enabling the flattened support rig; this is called only after matching the
// three original walk panel channels, not for every loaded performer.
export function weightedTrainTips(meshes:readonly Mesh[], tips:readonly Object3D[]) {
  const found=new Set<Object3D>()
  for(const mesh of meshes) {
    if(!(mesh instanceof SkinnedMesh))continue
    const bones=mesh.skeleton.bones
    if(!tips.some(t=>bones.includes(t as typeof bones[number])))continue
    const indices=mesh.geometry.getAttribute('skinIndex'), weights=mesh.geometry.getAttribute('skinWeight')
    if(!indices||!weights)continue
    for(let v=0;v<weights.count;v++)for(let i=0;i<weights.itemSize;i++) {
      if(weights.getComponent(v,i)<1e-5)continue
      const bone=bones[indices.getComponent(v,i)]
      if(tips.includes(bone))found.add(bone)
    }
    if(tips.every(t=>found.has(t)))return true
  }
  return false
}

export function floorTrainSupport(y:number, hipY:number, floor:number) {
  if(hipY-floor<0.08)return 0
  return MathUtils.smoothstep((hipY-y)/(hipY-floor),.18,.70)
}

interface ReferenceRig {
  byKey: ReadonlyMap<string,{node:Object3D}>
  byName: ReadonlyMap<string,{node:Object3D}>
  player:{dispose():void}
  sample(clip:AnimationClip,time:number):void
}

// A flattened, floor-length costume (e.g. the CH0259 cafe train) has many
// independent, body-weighted panels beside the biped. Its own walk already
// contains the trailing shape and folds. Carry the waist with the new pelvis,
// but the floor end with the actor's own animated walk + planar root motion.
export class FloorTrain {
  readonly nodes = new Map<Object3D,{ref:Object3D;weight:number}>()
  private hipRef:Object3D
  private readonly p=new Vector3();private readonly refP=new Vector3();private readonly q=new Quaternion()
  private readonly pos=new Vector3();private readonly rot=new Quaternion();private readonly scale=new Vector3()
  private readonly fromPos=new Vector3();private readonly fromRot=new Quaternion();private readonly fromScale=new Vector3()
  private readonly rel=new Matrix4();private readonly work=new Matrix4()
  private valid=false
  private dy=0
  private size=1
  private constructor(private rig:ReferenceRig,private walk:AnimationClip,private hip:Object3D,hipRef:Object3D) {this.hipRef=hipRef}
  static build(reference:ReferenceRig,walk:AnimationClip,detached:ReadonlySet<Object3D>,hip:Object3D,hasSkin:(tips:readonly Object3D[])=>boolean) {
    const hr=reference.byKey.get('bip001_pelvis')?.node
    if(!hr || walk.duration<=0)return
    const names=tracked(walk), refs=new Map([...detached].map(n=>[n.name.toLowerCase(),n]))
    if(!plate.every(n=>names.has(n)&&refs.has(n)))return
    if(!hasSkin(plate.map(name=>refs.get(name)!)))return
    const top=hr.matrixWorld.elements[13], tmp=new Vector3(), cur=new Vector3(),hp=tmp.setFromMatrixPosition(hr.matrixWorld)
    // Require a real on-the-floor trailing arc in the actor's authored pose,
    // not just a bone called "dress". Short and branched skirts are not adopted.
    let reach=0, floor=Infinity
    for(const name of plate) {
      const ref=reference.byName.get(refs.get(name)!.name)?.node
      if(!ref)return
      cur.setFromMatrixPosition(ref.matrixWorld)
      reach=Math.max(reach,Math.hypot(cur.x-hp.x,cur.z-hp.z));floor=Math.min(floor,cur.y)
    }
    if(top<.08 || reach<.65*(top-floor) || floor>top*.20)return
    const train=new FloorTrain(reference,walk,hip,hr)
    for(const node of detached) {
      if(!trainPanelName.test(node.name)||!names.has(node.name.toLowerCase()))continue
      const ref=reference.byName.get(node.name)?.node
      if(!ref)continue
      const weight=floorTrainSupport(ref.matrixWorld.elements[13],top,floor)
      if(weight>.001)train.nodes.set(node,{ref,weight})
    }
    return train.nodes.size?train:undefined
  }
  sample(phase:number) {this.rig.sample(this.walk,MathUtils.clamp(phase,0,1)*this.walk.duration)}
  prepare(invStage:Matrix4,offsetY:number) {
    this.rel.multiplyMatrices(invStage,this.hip.matrixWorld)
    const det=this.rel.determinant(),refDet=this.hipRef.matrixWorld.determinant()
    this.valid=Number.isFinite(det)&&Number.isFinite(refDet)&&Math.abs(det)>1e-15&&Math.abs(refDet)>1e-15
    if(!this.valid)return
    this.rel.decompose(this.p,this.q,this.scale)
    this.hipRef.matrixWorld.decompose(this.refP,this.rot,this.fromScale)
    this.size=this.fromScale.length()>1e-6?this.scale.length()/this.fromScale.length():1
    this.q.multiply(this.rot.invert())
    this.q.set(0,this.q.y,0,this.q.w)
    if(this.q.lengthSq()<1e-12)this.q.identity();else this.q.normalize()
    this.dy=offsetY
  }
  blend(node:Object3D,ordinary:Matrix4,stage:Matrix4,invStage:Matrix4) {
    const panel=this.nodes.get(node)
    if(!panel||!this.valid)return
    const {ref,weight}=panel
    ref.matrixWorld.decompose(this.pos,this.rot,this.scale)
    this.pos.sub(this.refP).multiplyScalar(this.size).applyQuaternion(this.q)
    this.pos.x+=this.p.x;this.pos.z+=this.p.z
    // Preserve the author's near-floor heights. Scene lift, slot transforms
    // and user root elevation still carry the whole garment; this is never
    // activated for jumps, skills or EX, even if their clip contains gait keys.
    this.pos.y+=this.refP.y*this.size+this.dy
    this.rot.premultiply(this.q);this.scale.multiplyScalar(this.size)
    if(weight<1) {
      this.rel.multiplyMatrices(invStage,ordinary).decompose(this.fromPos,this.fromRot,this.fromScale)
      this.pos.lerp(this.fromPos,1-weight);this.rot.slerp(this.fromRot,1-weight);this.scale.lerp(this.fromScale,1-weight)
    }
    ordinary.multiplyMatrices(stage,this.work.compose(this.pos,this.rot,this.scale))
  }
  dispose(){this.rig.player.dispose()}
}
