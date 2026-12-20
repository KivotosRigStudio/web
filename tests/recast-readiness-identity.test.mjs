import test from 'node:test'
import assert from 'node:assert/strict'
import { roleSlot, stagePerformance, waitForCast } from '../src/services/recastStage.ts'
import { useStudioStore as store } from '../src/store/useStudioStore.ts'
import { notifyRecastDraw } from '../src/engine/RecastTrack.ts'

function open(scene, clip) {
  return stagePerformance({playing:false},async()=>{
    const slot=roleSlot(1,scene,'main','Hina',{})
    slot.clip=clip
    return {slots:[slot],duration:1}
  })
}
test('an old ready cannot complete with the next action on the same body and motion',async()=>{
  const oldWindow=globalThis.window;globalThis.window={}
  try {
    for (const same of [false,true]) {
      await open('model/Hina/2','Cafe_Walk')
      store.getState().updateRuntime(1,{status:'ready'})
      const pending=waitForCast(AbortSignal.timeout(2000)),failed=assert.rejects(pending,/recast_superseded/)
      await open(same?'model/Hina/2':'model/Hina/3',same?'Cafe_Walk':'Cafe_Reaction')
      store.getState().updateRuntime(1,{status:'ready'})
      notifyRecastDraw()
      await failed
      const fresh=waitForCast(AbortSignal.timeout(2000));notifyRecastDraw()
      assert.equal((await fresh)[0].scene,same?'model/Hina/2':'model/Hina/3')
    }
  } finally { if(oldWindow===undefined) delete globalThis.window; else globalThis.window=oldWindow }
})
test('manual clip selection supersedes a pending frame, seeking does not',async()=>{
  const oldWindow=globalThis.window;globalThis.window={}
  try{
    await open('model/Hina/2','Cafe_Walk');store.getState().updateRuntime(1,{status:'ready'})
    const old=waitForCast(AbortSignal.timeout(2000)), rejected=assert.rejects(old,/recast_superseded/)
    store.getState().updateSlot(1,{clip:'Cafe_Reaction'});notifyRecastDraw();await rejected
    const good=waitForCast(AbortSignal.timeout(2000));store.getState().seek(.3);notifyRecastDraw()
    assert.equal((await good)[0].actor,'Hina')
  }finally{ if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow }
})
