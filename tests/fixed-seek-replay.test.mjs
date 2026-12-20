import test from 'node:test'
import assert from 'node:assert/strict'
import {advanceFixedSeek,fixedCaptureStepRange} from '../src/engine/FixedSeekReplay.ts'
const resolve=()=>new Promise(r=>setTimeout(r))
test('fixed replay includes warmup, zero tick, export steps and off-grid remainder',()=>{
 const c={tick:-2}, got=[]
 const finish=advanceFixedSeek(c,1,1.25,10,(t,dt)=>{got.push([t,dt])},()=>true,assert.fail,1e5)
 assert.ok(finish);assert.deepEqual(got,[[1,.1],[1,.1],[1,0],[1.1,.1],[1.2,.1],[1.25,0]])
})
test('paused scrubbing before the trim does not warm the model at a future frame',()=>{
 const c={tick:-1}, got=[]
 assert.ok(advanceFixedSeek(c,1,.5,10,(t,dt)=>{got.push([t,dt])},()=>true,assert.fail,1e5))
 assert.deepEqual(got,[[.5,.1],[.5,0]])
})
test('a pending writer is exclusive; final readiness includes its settlement',async()=>{
 const c={tick:0}, got=[];let done
 const step=(t)=>{got.push(t);return new Promise(r=>{done=r})}
 const tick=()=>advanceFixedSeek(c,0,.1,10,step,()=>true,assert.fail,1e5)
 assert.equal(tick(),false);assert.equal(tick(),false);assert.deepEqual(got,[0])
 done();await resolve();assert.deepEqual(got,[0,.1]);assert.equal(tick(),false)
 done();await resolve();assert.equal(tick(),true)
})
test('superseded seek cannot submit another simulation step or a stale failure',async()=>{
 const c={tick:-30};let reject,valid=true,count=0,errors=0
 advanceFixedSeek(c,0,1,120,()=>{count++;return new Promise((_,no)=>reject=no)},()=>valid,()=>errors++,1e5)
 valid=false;reject(Error('old'));await resolve()
 assert.equal(count,1);assert.equal(errors,0);assert.equal(c.done,undefined)
})

test('a cold GPU probe cannot accidentally start the capture-equivalent seek on the CPU',async()=>{
 const {SceneManager}=await import('../src/engine/SceneManager.ts')
 const {createSlot,useStudioStore}=await import('../src/store/useStudioStore.ts')
 const before=useStudioStore.getState().gpu
 const slot=createSlot(1,'Aru'),replay={slot,revision:1,tick:-30,start:0,time:.35}
 try{
  useStudioStore.getState().setGpu({status:'probing',label:''})
  assert.equal(SceneManager.prototype.replaySeek.call({seekReplay:replay},replay,0,.35),false)
  assert.equal(replay.tick,-30)
 } finally {useStudioStore.getState().setGpu(before)}
})

test('output frames use exactly the seek timestamps, including six formerly divergent binary floats',()=>{
 for(const origin of [0,.117]) {
  const direct=[],rendered=[],hz=120,fps=60
  advanceFixedSeek({tick:0},origin,origin+.35,hz,(time,dt)=>{direct.push([time,dt])},()=>true,assert.fail,1e6)
  let cursor
  for(let f=0;f<=21;f++){
   const time=origin+f/fps, plan=fixedCaptureStepRange(cursor,time,f===0?0:1/fps,hz)
   for(let n=plan.first;n<=plan.last;n++)rendered.push([plan.clock.origin+n/hz,1/hz])
   if(plan.displayOnly) rendered.push([time,0])
   cursor=plan.clock
  }
  assert.deepEqual(rendered,direct)
 }
})
test('non-grid display samples do not move the absolute integration origin or repeat a step',()=>{
 const start=.123, hz=120, seen=[], extras=[]
 let cursor
 for(let f=0;f<13;f++){
  const time=start+f/48, p=fixedCaptureStepRange(cursor,time,f?1/48:0,hz)
  for(let n=p.first;n<=p.last;n++)seen.push(p.clock.origin+n/hz)
  if(p.displayOnly) extras.push(time)
  cursor=p.clock
 }
 assert.deepEqual(seen,Array.from({length:30},(_,i)=>start+(i+1)/hz))
 assert.ok(extras.includes(start+1/48));assert.equal(extras.length,7)
})

test('a non-grid output is visible but never contaminates the next committed simulation tick',async()=>{
 const {SceneManager}=await import('../src/engine/SceneManager.ts')
 const history=[],captures=[]
 const scene=Object.assign(Object.create(SceneManager.prototype),{
    captureRevision:1,checkCapture(){},captureTimeline(){},slots:new Map(),
    samplePose(time,dt){history.push([time,dt])},
    checkpointDisplay(){const saved=Array.from(history);return ()=>history.splice(0,Infinity,...saved)},
    renderStage(){captures.push(Array.from(history))}
 })
 const start=.117,step=1.25/60
 for(let i=0;i<=4;i++)await scene.sampleDeterministicAsync(start+i*step,i?step:0)
 for(let i=0;i<captures.length;i++){
   const expected=[],time=start+i*step
   advanceFixedSeek({tick:0},start,time,120,(at,dt)=>{expected.push([at,dt])},()=>true,assert.fail,1e6)
   assert.deepEqual(captures[i],expected)
 }
 await scene.sampleDeterministicAsync(start+5*step,step)
 assert.equal(history.at(-1)[1],0);scene.releaseCaptureDisplay()
 assert.equal(history.at(-1)[1],1/120)
})
