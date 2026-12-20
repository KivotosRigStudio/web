import { AnimationClip, Matrix4, Object3D, Quaternion, SkinnedMesh, Vector3 } from 'three'
import type { StudioModel } from './ModelLoader'
import type { RigSettings } from './RigDefinition'

const groups = /^BGNPC_SportsFesta_0[1-6]$/
const keys = ['bone_flag_main', 'bone_flag_01', 'bone_flag_02'] as const
type Pose = { p: Vector3; q: Quaternion; s: Vector3 }
const pose = (): Pose => ({ p: new Vector3(), q: new Quaternion(), s: new Vector3() })
const mat = (v: Pose) => new Matrix4().compose(v.p, v.q, v.s)
const norm = (v: string) => v.replace(/[\s_]/g, '').toLowerCase()
function named(root: Object3D, key: string) {
  let obj: Object3D | undefined, repeated = false
  root.traverse(n => { if (norm(n.name) === norm(key)) { if (obj) repeated = true; obj = n } })
  return repeated ? undefined : obj
}
function authored(model: StudioModel, n: Object3D, clip: AnimationClip) {
  const rest = model.rest.get(n)!
  const v = {p: rest.restLocalPos.clone(), q: rest.restLocalQuat.clone(), s: rest.restLocalScale.clone()}
  for (const [key, dst, dim] of [['position',v.p,3],['quaternion',v.q,4],['scale',v.s,3]] as const) {
    const track = clip.tracks.find(t => t.name === n.name + '.' + key)
    if (!track) continue
    const stride = track.getValueSize()
    // Original GLTF cubic values are stored between the in and out tangents.
    if (track.times[0] !== 0 || (stride !== dim && stride !== 3*dim)) return
    dst.fromArray(track.values, stride === dim ? 0 : dim)
  }
  return v
}
function relativeToRoot(model: StudioModel, n: Object3D, clip: AnimationClip) {
  const result = new Matrix4()
  for (let x:Object3D|null = n; x && x !== model.root; x = x.parent) {
    const t = authored(model, x, clip)
    if (!t) return
    result.premultiply(mat(t))
  }
  return result
}
interface FlagLayout { nodes: Object3D[]; hip: Object3D; right?:Object3D; left?:Object3D; rest: Pose[]; offset: Matrix4 }
function verified(model: StudioModel): FlagLayout | undefined {
  const idle = model.animations.find(c => c.name === 'BGNPC_SportsFesta_Idle_01')
  const open = model.animations.find(c => c.name === 'BGNPC_SportsFesta_Flag_01')
  if (!idle || !open) return
  const hip = named(model.root,'Bip001 Pelvis'), found = keys.map(k => named(model.root,k))
  if (!hip || found.some(n => !n)) return
  const nodes = found as Object3D[], root = nodes[0]
  if (root.parent?.name !== 'bone_root' || nodes[1].parent !== root || nodes[2].parent !== nodes[1]) return
  const rest = nodes.map(n => authored(model,n,idle)), full = authored(model,root,open)
  if (!full || !rest.every((v): v is Pose => !!v) || rest[0].s.toArray().some(v => v <= 0 || v > .025) ||
      full.s.toArray().some(v => v < .5)) return
  const branch = new Set<Object3D>(); root.traverse(n => branch.add(n))
  let mixedRenderer = false, independentCloth = false
  for (const [mesh, group] of model.meshGroups) {
    if (!(mesh instanceof SkinnedMesh) || !groups.test(group) || !model.materialNames(mesh).includes('BGNPC_SportsFesta')) continue
    const g = mesh.geometry, skin = g.getAttribute('skinIndex'), weights = g.getAttribute('skinWeight'), ix = g.index
    if (!ix || !skin || !weights || ix.count%3 || skin.itemSize !== weights.itemSize) return
    let flagTris = 0, others = 0
    const kind = new Int8Array(weights.count).fill(-1)
    for (let i=0; i<ix.count; i+=3) {
      let t=0
      for(let j=i;j<i+3;j++) {
        const v=ix.getX(j)
        if(kind[v] < 0) {
          let flag=0, other=0
          for(let k=0;k<weights.itemSize;k++) {
            const w=weights.getComponent(v,k)
            if(!Number.isFinite(w)||w<0)return
            if(branch.has(mesh.skeleton.bones[skin.getComponent(v,k)]))flag+=w;else other+=w
          }
          if(flag>0 && other>0 || flag+other<.99) return
          kind[v]=flag>0 ? 1 : 0
        }
        t+=kind[v]
      }
      if(t===3)flagTris++;else if(t===0)others++;else return
    }
    if(flagTris&&others)mixedRenderer=true
    if(flagTris&&!others)independentCloth=true
  }
  if(!mixedRenderer || !independentCloth)return
  const pelvis=relativeToRoot(model,hip,idle), flag=relativeToRoot(model,root,idle)
  if(!pelvis||!flag||Math.abs(pelvis.determinant())<1e-10)return
  return { nodes, hip, right:named(model.root,'Bip001 R Hand'), left:named(model.root,'Bip001 L Hand'), rest, offset: pelvis.invert().multiply(flag) }
}
/** Carry a target-only, authored stowed prop with its body instead of leaving an
 * unkeyed pole open at model origin. Never disable the body primitive: it owns
 * both the student's skin and triangles exclusively weighted to this flag. */
