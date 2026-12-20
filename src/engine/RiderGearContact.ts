import { Matrix4, Quaternion, Vector3, SkinnedMesh, type Object3D, type AnimationClip, type KeyframeTrack } from 'three'
import type { StudioModel } from './ModelLoader'

type Channel='position'|'quaternion'|'scale'
type Sample={evaluate(t:number):ArrayLike<number>}
type Curves=Partial<Record<Channel,Sample>>
const xyz=new Vector3(), size=new Vector3(), rot=new Quaternion()

// Sample a handful of local joints from the target's original GLB without
// playing or disturbing its live actor, active AnimationMixer or user edits.
class NativePose {
  private readonly curves=new Map<Object3D,Curves>()
  private readonly cache=new Map<Object3D,Matrix4>()
  private readonly current=new Set<Object3D>()
  private t=0
  constructor(readonly model:StudioModel,readonly clip:AnimationClip) {
    const byName=new Map<string,Object3D|null>()
    for(const o of model.rest.keys())byName.set(o.name,byName.has(o.name)?null:o)
    for(const track of clip.tracks) {
      const i=track.name.lastIndexOf('.'), prop=track.name.slice(i+1) as Channel, n=byName.get(track.name.slice(0,i))
      if(!n||!['position','quaternion','scale'].includes(prop))continue
      const curves=this.curves.get(n)??{}
      curves[prop]=(track as KeyframeTrack & {createInterpolant():Sample}).createInterpolant()
      this.curves.set(n,curves)
    }
  }
  at(time:number) {this.t=time;this.current.clear();return this}
  world(n:Object3D):Matrix4 {
    let mat=this.cache.get(n)
    if(!mat){mat=new Matrix4();this.cache.set(n,mat)}
    if(this.current.has(n))return mat
    const parent=n.parent&&this.model.rest.has(n.parent)?this.world(n.parent):undefined
    const r=this.model.rest.get(n)!, c=this.curves.get(n)
    const p=c?.position?.evaluate(this.t),q=c?.quaternion?.evaluate(this.t),s=c?.scale?.evaluate(this.t)
    if(p)xyz.set(p[0],p[1],p[2]);else xyz.copy(r.restLocalPos)
    if(q)rot.set(q[0],q[1],q[2],q[3]).normalize();else rot.copy(r.restLocalQuat)
    if(s)size.set(s[0],s[1],s[2]);else size.copy(r.restLocalScale)
    mat.compose(xyz,rot,size)
    if(parent)mat.premultiply(parent)
    this.current.add(n)
    return mat
  }
}
interface BindPoint { v:Vector3; indices:number[];weights:number[] }
function verts(mesh:SkinnedMesh, gear:Set<Object3D>) {
  const g=mesh.geometry, ids=g.attributes.skinIndex,w=g.attributes.skinWeight,out:BindPoint[]=[]
  if(!ids||!w||!g.index)return out
  for(const i of new Set<number>(g.index.array)){
    const indices:number[]=[],weights:number[]=[];let mixed=false
    for(let j=0;j<w.itemSize;j++){
      const weight=w.getComponent(i,j)
      if(weight<=0)continue
      const k=ids.getComponent(i,j)
      if(!gear.has(mesh.skeleton.bones[k])){mixed=true;break}
      indices.push(k);weights.push(weight)
    }
    if(!mixed&&weights.length)out.push({v:new Vector3().fromBufferAttribute(g.attributes.position,i).applyMatrix4(mesh.bindMatrix),indices,weights})
  }
  return out
}
function closest(mesh:SkinnedMesh,points:BindPoint[],pose:NativePose,bones:Object3D[]) {
  const skin=mesh.skeleton
  const transforms=skin.bones.map((b,i)=>pose.world(b).clone().multiply(skin.boneInverses[i]))
  const local=pose.world(mesh).clone().multiply(mesh.bindMatrixInverse)
  const controls=bones.map(b=>new Vector3().setFromMatrixPosition(pose.world(b)))
  const distances=bones.map(()=>Infinity),p=new Vector3(),tmp=new Vector3()
  for(const {v,indices,weights} of points){
    p.set(0,0,0)
    for(let j=0;j<indices.length;j++)p.addScaledVector(tmp.copy(v).applyMatrix4(transforms[indices[j]]),weights[j])
    p.applyMatrix4(local)
    controls.forEach((c,i)=>{distances[i]=Math.min(distances[i],p.distanceTo(c))})
  }
  return distances
}
export class RiderGearContact {
  private readonly poses=new WeakMap<AnimationClip,NativePose>()
  private readonly scratch=new Matrix4()
  private readonly inverse=new Matrix4()
  private constructor(readonly model:StudioModel,readonly gear:Object3D,readonly support:Object3D){}
  static from(model:StudioModel,vehicle:Object3D,rawGear:Set<Object3D>,idle?:AnimationClip) {
    if(!idle||!rawGear.size)return
    const roots=[...rawGear].filter(o=>o.parent&&!rawGear.has(o.parent))
    if(roots.length!==1)return
    const wrap=(name:string)=>[...model.rest.keys()].filter(x=>x.name.replaceAll(' ','_')===name)
    const right=wrap('Bip001_R_Hand'),left=wrap('Bip001_L_Hand')
    if(right.length!==1||left.length!==1)return
    const controls=[right[0],left[0],vehicle], pose=new NativePose(model,idle)
    const weights=model.bodyMeshes.filter((m):m is SkinnedMesh=>m instanceof SkinnedMesh).map(mesh=>({mesh,points:verts(mesh,rawGear)})).filter(x=>x.points.length)
    if(!weights.length)return
    let support:number|undefined
    for(const frac of [.14,.42,.76]){
      pose.at(idle.duration*frac)
      const distances=controls.map(()=>Infinity)
      for(const {mesh,points} of weights)closest(mesh,points,pose,controls).forEach((v,i)=>distances[i]=Math.min(distances[i],v))
      const ranked=distances.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v)
      if(ranked[0].v>.20||ranked[1].v-ranked[0].v<.018||(support!==undefined&&ranked[0].i!==support))return
      support=ranked[0].i
    }
    if(support===undefined)return
    const result=new RiderGearContact(model,roots[0],controls[support]);result.poses.set(idle,pose);return result
  }
  apply(own:AnimationClip|undefined,phase:number) {
    const parent=this.gear.parent
    if(!own||!parent)return
    let p=this.poses.get(own)
    if(!p){p=new NativePose(this.model,own);this.poses.set(own,p)}
    p.at(Math.max(0,Math.min(1,phase))*own.duration)
    this.support.updateWorldMatrix(true,false);parent.updateWorldMatrix(true,false)
    const native=p.world(this.support)
    if(![native.determinant(),parent.matrixWorld.determinant()].every(x=>Number.isFinite(x)&&Math.abs(x)>1e-10))return
    // Preserve the target's rendered grip (AR right hand, SG left hand, MG
    // bike-mounted), instead of transplanting an incompatible socket offset.
    this.scratch.copy(this.support.matrixWorld).multiply(this.inverse.copy(native).invert()).multiply(p.world(this.gear))
    this.scratch.premultiply(this.inverse.copy(parent.matrixWorld).invert())
    this.scratch.decompose(this.gear.position,this.gear.quaternion,this.gear.scale)
    this.gear.updateWorldMatrix(false,true)
  }
}
