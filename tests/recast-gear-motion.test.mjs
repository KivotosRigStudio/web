import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AnimationClip, Bone, BufferGeometry, Float32BufferAttribute, Group, MeshBasicMaterial,
  Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3, VectorKeyframeTrack,
} from 'three'
import { AuthoredGearMotion, authoredGearBinding } from '../src/engine/AuthoredGearMotion.ts'
import { gripProfile } from '../src/engine/GripCalibration.ts'
import { ClipPlayer } from '../src/engine/ClipPlayer.ts'
import { StudioModel } from '../src/engine/ModelLoader.ts'
import { RetargetEngine } from '../src/engine/RetargetEngine.ts'
import { SlotProps } from '../src/engine/PropManager.ts'
import { defaultRig } from '../src/engine/RigDefinition.ts'
import { useStudioStore } from '../src/store/useStudioStore.ts'

const v = (x=0,y=0,z=0)=>new Vector3(x,y,z)
const weapon = x=>gripProfile(x.m).weapons.get('bip001_weapon')
function fixture(t, {suffix='', motion=false, weighted=true, duplicate=false}={}) {
  const render=new Group(), body=new Bone(), grip=new Bone(), mag=new Bone()
  body.name='Bip001'
  grip.name='Bip001_Weapon'; mag.name='bone_magazine'+suffix
  mag.position.set(.1,-.11,.04)
  render.add(body);body.add(grip);grip.add(mag)
  if(duplicate){const other=new Bone();other.name='bone_magazine_l';grip.add(other)}
  const p=[]
  for(const [x,y,z] of [[.13,-.11,.04],[.1,-.15,.04],[.1,-.11,.08],[.1,-.11,.04],[.2,.03,.06],[0,.03,.02]])p.push(x,y,z)
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(p,3))
  g.setAttribute('skinIndex',new Uint16BufferAttribute(Array.from({length:6},(_,i)=>[i<3&&weighted?1:0,0,0,0]).flat(),4))
  g.setAttribute('skinWeight',new Float32BufferAttribute(Array.from({length:6},()=>[1,0,0,0]).flat(),4))
  g.setIndex([0,1,2,3,4,5])
  const mesh=new SkinnedMesh(g,new MeshBasicMaterial())
  mesh.name='Example_Weapon';render.add(mesh);render.updateMatrixWorld(true)
  mesh.bind(new Skeleton([grip,mag]))
  const rest=mag.position.toArray()
  const clip=new AnimationClip('OriginalArmMotion',2,[new VectorKeyframeTrack(
    mag.name+'.position',[0,1,2],[...rest,.70,-.21,.08,...rest]
  )])
  const m=new StudioModel(render,motion?[clip]:[],1)
  t.after(()=>m.dispose())
  return {m,clip,grip,mag,mesh,render}
}

test('unique real drawn child wins over spelling, empty locator, ambiguous child and foreign clip',t=>{
  const src=fixture(t,{suffix:'_01',motion:true}), dst=fixture(t), empty=fixture(t,{weighted:false}), ambiguous=fixture(t,{duplicate:true})
  assert.ok(weapon(src)?.meshes.has(src.mesh))
  const bind=authoredGearBinding(src.clip,src.m,weapon(src),dst.m,weapon(dst))
  assert.equal(bind?.source.node,src.mag)
  assert.equal(bind?.target.node,dst.mag)
  assert.equal(authoredGearBinding(src.clip,src.m,weapon(src),empty.m,weapon(empty)),undefined)
  assert.equal(authoredGearBinding(src.clip,src.m,weapon(src),ambiguous.m,weapon(ambiguous)),undefined)
  assert.equal(authoredGearBinding(src.clip.clone(),src.m,weapon(src),dst.m,weapon(dst)),undefined)
})

test('truly loose child stays on the authored world path, then returns to the donor socket',t=>{
  const src=fixture(t,{suffix:'_01',motion:true}),dst=fixture(t)
  dst.grip.position.y=.52;dst.grip.rotation.x=Math.PI*.6;dst.render.updateMatrixWorld(true)
  const bind=authoredGearBinding(src.clip,src.m,weapon(src),dst.m,weapon(dst))
  const engine=new AuthoredGearMotion(), player=new ClipPlayer(src.m.root)
  t.after(()=>player.dispose())
  const bound=dst.m.rest.get(dst.mag).restLocalPos
  for(const time of [0,1,2,1,0]){
    player.sample(src.clip,time);src.render.updateMatrixWorld(true)
    engine.apply(bind);dst.render.updateMatrixWorld(true)
    if(time===1) assert.ok(dst.mag.getWorldPosition(v()).distanceTo(src.mag.getWorldPosition(v()))<1e-5)
    else assert.ok(dst.mag.position.distanceTo(bound)<1e-7)
  }
})

test('an authored renderer window is consumed before retarget constraints in A and before donor C presentation',t=>{
  const src=fixture(t,{suffix:'_01',motion:true}),actor=fixture(t),donor=fixture(t)
  src.m.nativeRenderers.set(7,{name:'Example_Weapon',meshes:[src.mesh]})
  const transitions=[[7,'Example_Weapon',[[0,1],[.3,0],[.8,1]]]]
  const engine=new RetargetEngine(actor.m,src.m)
  const props=new SlotProps(actor.m,src.m),rig=defaultRig()
  const initial=useStudioStore.getInitialState().slots[0]
  for(const [mode,model] of [['actorA',actor],['motionB',src],['donorC',donor]]) {
    const slot={...initial,rig,weapon:{...initial.weapon,source:mode}}
    for(const [time,visible] of [[.299,true],[.3,false],[.799,false],[.8,true],[.3,false]]) {
      props.restore()
      engine.sample(time,0,rig,false,model.m,false,src.clip,time,(c,t)=>src.m.syncNativeRenderEvents(transitions,t))
      props.apply(slot,donor.m)
      assert.equal(model.mesh.visible,visible,mode+' t='+time)
    }
    props.restore()
  }
  engine.dispose()
})