export class AuthoredStowedFlag {
  private readonly saved: Pose[]
  private touched=false
  private readonly buffer=new Matrix4()
  private readonly link=new Matrix4()
  private readonly compatible=new WeakMap<AnimationClip,boolean>()
  private readonly sL=new Vector3()
  private readonly sR=new Vector3()
  private readonly tL=new Vector3()
  private readonly tR=new Vector3()
  private readonly from=new Vector3()
  private readonly to=new Vector3()
  private readonly twist=new Quaternion()
  private readonly correction=new Matrix4()
  private constructor(private readonly target:FlagLayout, private readonly source?:FlagLayout) {
    this.saved=target.nodes.map(pose)
  }
  static create(actor:StudioModel,driver:StudioModel) {
    const target=verified(actor)
    return target ? new AuthoredStowedFlag(target,verified(driver)) : undefined
  }
  restore() {
    if(!this.touched)return
    this.target.nodes.forEach((n,i)=>{const v=this.saved[i];n.position.copy(v.p);n.quaternion.copy(v.q);n.scale.copy(v.s)})
    this.target.nodes[0].updateWorldMatrix(true,true)
    this.touched=false
  }
  apply(clip:AnimationClip,rig:RigSettings) {
    const a=this.target,b=this.source
    if(a.nodes.some(n=>Object.hasOwn(rig.overrides,n.name)))return
    let link=this.compatible.get(clip)
    if(link===undefined) {
      link=!!b && clip.tracks.some(t=>t.name===b.nodes[0].name+'.scale')
      this.compatible.set(clip,link)
    }
    const related=link&&b
    a.hip.updateWorldMatrix(true,false)
    const n=a.nodes[0], parent=n.parent!;parent.updateWorldMatrix(true,false)
    if(Math.abs(parent.matrixWorld.determinant())<1e-10)return
    this.link.copy(a.hip.matrixWorld).multiply(a.offset)
    if(related) {
      b.hip.updateWorldMatrix(true,false);b.nodes[0].updateWorldMatrix(true,true)
      // Flag_02 only grips with the right hand; clips 01/03 grip with both.
      // The native donor owns those grips. Align them to the *actual posed*
      // wrists, not to the common pelvis (which leaves visible hand gaps).
      const grip=/^BGNPC_SportsFesta_Flag_0([123])$/.exec(clip.name)
      const primaryHand=rig.mirror?a.left:a.right, supportHand=rig.mirror?a.right:a.left
      const primary=grip&&primaryHand&&b.right, both=primary&&grip[1]!=='2'&&supportHand&&b.left
      const src=primary?b.right!:b.hip, dst=primary?primaryHand!:a.hip
      src.updateWorldMatrix(true,false);dst.updateWorldMatrix(true,false)
      if(Math.abs(src.matrixWorld.determinant())<1e-10)return
      this.link.copy(src.matrixWorld).invert().premultiply(dst.matrixWorld)
      if(both) {
        // Preserve the source's grip roll and prop length; a shortest-arc
        // correction aims between the two palms and puts their midpoint back.
        b.left!.getWorldPosition(this.sL).applyMatrix4(this.link);b.right!.getWorldPosition(this.sR).applyMatrix4(this.link)
        supportHand!.getWorldPosition(this.tL);primaryHand!.getWorldPosition(this.tR)
        this.from.subVectors(this.sL,this.sR);this.to.subVectors(this.tL,this.tR)
        if(this.from.lengthSq()>1e-10 && this.to.lengthSq()>1e-10) {
          this.twist.setFromUnitVectors(this.from.normalize(),this.to.normalize())
          this.sR.lerp(this.sL,.5);this.tR.lerp(this.tL,.5)
          this.correction.makeRotationFromQuaternion(this.twist)
          this.from.copy(this.sR).applyQuaternion(this.twist);this.correction.setPosition(this.to.subVectors(this.tR,this.from))
          this.link.premultiply(this.correction)
        }
      }
      this.link.multiply(b.nodes[0].matrixWorld)
    }
    this.buffer.copy(parent.matrixWorld).invert().multiply(this.link)
    a.nodes.forEach((node,i)=>{
      const old=this.saved[i]
      old.p.copy(node.position);old.q.copy(node.quaternion);old.s.copy(node.scale)
      if(!i)this.buffer.decompose(node.position,node.quaternion,node.scale)
      else if(related){const src=b.nodes[i];node.position.copy(src.position);node.quaternion.copy(src.quaternion);node.scale.copy(src.scale)}
      else{const v=a.rest[i];node.position.copy(v.p);node.quaternion.copy(v.q);node.scale.copy(v.s)}
    })
    n.updateWorldMatrix(true,true);this.touched=true
  }
}
