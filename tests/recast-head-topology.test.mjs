import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, BufferGeometry, Float32BufferAttribute, Group, MeshBasicMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three'
import { authoredHeadPairs, headLayers } from '../src/engine/HeadSwap.ts'
import { embeddedPartVisible } from '../src/engine/EmbeddedPropDefaults.ts'
import { makeHumanoidModel } from './fixtures.mjs'

const bone=name=>Object.assign(new Bone(),{name})
function part(name,which,bones) {
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0, 1,1,0, 1,1,1, 0,0,1],3))
  // The other primitive shares the same weighted vertex buffer, but is not drawn by this one.
  geo.setAttribute('skinIndex',new Uint16BufferAttribute(Array.from({length:6},(_,i)=>[i<3?0:1,0,0,0]).flat(),4))
  geo.setAttribute('skinWeight',new Float32BufferAttribute(Array.from({length:6},()=>[1,0,0,0]).flat(),4))
  geo.setIndex(which===0?[0,1,2]:[3,4,5])
  const m=new MeshBasicMaterial({name})
  const mesh=new SkinnedMesh(geo,m)
  mesh.bind(new Skeleton(bones))
  return mesh
}
function modelOf(ambiguous=false) {
  const a=bone('Bip001_Head'), b=bone('Bip001_Head_1')
  a.userData.name=b.userData.name='Bip001 Head'
  const root=new Group();root.add(a,b)
  const meshes=['Face','Hair','Eye','Body'].map((n,i)=>part(n,ambiguous&&i===1?0:1,[a,b]))
  root.add(...meshes)
  return {root,a,b,model:{mouthMeshes:[],bodyMeshes:meshes,materialNames:m=>[m.material.name],rest:new Map([[a,{}],[b,{}]])}}
}
test('raw duplicate head: only displaced indices of real face, not a same-named halo helper, choose its pivot',()=>{
  const {b,model}=modelOf()
  assert.equal(headLayers(model).head,b)
})
test('two separate positively weighted head performers cannot be replaced as one face',()=>{
  const {model}=modelOf(true)
  assert.equal(headLayers(model),undefined)
  assert.ok(model.bodyMeshes.every(m=>m.visible))
})
test('releasing borrowed appearance leaves the user part toggle intact in both directions',()=>{
  const m=makeHumanoidModel(), p=m.bodyMeshes[0];assert.ok(p?.visible)
  m.setPartEnabled(p,false); m.setHeadSwapExcluded(p,true); m.setHeadSwapExcluded(p,false)
  assert.equal(p.visible,false)
  m.setHeadSwapExcluded(p,true);m.setPartEnabled(p,true);assert.equal(p.visible,false)
  m.setHeadSwapExcluded(p,false);assert.equal(p.visible,true); m.dispose()
})
test('a verified personal cap is implicit to the original face only; an explicit on/off remains authoritative',()=>{
  const own={actor:'Chiaki',headActor:'Miyu',clip:'Move_Ing',embedded:{}}
  const v=(s,worn=true)=>embeddedPartVisible(s,'CH0238_Hat_Outline',false,worn,false)
  assert.equal(v(own),false);assert.equal(v(own,false),true)
  assert.equal(v({...own,embedded:{CH0238_Hat_Outline:true}}),true)
  assert.equal(v({...own,headActor:undefined,embedded:{CH0238_Hat_Outline:false}}),false)
  assert.equal(v({...own,headActor:undefined}),true)
})
function hierarchy(changed=false){
 const head=bone('head'), ear=bone('Ear'), tip=bone('Tail'), halo=bone('Halo'), hidden=bone('Ear'), mismatch=bone('Ribbon'), dummy=bone('CameraTarget')
 head.add(ear,halo,mismatch);ear.add(tip);halo.add(hidden); if(changed)mismatch.position.y=.5; tip.add(dummy)
 const rest=new Map();head.traverse(o=>rest.set(o,{restLocalPos:o.position.clone(),restLocalQuat:o.quaternion.clone(),restLocalScale:o.scale.clone()}))
 return {head,model:{rest},ear,tip}
}
test('exact donor pose transfer matches authored non-renderer descendants, never a halo/camera helper or mismatched bind',()=>{
 const a=hierarchy(),b=hierarchy(true),p=authoredHeadPairs(a.model,a.head,b.model,b.head)
 assert.deepEqual(p.map(([s,d])=>[s.name,d.name]),[['Ear','Ear'],['Tail','Tail']])
 assert.ok(!p.some(x=>x.includes(a.head)))
})
