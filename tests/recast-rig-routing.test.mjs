import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, BoxGeometry, BufferAttribute, Group, Mesh, MeshBasicMaterial, Skeleton,
  SkinnedMesh, Vector3, VectorKeyframeTrack } from 'three'
import { makeClip, makeHumanoidModel } from './fixtures.mjs'
import { EmbeddedPropPlayback, hiddenScale } from '../src/engine/EmbeddedPropPlayback.ts'
import { RigBinding, mapBranches } from '../src/engine/RigBinding.ts'
import { StudioModel } from '../src/engine/ModelLoader.ts'
import { RetargetEngine } from '../src/engine/RetargetEngine.ts'
import { defaultRig } from '../src/engine/RigDefinition.ts'
import { SlotProps } from '../src/engine/PropManager.ts'

const near = (a,b,eps=1e-7) => assert.ok(Math.abs(a-b)<eps,`expected ${a} ≈ ${b}`)
const small = 0.001
const cubic = (a=0,b=0) => new VectorKeyframeTrack('bone_phone.scale',[0,1],[
  0,0,0, small,small,small, a,0,0,
  b,0,0, small,small,small, 0,0,0,
])

test('cubic hidden-scale evidence uses central values and bounds overshoot between keys',()=>{
  near(hiddenScale(cubic())?.x,small)
  assert.equal(hiddenScale(cubic(0.5,-0.5)), undefined)
  assert.equal(hiddenScale(new VectorKeyframeTrack('bone_phone.scale',[0,1],[small,small,small,1,1,1])),undefined)
})

function skin(material='CH0281_Body', parent='bone_prop', nodeName='bone_phone') {
  const root = new Group(), skeleton = new Bone(), joint = new Bone()
  skeleton.name=parent; joint.name=nodeName; skeleton.add(joint); root.add(skeleton)
  const mat = new MeshBasicMaterial(); mat.name = material
  const mesh = new Mesh(new BoxGeometry(1,1,1),mat);mesh.name='CH0281_Body'
  root.add(mesh); const model = new StudioModel(root,[makeClip('Cafe_Idle',1,[cubic()])],1)
  return {model,joint}
}
test('a composite body with an independent phone is preserved; compatible donor keys win over an always-hidden actor clip',()=>{
  const a=skin(),b=skin(),r=new EmbeddedPropPlayback(a.model,b.model),rig=defaultRig()
  const clip=makeClip('Cafe_Idle',1,[new VectorKeyframeTrack('bone_phone.scale',[0,1],[small,small,small,1,1,1])])
  for (const v of [small,1,0.57,small,1]) {
    b.joint.scale.setScalar(v);r.restore();r.apply(clip,rig,true);near(a.joint.scale.x,v)
  }
  r.restore();near(a.joint.scale.x,1)
  assert.equal(a.model.bodyMeshes[0].visible,true)
  a.model.dispose();b.model.dispose()
})

test('an unrelated phone branch cannot override isolated fallback; manual control, other performances and mixed regions stay intact',()=>{
  const rig=defaultRig(), a=skin(), foreign=skin('CH0281_Body','another_outfit')
  const r=new EmbeddedPropPlayback(a.model,foreign.model)
  r.apply(makeClip('Kneel_Attack_Ing'),rig,true);near(a.joint.scale.x,small)
  r.restore();r.apply(makeClip('Kneel_Attack_Ing'),rig,false);near(a.joint.scale.x,1)
  r.apply(makeClip('Cafe_Idle'),{...rig,overrides:{bone_phone:{rotation:[0,2,0]}}},true);near(a.joint.scale.x,1)
  const mixed=skin('CH0169_Body','Bip001','bone_book_main')
  new EmbeddedPropPlayback(mixed.model,foreign.model).apply(makeClip('Kneel_Attack_Ing'),rig,true)
  near(mixed.joint.scale.x,1)
  a.model.dispose();foreign.model.dispose();mixed.model.dispose()
})

