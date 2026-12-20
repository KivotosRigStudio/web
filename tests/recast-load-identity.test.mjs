import test from 'node:test'
import assert from 'node:assert/strict'
import {currentHeadLoad,currentSlotLoad,slotLoadIssue} from '../src/engine/SlotLoadIdentity.ts'
import {useStudioStore as store,createSlot} from '../src/store/useStudioStore.ts'
import {roleSlot,stagePerformance,waitForCast,castSnapshot} from '../src/services/recastStage.ts'

test('late model completion belongs to a rig/driver/URL or a selected native scene, not to the seat number',()=>{
  const s=createSlot(1,'Aru');s.recast={scene:'model/Aru/2',role:'main',nativeClip:{name:'Cafe_Walk',index:2,duration:1}}
  for(const changed of [undefined,{...s,actor:'Aris'},{...s,motion:'Mika'},{...s,externalClips:[]},{...s,recast:{...s.recast,scene:'other'}},{...s,recast:{...s.recast,nativeClip:{...s.recast.nativeClip,index:3}}}]) assert.equal(currentSlotLoad(s,changed),false)
  assert.equal(currentSlotLoad(s,{...s,headActor:'Hina',clip:'Cafe_Walk',position:[1,2,3]}),true)
})

test('native load failure includes local stage/selection rather than leaking full URL or leaving stale details',async()=>{
  assert.deepEqual(slotLoadIssue('motion',new Error('Failed to fetch private/record')), {step:'motion',reason:'read_failed'})
  await stagePerformance({playing:false},async()=>{
    const s=roleSlot(1,'model/Aru/2','main','Aru',{});s.clip='Cafe_Walk';return {slots:[s],duration:1}
  })
  store.getState().updateRuntime(1,{status:'ready',clips:[{name:'Idling',duration:1}]})
  assert.deepEqual(castSnapshot()[0].loadIssue,{step:'clip',reason:'selected_clip_unavailable'})
  await assert.rejects(waitForCast(),e=>e.message==='recast_load_failed' && e.cause.actor==='Aru' && e.cause.step==='clip' && e.cause.reason==='selected_clip_unavailable')
  store.getState().updateRuntime(1,{status:'loading'});assert.equal(castSnapshot()[0].loadIssue,undefined)
  store.getState().updateRuntime(1,{status:'ready',clips:[{name:'Cafe_Walk',duration:1}]});assert.equal((await waitForCast())[0].loadIssue,undefined)
})

test('a late independent head belongs only to its still-selected body and donor',()=>{
  const slot={...createSlot(1,'Aru'),headActor:'Mika'}
  assert.equal(currentHeadLoad(slot,{...slot,clip:'Cafe_Walk',motion:'Hina',position:[2,1,0]}),true)
  for(const other of [undefined,{...slot,id:2},{...slot,actor:'Megu'},{...slot,headActor:undefined},{...slot,headActor:'Hina'},{...slot,headActor:'Aru'}]) assert.equal(currentHeadLoad(slot,other),false)
})
