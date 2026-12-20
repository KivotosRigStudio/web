import { BufferGeometry, Mesh, Quaternion, Vector3, SkinnedMesh, type AnimationClip, type KeyframeTrack, type Object3D } from 'three'
import type { RestTransform, StudioModel } from './ModelLoader'
import { RiderGearContact } from './RiderGearContact'
import { canonicalBoneName, classifyBone as bodyPart, type RigSettings } from './RigDefinition'

// A mounted NPC can put the student, bike, flag and handheld prop in ONE
// skinned/material primitive. Dropping the whole mesh removes the student.
// Recognize a rider ABOVE a humanoid and two independent, weighted wheel
// branches. Never infer a vehicle from an outfit/actor's filename.
const k=(o:Object3D)=>canonicalBoneName(typeof o.userData?.name==='string'?o.userData.name:o.name)
function under(node:Object3D|undefined, top:Object3D) {
  for(let n:Object3D|null|undefined=node;n;n=n.parent)if(n===top)return true
  return false
}
const row=(n:Object3D, key:string)=>{
  let found:Object3D|undefined,duplicate=false
  n.traverse(o=>{if(k(o)===key){if(found)duplicate=true;else found=o}})
  return duplicate?undefined:found
}
interface Layout { frame:Object3D; seat:Object3D; rider:Object3D; front:Object3D; back:Object3D; gear:Set<Object3D>; flag:Set<Object3D> }
function structure(m:StudioModel):Layout|undefined {
  const rider=row(m.root,'bip001'),seat=rider?.parent,frame=seat?.parent
  if(!rider||!seat||!frame||k(seat)!=='character_root'||k(frame)!=='bone_body')return
  const front=row(frame,'bone_f_wheel_rot'),back=row(frame,'bone_b_wheel_rot')
  if(!front||!back||front===back||under(front,seat)||under(back,seat)||under(front,back)||under(back,front))return
  const gear=new Set<Object3D>(),flag=new Set<Object3D>()
  rider.traverse(o=>{if(/^bip001_weapon(?:_[lr0-9]+)*$/.test(k(o)))o.traverse(c=>gear.add(c))})
  for(const offRider of seat.children) {
    if(offRider===rider)continue
    offRider.traverse(o=>{if(/^bone_flagpole(?:_\d+)?$/.test(k(o)))o.traverse(c=>flag.add(c))})
  }
  return {frame,seat,rider,front,back,gear,flag}
}
function classifyBone(b:Object3D|undefined,r:Layout):0|1|2 {
  if(!b)return 0
  if(r.gear.has(b))return 2
  if(r.flag.has(b)||under(b,r.frame)&&!under(b,r.seat))return 1
  return 0
}
interface Partition { keep:number[]; originalCount:number; vehicle:number; gear:number; wheelHits:number }
/** Actor+unknown/mixed triangles are always retained. Only completely
 * positively weighted, indexed prop/vehicle triangles can be detached. */
