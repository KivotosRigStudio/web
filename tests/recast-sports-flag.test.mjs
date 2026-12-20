import assert from 'node:assert/strict'
import test from 'node:test'
import { Bone, BufferGeometry, Float32BufferAttribute, Group, MeshBasicMaterial, Skeleton, SkinnedMesh,
  Uint16BufferAttribute, Vector3, VectorKeyframeTrack } from 'three'
import { makeClip } from './fixtures.mjs'
import { AuthoredStowedFlag } from '../src/engine/AuthoredStowedFlag.ts'
import { defaultRig } from '../src/engine/RigDefinition.ts'
function mock({mixed=false,scale=.01,label='BGNPC_SportsFesta'}={}) {
  const root=new Group(), b=(name,parent=root)=>{const v=new Bone();v.name=name;parent.add(v);return v}
  const br=b('bone_root'),hip=b('Bip001_Pelvis',br),flag=b('bone_flag_main',br),one=b('bone_flag_01',flag),two=b('bone_flag_02',one)
  hip.position.y=.44;flag.position.set(.5,0,.39);one.position.y=.15;two.position.y=.18
  const rest=new Map();root.traverse(n=>rest.set(n,{restLocalPos:n.position.clone(),restLocalQuat:n.quaternion.clone(),restLocalScale:n.scale.clone()}))
  function mesh(ownsBody) {
    const g=new BufferGeometry(), count=ownsBody?6:3
    g.setAttribute('position',new Float32BufferAttribute(new Float32Array(count*3),3))
    const ix=Array.from({length:count},(_,i)=>i)
    g.setIndex(ix)
    g.setAttribute('skinIndex',new Uint16BufferAttribute(ix.flatMap(i=>[i<3||!ownsBody?1:0,0,0,0]),4))
    g.setAttribute('skinWeight',new Float32BufferAttribute(ix.flatMap(i=>ownsBody&&mixed&&i===1?[.7,.3,0,0]:[1,0,0,0]),4))
    const m=new SkinnedMesh(g,new MeshBasicMaterial());root.add(m);m.bind(new Skeleton([hip,flag,one,two]));return m
  }
  const body=mesh(true),cloth=mesh(false)
  const clip=(name,x)=>makeClip(name,1,[new VectorKeyframeTrack('bone_flag_main.scale',[0,1],[x,x,x,x,x,x]),new VectorKeyframeTrack('bone_flag_main.position',[0,1],[0,0,.2,0,0,.2])])
  const idle=clip('BGNPC_SportsFesta_Idle_01',scale),wave=clip('BGNPC_SportsFesta_Flag_01',1)
  return {flag,hip,one,wave,body,cloth,model:{root,rest,animations:[idle,wave],meshGroups:new Map([[body,'BGNPC_SportsFesta_06'],[cloth,'BGNPC_SportsFesta_06']]),materialNames:()=>[label]}}
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`)
test('only verified, separable author-stowed flag geometry qualifies',()=>{
  const driver=mock().model
  assert.ok(AuthoredStowedFlag.create(mock().model,driver))
  assert.equal(AuthoredStowedFlag.create(mock({mixed:true}).model,driver),undefined)
  assert.equal(AuthoredStowedFlag.create(mock({scale:1}).model,driver),undefined)
  assert.equal(AuthoredStowedFlag.create(mock({label:'unrelated'}).model,driver),undefined)
})
test('after borrowing a foreign motion, tiny flag stays with moving hips; body/index unchanged and restore exact',()=>{
  const a=mock(), b=mock({label:'other'}), f=AuthoredStowedFlag.create(a.model,b.model), foreign=makeClip('Anything'), rig=defaultRig()
  const index=a.body.geometry.index,original=a.flag.position.clone()
  a.hip.position.y-=2;f.apply(foreign,rig);near(a.flag.scale.x,.01);near(a.flag.position.y,-2);near(a.flag.position.z,.2)
  assert.equal(a.body.geometry.index,index);assert.equal(a.body.visible,true);assert.equal(a.cloth.visible,true)
  f.restore();assert.ok(a.flag.position.equals(original));near(a.flag.scale.x,1)
  f.apply(foreign,{...rig,overrides:{bone_flag_main:{rotation:[0,12,0]}}});assert.ok(a.flag.position.equals(original))
})
test('same-family authored flag channels stay full-size, follow the donor and retain fabric bend',()=>{
  const a=mock(),b=mock(),f=AuthoredStowedFlag.create(a.model,b.model),rig=defaultRig()
  a.hip.position.y=1.44;b.hip.position.y=.44;b.flag.position.set(.2,.6,.3);b.one.rotation.x=.4
  f.apply(b.wave,rig);near(a.flag.scale.x,1);near(a.flag.getWorldPosition(new Vector3()).y,1.6);near(a.one.rotation.x,.4)
  f.restore();near(a.one.rotation.x,0)
})