const joint = (key,...p) => ({node:{name:key},key,path:[key,...p]})
test('canonical repeats require mutual path evidence; indistinguishable and absent mirrored alternatives stay unbound',()=>{
  const d1=joint('hand','arm','driver1'),d2=joint('hand','arm','driver2')
  const a1=joint('hand','arm','driver1'),a2=joint('hand','arm','driver2')
  const src=new RigBinding([d2,d1]),dst=new RigBinding([a1,a2])
  assert.equal(src.byKey.has('hand'),false)
  assert.deepEqual([...mapBranches(dst,src,false).values()],[d1,d2])
  const one=new RigBinding([joint('hand','arm')])
  assert.equal(mapBranches(dst,one,false).size,0)
  const l=joint('bip001_l_hand','bip001_l_forearm'),r=joint('bip001_r_hand','bip001_r_forearm')
  assert.equal(mapBranches(new RigBinding([l]),new RigBinding([r]),true).get(l),r)
})

test('mixing a seated actor’s own torso into a foreign driver keeps the seat, before and after a reverse seek',()=>{
  const root=new Group(),carrier=new Group(),bip=new Bone()
  carrier.position.set(0.35,1.2,0.1);carrier.name='character_root'
  bip.name='Bip001';bip.position.set(0,.36,0)
  root.add(carrier);carrier.add(bip)
  const body=new Mesh(new BoxGeometry(.4,.8,.3),new MeshBasicMaterial())
  body.name='CH0156_Body';body.position.y=.4-.36;bip.add(body)
  const clip=makeClip('Jump',1,[new VectorKeyframeTrack('Bip001.position',[0,1],[0,.36,0,0,.56,0])])
  const actor=new StudioModel(root,[clip],1), donor=makeHumanoidModel({animations:[makeClip('Jump')]})
  const engine=new RetargetEngine(actor,donor), rig=defaultRig()
  rig.mixer.torso='actorA';rig.secondaryClip='Jump';engine.setClip('Jump')
  for (const t of [0,1,.24,1,0]) {
    engine.sample(t,0,rig)
    const p=bip.getWorldPosition(new Vector3());near(p.y,1.2+.36+.2*t);near(p.x,.35)
  }
  engine.dispose();actor.dispose();donor.dispose()
})

function hatModel(hatName,attachToHead=true) {
  const root=new Group(), hip=new Bone(),head=new Bone(),hat=new Bone()
  hip.name='Bip001';head.name='Bip001 Head';hat.name='bone_hat'
  root.add(hip);hip.add(head);(attachToHead?head:root).add(hat)
  const geometry=new BoxGeometry(1,1,1), n=geometry.attributes.position.count
  const ii=new Uint16Array(n*4),ww=new Float32Array(n*4)
  for(let i=0;i<n;i++)ww[i*4]=1
  geometry.setAttribute('skinIndex',new BufferAttribute(ii,4))
  geometry.setAttribute('skinWeight',new BufferAttribute(ww,4))
  const accessory=new SkinnedMesh(geometry,new MeshBasicMaterial())
  accessory.name=hatName;accessory.bind(new Skeleton([hat,hip]))
  root.add(accessory)
  const model=new StudioModel(root,[],1)
  if(!model.propMeshes.includes(accessory))model.propMeshes.push(accessory)
  return {model,accessory}
}
test('everyday recast wears the actor’s headwear not the donor’s, honoring explicit picks and keeping staged items',()=>{
  const a=hatModel('CH0111_Cap_Outline'),b=hatModel('CH0238_Hat_Outline'),p=new SlotProps(a.model,b.model)
  const slot={clip:'Move_Ing',actor:'A',embedded:{},recast:{scene:'model/B/33'}}
  p.setEmbedded(slot);assert.equal(b.accessory.visible,false);assert.equal(a.accessory.visible,true)
  p.setEmbedded({...slot,embedded:{CH0238_Hat_Outline:true}})
  assert.equal(b.accessory.visible,true)
  p.setEmbedded({...slot,clip:'Exs',recast:{scene:'ex/B'}})
  assert.equal(b.accessory.visible,true);assert.equal(a.accessory.visible,false)
  const hand=hatModel('CH0240_Hat_Outline',false)
  new SlotProps(a.model,hand.model).setEmbedded(slot)
  assert.equal(hand.accessory.visible,true)
  a.model.dispose();b.model.dispose();hand.model.dispose()
})
