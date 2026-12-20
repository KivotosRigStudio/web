import assert from 'node:assert/strict'
import test from 'node:test'
import { donorPartAvailable, choosePartDonor } from '../src/services/donorParts.ts'
import { partCompatibility, randomPart } from '../src/services/recastCompatibility.ts'
import snapshot from '../src/data/recastDonorMeshes.json' with {type:'json'}

const natsu='NPC NatsuBandUnarmed', target='Sakurako (Idol)'
const known = (id) => ({ id, url:'http://localhost:5173/'+snapshot[id][0] })
test('nonweapon socket in the unarmed concert rig has no separable gear; its halo is usable', ()=>{
  assert.deepEqual(snapshot[natsu].slice(2),[0,1])
  assert.equal(donorPartAvailable('weapon',natsu,known(natsu).url),false)
  assert.equal(donorPartAvailable('halo',natsu,known(natsu).url),true)
  assert.equal(partCompatibility('weapon',natsu,target).reason,'no_weapon')
  assert.equal(partCompatibility('weapon',natsu,'a future costume').grade,'E')
  assert.throws(()=>randomPart(1,'weapon',target,[natsu],'ABCDE'),/no_compatible_pair/)
})
test('check the referenced file variant; never block local or unknown models',()=>{
  assert.equal(donorPartAvailable('weapon','local:asset'),undefined)
  assert.equal(donorPartAvailable('weapon','not indexed'),undefined)
  assert.equal(donorPartAvailable('weapon',natsu,'/story-actors/NatsuBandArmed-new.glb'),undefined)
  assert.equal(donorPartAvailable('weapon','Kei (Prototype)','/studio-models/Kei%20(Prototype).glb'),undefined)
  assert.equal(donorPartAvailable('weapon',natsu,known(natsu).url+'?v=new'),undefined)
  assert.equal(donorPartAvailable('weapon','Mika',known('Mika').url),true)
  assert.equal(donorPartAvailable('halo','Mika',known('Mika').url),true)
  assert.equal(partCompatibility('weapon','Mika',target).grade,'C')
  assert.equal(partCompatibility('weapon','unlisted',target),undefined)
})
test('a valid saved donor stays selected; fallback selection only affects the requested part',()=>{
  const models=[known(natsu),known('Mika'),{id:'future',url:'/studio-models/future.glb'}]
  assert.equal(choosePartDonor('weapon',[natsu],models),'Mika')
  assert.equal(choosePartDonor('halo',[natsu],models),natsu)
  assert.equal(choosePartDonor('weapon',['future'],models),'future')
  assert.equal(choosePartDonor('weapon',['local:future'],models,{'local:future':true}),'local:future')
  assert.equal(choosePartDonor('weapon',['local:missing'],models),'Mika')
  assert.equal(choosePartDonor('weapon',['local:motion:temp'],models,{'local:motion:temp':true}),'Mika')
  assert.equal(choosePartDonor('weapon',[],[known(natsu)]),'')
})

test('legacy whole-donor no_halo placeholders do not override the selected Web GLB',()=>{
  for(const id of ['Hoshino (Battle)','Kei (Prototype)','Saori (Dress) (Cafe)','Toki (Cafe)','Yuzu (Battle) (Cut-in)']){
    assert.equal(donorPartAvailable('halo',id),true)
    const grade=partCompatibility('halo',id,target)
    assert.deepEqual([grade.grade,grade.reason],['D','follower'])
    assert.equal(randomPart(0,'halo',target,[id],'ABCD').donor,id)
    assert.equal(partCompatibility('halo',id,'unlisted-new'),undefined)
    assert.equal(partCompatibility('halo',id,'Himari').reason,'invalid_skin')
  }
})
