import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import data from '../src/data/nativeRigidEffect.json' with {type:'json'}
import {rigidFxActive,prepareNativeRigidFx} from '../src/engine/NativeRigidFx.ts'
test('Mine Victory_Start real timestamp, original source identity, backwards seek and clip end',()=>{
  const clip={name:'Victory_Start',duration:3.000000238418579}
  assert.deepEqual([0,.2666,.267,.8,2.99,.267,.2,4].map(t=>rigidFxActive('Mine',clip,9,t)),[false,false,true,true,true,true,false,false])
  assert.equal(rigidFxActive('Megu',clip,9,1),false)
  assert.equal(rigidFxActive('Mine',{...clip,duration:4},9,1),false)
  assert.equal(rigidFxActive('Mine',clip,-1,1),false)
})
test('original three separate Mine decals retain source meshes/geometry/texture; unrelated model never fetches them',async()=>{
 assert.deepEqual([data.prefab,data.sourceClip,data.material,data.texture.id,data.shader],[202236,201491,201542,732524,4022872])
 assert.equal(data.node,9);assert.equal(data.anchor,'bone_root');assert.equal(data.life,0)
 assert.equal(data.meshes.length,3);assert.equal(new Set(data.meshes.map(m=>m.mesh)).size,2)
 for(const m of data.meshes){assert.equal(m.position.length,12);assert.equal(m.index.length,6);assert.equal(m.uv.length,8);assert.ok(m.position.every(Number.isFinite))}
 const b=readFileSync(new URL('../public/native-fx/'+data.texture.file,import.meta.url))
 assert.equal(b.length,47322);assert.equal(createHash('sha256').update(b).digest('hex'),data.texture.sha256)
 assert.equal(b.readUInt32BE(16),256)
 const m={animations:[],rest:new Map()};await prepareNativeRigidFx(m,'/Hina.glb',()=>{throw Error()})
 await prepareNativeRigidFx(m,'/Mine.glb',()=>{throw Error()})
})
