import test from 'node:test'
import assert from 'node:assert/strict'
import {compatibleActors,compatibleActions,randomPair,countRandomPairs,rootMotion,partCompatibility} from '../src/services/recastCompatibility.ts'
import facts from '../src/data/recastDonorMeshes.json' with {type:'json'}
import matrix from '../src/data/recastCompatibility.json' with {type:'json'}
test('every actual picker model is an exact receiver column, no name-based duplication',()=>{
  assert.deepEqual(Object.keys(facts).sort(),Object.keys(matrix.actors).sort())
  const ids=new Set(matrix.actions.map(([actor,i])=>actor+'/'+i))
  assert.equal(ids.size,matrix.actions.length)
  assert.ok(matrix.rows.every(row=>row.length===Object.keys(facts).length))
  assert.equal(compatibleActors('model/Shiroko/9').length,Object.keys(facts).length)
  assert.equal(compatibleActions('Shimiko (Magical)').length,matrix.actions.length)
  assert.ok(partCompatibility('head','Hoshino (Battle 01)','Rana'))
})
test('random settings use one seeded draw over the requested eligible non-self pairs, never E or nonbody',()=>{
  const available=['Shiroko','Aru','Hina','Hifumi (Racing)','Asuna (School Uniform)','Shimiko (Magical)']
  const id='model/Shiroko/9', expected=compatibleActors(id,{grades:'ABCD',bodyOnly:true}).filter(x=>x.actor!==x.source&&available.includes(x.actor))
  assert.deepEqual(countRandomPairs(available,undefined,id,'ABCD'),expected.length)
  for(const seed of [0,17,98,4270,0xffffffff]){
    let st=(seed+0x6d2b79f5)|0;st=Math.imul(st^st>>>15,st|1);st^=st+Math.imul(st^st>>>7,st|61)
    const rank=Math.floor(((st^st>>>14)>>>0)/4294967296*expected.length)
    assert.deepEqual(randomPair(seed,available,undefined,id,'ABCD'),expected[rank])
  }
  assert.throws(()=>randomPair(7,available,undefined,id,'E'),/no_compatible_pair/)
  assert.equal(countRandomPairs(available,undefined,'model/Saya/7','ABCD'),0)
})
test('stationary character anchor is distinct from authored hip sway, and genuine root trajectories remain published',async()=>{
  const sh=await rootMotion('model/Shiroko/9')
  assert.equal(sh.clip,703649);assert.equal(sh.kind,'stationary_root_body_motion');assert.equal(sh.path,'bone_root')
  assert.equal(sh.rootTravel,0);assert.ok(sh.hipTravel>0);assert.equal(sh.originalApplyRoot,false)
  const fly=await rootMotion('model/Tsurugi%20(Swimsuit)/18');assert.equal(fly.originalApplyRoot,true);assert.ok(fly.rootTravel>.3)
  assert.equal(await rootMotion('model/missing/4'),undefined)
})