export function partitionRider(mesh:SkinnedMesh, r:Layout):Partition|undefined {
  const g=mesh.geometry, ix=g.index, ids=g.getAttribute('skinIndex'), w=g.getAttribute('skinWeight')
  if(!ix||!ix.count||ix.count%3||!ids||!w||ids.count!==w.count||ids.itemSize!==w.itemSize||
      g.drawRange.start!==0||g.drawRange.count<ix.count||g.groups.length>1||
      g.groups.some(v=>v.start!==0||v.count!==ix.count))return
  const kinds=mesh.skeleton.bones.map(b=>classifyBone(b,r))
  if(!kinds.includes(1))return
  const isWheel=mesh.skeleton.bones.map(b=>under(b,r.front)?1:under(b,r.back)?2:0)
  const vertex=new Int8Array(ids.count).fill(-1), wheel=new Uint8Array(ids.count)
  function which(i:number) {
    if(!Number.isInteger(i)||i<0||i>=ids.count)return 0
    if(vertex[i]>=0)return vertex[i]
    let type=0,amt=0,seen=false,mixed=false
    for(let j=0;j<w.itemSize;j++) {
      const weight=w.getComponent(i,j)
      if(!Number.isFinite(weight)||weight<0){mixed=true;continue}
      if(!weight)continue
      const joint=ids.getComponent(i,j),q=kinds[joint]??0
      if(!seen)type=q; else if(q!==type)mixed=true
      seen=true;amt+=weight;wheel[i]|=isWheel[joint]??0
    }
    return vertex[i]=seen&&amt>=.999&&!mixed?type:0
  }
  const keep:number[]=[]
  let vehicle=0,gear=0,wheelHits=0
  for(let i=0;i<ix.count;i+=3){
    const a=ix.getX(i),b=ix.getX(i+1),c=ix.getX(i+2),x=which(a),y=which(b),z=which(c)
    if(x===1&&y===1&&z===1){vehicle+=3;wheelHits|=wheel[a]|wheel[b]|wheel[c]}
    else if(x===2&&y===2&&z===2)gear+=3
    else keep.push(a,b,c)
  }
  if(!keep.length||!vehicle||wheelHits!==3)return
  return {keep,vehicle,gear,wheelHits,originalCount:ix.count}
}
type Part={mesh:SkinnedMesh;orig:BufferGeometry;onlyRider:BufferGeometry}
function filtered(orig:BufferGeometry,keep:number[]) {
  // Independent index, same vertex/morph/cloth attributes: no mutation of the
  // underlying source GLB or any other active instance of the same student.
  const out=new BufferGeometry()
  for(const [name,value] of Object.entries(orig.attributes))out.setAttribute(name,value)
  out.morphAttributes={...orig.morphAttributes}
  out.morphTargetsRelative=orig.morphTargetsRelative
  out.setIndex(keep)
  for(const g of orig.groups)out.addGroup(0,keep.length,g.materialIndex)
  return out
}
function set(p:Part,from:BufferGeometry,to:BufferGeometry) {
  if(p.mesh.geometry!==from)return
  for(const hull of p.mesh.children)if(hull instanceof Mesh&&hull.userData.isOutline&&hull.geometry===from)hull.geometry=to
  p.mesh.geometry=to
}
type Sampler={evaluate(t:number):ArrayLike<number>}
type Channel='position'|'quaternion'|'scale'
type LocalExtra={node:Object3D;rest:RestTransform;position:Vector3;quaternion:Quaternion;scale:Vector3;touched:boolean}
type ExtraPose={dt:number;tracks:Map<Object3D,Partial<Record<Channel,Sampler>>>}
type Link={a:Object3D;s:Object3D;ra:RestTransform;rs:RestTransform;p:Vector3;q:Quaternion;scale:Vector3;touched:boolean}
function riderRoot(l:Layout) {
  let top=l.frame
  for(const ancestor of ['bone_body_rot','bone_move','bone_root']){
    if(!top.parent||k(top.parent)!==ancestor)return
    top=top.parent
  }
  return top
}
// Path identity inside this proven bike/performer skeleton. Identically named
// sockets on another character or part of a different outfit do not qualify.
function typedPaths(root:Object3D) {
  const paths=new Map<string,Object3D|null>()
  function add(o:Object3D,path:string) {
    if(o instanceof Mesh) return
    const next=path+'/'+k(o)
    paths.set(next,paths.has(next)?null:o)
    for(const c of o.children)add(c,next)
  }
  add(root,'')
  return paths
}
export class RiderGeometry {
  private readonly parts:Part[]=[]
  private driverKeys?:Set<string>
  private readonly pose:Link[]=[]
  private readonly ownExtra:LocalExtra[]=[]
  private readonly ownPose=new WeakMap<AnimationClip,ExtraPose>()
  private readonly nativeActions=new Map<string,AnimationClip>()
  private sourcePrefix=''
  private contact?:RiderGearContact
  private anchor?:Object3D
  private actorRoot?:Object3D
  private mirroredRootX?:number
  private deltaQ=new Quaternion()
  private readonly drive=new WeakMap<AnimationClip,boolean>()
  constructor(actor:StudioModel,driver:StudioModel) {
    if(actor===driver)return
    const r=structure(actor)
    if(!r)return
    for(const mesh of actor.bodyMeshes){
      if(!(mesh instanceof SkinnedMesh))continue
      const group=partitionRider(mesh,r)
      if(group)this.parts.push({mesh,orig:mesh.geometry,onlyRider:filtered(mesh.geometry,group.keep)})
    }
    if(!this.parts.length)return
    const d=structure(driver)
    if(d&&driver.bodyMeshes.some(m=>m instanceof SkinnedMesh&&!!partitionRider(m,d))) {
      const sr=riderRoot(d),ar=riderRoot(r)
      if(!sr||!ar)return
      const source=typedPaths(sr)
      const seam=new Set<Object3D>()
      if(r.flag.size && !d.flag.size){
        // AR's acc_bone carries its flag; on its siblings that identically
        // named helper is empty or absent. Those are not the same object.
        for(const o of r.flag)for(let n:Object3D|null=o;n&&n!==r.seat;n=n.parent)seam.add(n)
      }
      for(const node of seam) {
        const rest=actor.rest.get(node)
        if(rest)this.ownExtra.push({node,rest,position:new Vector3(),quaternion:new Quaternion(),scale:new Vector3(),touched:false})
      }
      const actorPrefix=k(ar.parent!)+'_'
      this.sourcePrefix=k(sr.parent!)+'_'
      for(const clip of actor.animations){
        const n=canonicalBoneName(clip.name)
        if(n.startsWith(actorPrefix))this.nativeActions.set(n.slice(actorPrefix.length),clip)
      }
      this.contact=RiderGearContact.from(actor,r.frame,r.gear,this.nativeActions.get('normal_idle'))
      for(const [path,a] of typedPaths(ar)){
        const s=source.get(path), ra=a&&actor.rest.get(a),rs=s&&driver.rest.get(s)
        if(!a||!s||!ra||!rs||seam.has(a)||[rs.restLocalScale.x,rs.restLocalScale.y,rs.restLocalScale.z].some(x=>!Number.isFinite(x)||Math.abs(x)<1e-8))continue
        this.pose.push({a,s,ra,rs,p:new Vector3(),q:new Quaternion(),scale:new Vector3(),touched:false})
      }
      // Do not migrate an incompletely bound generic motorcycle rig.
      if(![ar,r.frame,r.seat,r.rider,r.front,r.back].every(o=>this.pose.some(j=>j.a===o))) {this.pose.length=0;return}
      this.anchor=ar
      this.actorRoot=actor.root
      this.driverKeys=new Set<string>()
      for(const n of [d.frame,d.front,d.back])this.driverKeys.add(n.name)
    }
  }
  private extrasFor(clip:AnimationClip) {
    const cached=this.ownPose.get(clip)
    if(cached)return cached
    const key=canonicalBoneName(clip.name)
    const orig=key.startsWith(this.sourcePrefix)?this.nativeActions.get(key.slice(this.sourcePrefix.length)):undefined
    const own=orig??this.nativeActions.get('normal_idle')
    const joints=new Map(this.ownExtra.map(e=>[e.node.name,e.node]))
    const pose:ExtraPose={dt:own?.duration??0,tracks:new Map()}
    for(const t of own?.tracks??[]){
      const off=t.name.lastIndexOf('.'),n=joints.get(t.name.slice(0,off)),prop=t.name.slice(off+1) as Channel
      if(!n||!(prop==='position'||prop==='quaternion'||prop==='scale'))continue
      const rec=pose.tracks.get(n)??{}
      rec[prop]=(t as KeyframeTrack & {createInterpolant():Sampler}).createInterpolant()
      pose.tracks.set(n,rec)
    }
    this.ownPose.set(clip,pose)
    return pose
  }
  releasePose(){
    if(this.actorRoot&&this.mirroredRootX!==undefined){
      this.actorRoot.scale.x=this.mirroredRootX;this.actorRoot.updateWorldMatrix(true,true);this.mirroredRootX=undefined
    }
    for(const e of this.ownExtra)if(e.touched){
      e.node.position.copy(e.position);e.node.quaternion.copy(e.quaternion);e.node.scale.copy(e.scale);e.touched=false
    }
    for(const l of this.pose)if(l.touched){
      l.a.position.copy(l.p);l.a.quaternion.copy(l.q);l.a.scale.copy(l.scale);l.touched=false
    }
  }
  apply(clip?:AnimationClip,rig?:RigSettings,time=0) {
    if(!this.parts.length)return
    let mounted=false
    if(clip&&this.driverKeys){
      const saved=this.drive.get(clip)
      if(saved!==undefined)mounted=saved
      else {
        // Two physical wheel branches and frame must actually be keyed; a
        // forced rider model with an unrelated imported arm clip is not riding.
        const keyed=new Set<string>()
        for(const t of clip.tracks){
          const dot=t.name.lastIndexOf('.')
          if(dot<0||!/^(?:position|quaternion|scale)$/.test(t.name.slice(dot+1)))continue
          const key=t.name.slice(0,dot)
          if(this.driverKeys.has(key))keyed.add(key)
        }
        mounted=keyed.size===this.driverKeys.size
        this.drive.set(clip,mounted)
      }
    }
    if(mounted){
      for(const l of this.pose) {
        const {a,s,ra,rs}=l, group=bodyPart(k(a))
        if(rig && (rig.overrides[a.name] || group!=='secondary'&&rig.mixer[group]!=='motionB'))continue
        if(!l.touched){l.p.copy(a.position);l.q.copy(a.quaternion);l.scale.copy(a.scale);l.touched=true}
        // Original parent-local driving translation/rotation, re-based on
        // each target part's own bind (tire radii and model proportions differ).
        a.position.copy(s.position).sub(rs.restLocalPos).add(ra.restLocalPos)
        this.deltaQ.copy(rs.restLocalQuat).invert().multiply(s.quaternion)
        a.quaternion.copy(ra.restLocalQuat).multiply(this.deltaQ).normalize()
        a.scale.copy(s.scale).divide(rs.restLocalScale).multiply(ra.restLocalScale)
      }
      if(clip&&this.ownExtra.length){
        const own=this.extrasFor(clip),t=clip.duration?Math.max(0,Math.min(1,time/clip.duration))*own.dt:0
        for(const e of this.ownExtra){
          const n=e.node
          if(rig?.overrides[n.name])continue
          if(!e.touched){e.position.copy(n.position);e.quaternion.copy(n.quaternion);e.scale.copy(n.scale);e.touched=true}
          const tr=own.tracks.get(n),p=tr?.position?.evaluate(t),q=tr?.quaternion?.evaluate(t),s=tr?.scale?.evaluate(t)
          if(p)n.position.set(p[0],p[1],p[2]);else n.position.copy(e.rest.restLocalPos)
          if(q)n.quaternion.set(q[0],q[1],q[2],q[3]).normalize();else n.quaternion.copy(e.rest.restLocalQuat)
          if(s)n.scale.set(s[0],s[1],s[2]);else n.scale.copy(e.rest.restLocalScale)
        }
      }
      this.anchor?.updateWorldMatrix(true,true)
      if(this.contact&&clip&&!rig?.overrides[this.contact.gear.name]){
        const key=canonicalBoneName(clip.name)
        const own=key.startsWith(this.sourcePrefix)?this.nativeActions.get(key.slice(this.sourcePrefix.length)):undefined
        this.contact.apply(own??this.nativeActions.get('normal_idle'),clip.duration?time/clip.duration:0)
      }
      // Reflect the assembled render root (not just a skinned bone), so
      // winding, front faces, wheels, rider and hand contacts remain coherent.
      // The saved scale is always restored before another clip/cast.
      if(rig?.mirror&&this.actorRoot&&this.mirroredRootX===undefined){
        this.mirroredRootX=this.actorRoot.scale.x;this.actorRoot.scale.x=-this.mirroredRootX
        this.actorRoot.updateWorldMatrix(true,true)
      }
    }
    for(const p of this.parts)if(mounted)set(p,p.onlyRider,p.orig);else set(p,p.orig,p.onlyRider)
    return mounted
  }
  restore(){this.releasePose();for(const p of this.parts)set(p,p.onlyRider,p.orig)}
  dispose(){this.restore();for(const p of this.parts)p.onlyRider.dispose()}
}
