import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { nativeActuation } from '../src/services/nativeActuation.ts'
import { compatibleActions, randomPair } from '../src/services/recastCompatibility.ts'
import { motionLabel, hideNonBodyLabel } from '../src/i18n/nativeActuation.ts'
const data = JSON.parse(readFileSync(new URL('../src/data/nativePartOnly.json', import.meta.url))).models
test('separate renderer and secondary-body classifications use exact native ordinals; preserve original clips', () => {
  assert.equal(nativeActuation('Saya',{ index:7, name:'FX_Saya_Original_Ex01_Hit' }), 'parts')
  const [,, entries] = data.Rei
  assert.deepEqual(entries.filter(r=>r[1] === 'Exs_SkillProp').map(r=>r[0]), [10,11])
  for(const [index,name,duration] of entries) assert.equal(nativeActuation('Rei',{index,name,duration}), 'parts')
  assert.equal(nativeActuation('Chinatsu (Hot Spring)',{index:30,name:'Mesh'}), 'detail')
  assert.equal(nativeActuation('Shiroko (Swimsuit)',{index:6,name:'Exs_Fish'}), 'parts')
  assert.equal(nativeActuation('Rio',{index:11,name:'Exs_Drone'}), 'parts')
  const m = data['Mika (Cut-in)'][2].find(r=>r[0]===1)
  assert.equal(nativeActuation('Mika (Cut-in)',{index:1,name:m[1],duration:m[2]}), 'detail')
  assert.equal(nativeActuation('Saya',{index:6,name:'FX_Saya_Original_Ex01_Hit'}), undefined)
})
test('do not infer from FX prefix, from a different take, or from a custom/imported asset', () => {
  for(const i of [31,32]) assert.equal(nativeActuation('Shun (Swimsuit) (2)',{index:i,name:'FX_CH0355_02_Exs_Cutin_0'+(i-30)}), undefined)
  const [key,hash,rows]=data.Saya, [index,name,duration]=rows.find(r=>r[0]===7)
  assert.equal(nativeActuation('Saya',{name,duration},'/'+key+'?v='+hash),'parts')
  assert.equal(nativeActuation('Saya',{name,duration},'https://example.org/files/Saya.glb'),undefined)
  assert.equal(nativeActuation('Saya',{name,duration},'/'+key+'?v=changed'),undefined)
  assert.equal(nativeActuation('local:Saya',{name,duration}),undefined)
  assert.equal(nativeActuation('Unknown NPC',{index,name,duration}),undefined)
  assert.equal(nativeActuation('Saya',{index,name,duration:duration+1}),undefined)
  assert.equal(nativeActuation('Saya',{name}),undefined)
})
test('original matrix still lists prop takes; body-only query and seeded body random skip them', () => {
  const action='model/Saya/7'
  assert.equal(compatibleActions('Hina').find(i=>i.id===action)?.nativeScope,'parts')
  assert.equal(compatibleActions('Hina',{bodyOnly:true}).some(i=>i.id===action), false)
  assert.throws(()=> randomPair(187,['Saya','Hina'],'Hina',action),/no_compatible_pair/)
  const candidates=Object.keys(JSON.parse(readFileSync(new URL('../src/data/recastCompatibility.json',import.meta.url))).actors)
  for(let i=0;i<16;i++) assert.equal(randomPair(i,candidates).nativeScope,undefined)
  for (const lang of ['zh','en','ja','ko']) assert.ok(motionLabel(lang,'detail',true) && hideNonBodyLabel(lang))
})
