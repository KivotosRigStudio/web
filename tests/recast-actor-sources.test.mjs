import test from 'node:test'
import assert from 'node:assert/strict'
import raw from '../src/data/recastActorSources.json' with {type:'json'}
import {actorByStudentRef,actorSourceSearchTerms,directActorId,studentSources} from '../src/services/recastActorSources.ts'
import {roleSlot} from '../src/services/recastStage.ts'

test('r98: account for every visible student and the unresolved flagged IDs without guessing a similarly named mesh',()=>{
  const students=Object.entries(raw.students)
  assert.equal(students.length,320)
  const visible=students.filter(([,r])=>r[1]), playable=students.filter(([,r])=>r[2])
  assert.equal(visible.length,281)
  assert.ok(visible.every(([id])=>studentSources(id,'Battle').sources.some(s=>s.current && s.resolution==='path')))
  assert.equal(playable.filter(([id])=>studentSources(id,'Battle').sources.every(s=>s.status==='unresolved_prefab')).length,16)
  for(const id of [19004,29007]) {
    assert.equal(actorByStudentRef('student:'+id,true),undefined)
    assert.equal(studentSources(id,'Battle').sources[0].prefab,null)
  }
})
test('actor selection uses exact costume and requested prefab role, with an explicit verified alternative for an ambiguous base name',()=>{
  assert.equal(actorByStudentRef('student:10000'),'Aru')
  assert.equal(actorByStudentRef('student:10000:Battle:1000001'),'Aru')
  assert.equal(actorByStudentRef('student:10000:Battle:999999'),undefined)
  const cafe=studentSources(10000,'Cafe').sources[0]
  assert.equal(cafe.requested,'Cafe/Cafe_Aru_Original');assert.equal(cafe.status,'unconverted_role')
  assert.equal(actorByStudentRef('student:10000:Cafe',true),undefined)
  assert.equal(studentSources(10143,'Battle').sources[0].actors.length,2)
  assert.equal(actorByStudentRef('student:10143',false),undefined)
  assert.equal(actorByStudentRef('student:10143',true),'jp-actor:10143')
  assert.equal(actorByStudentRef('student:10098',true),'jp-actor:10098')
  assert.equal(directActorId('jp-actor:10098'),'10098');assert.equal(directActorId('jp-actor:19004'),undefined)
  assert.match(actorSourceSearchTerms('Aru'),/10000/);assert.match(actorSourceSearchTerms('Aru'),/Aru_default/)
  assert.equal(roleSlot(1,'model/a/1','main','Aru',{actors:{main:'student:10000'}}).actor,'Aru')
})
test('an explicit missing original cannot silently become the last selected character',()=>{
  assert.throws(()=>roleSlot(1,'model/a/1','main','Nonexistent test source',{}),/unavailable_recast_original/)
  const s=roleSlot(1,'model/a/1','main','Nonexistent test source',{actors:{main:'Aru'}})
  assert.equal(s.actor,'Aru');assert.equal(s.recast.originalActor,undefined)
  assert.equal(studentSources('__proto__'),undefined)
})
