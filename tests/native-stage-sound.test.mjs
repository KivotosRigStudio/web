import test from 'node:test'
import assert from 'node:assert/strict'
import {NativeSoundPlayer,nativeSounds} from '../src/engine/NativeSoundPlayer.ts'
import {nativeStageSound,nativeMixCues,nativePlaybackRate} from '../src/engine/NativeStageSound.ts'
const rgba='474733394f0c423ba7ad'
const clip=nativeSounds('Aru (Dress)',{name:'Public01',duration:3.7},30)
const plan=()=>({source:'Aru (Dress)',parts:[{index:30,track:clip,span:3.7}],loop:false})
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b)
test('the same source animation in copied slots does not double gain, independent repeats/parts remain distinct',()=>{
 const opts=plan();opts.loop=true
 const t=nativeStageSound([opts,opts],8.5)
 assert.equal(t[2].length,3)
 for(const [i,x] of t[2].entries()){near(x[0],i*3.7+.866667);assert.equal(x[1],rgba)}
 const small={source:'one',loop:false,parts:[{index:1,track:clip,span:4.2},{index:2,track:clip,span:3.7}],windows:[[.8,1.3],[4.7,5.8]]}
 const t2=nativeStageSound([small],8)
 assert.deepEqual(t2[2].map(k=>[+k[0].toFixed(6),k[4]]),[[.866667,1.3],[5.066667,5.8]])
 assert.equal(nativeStageSound([{...small,windows:[[2,3.5]]}],8),undefined)
})
test('offline cropped/pitched original sound uses identical stage event, clipped tails, actual duration, no silent source loads',()=>{
 const t=nativeStageSound([plan()],3.7)
 let c=nativeMixCues(t,.45,.85,2);assert.equal(c.length,1)
 near(c[0].at,(.866667-.45)/2);near(c[0].offset,0);near(c[0].gain,.4);near(c[0].rate,2);near(c[0].until,.85)
 c=nativeMixCues(t,1,.8/.75,.75)
 near(c[0].at,0);near(c[0].offset,1-.866667);near(c[0].rate,.75)
 assert.ok(c[0].url.endsWith(rgba+'.wav'));assert.equal(nativeMixCues(t,3.4,.2,1).length,0)
 assert.equal(nativeMixCues(t,.1,.1,1).length,0);assert.equal(nativeMixCues(undefined,0,1,1).length,0)
 assert.equal(nativePlaybackRate(2,3),4)
})
test('realtime presentation stops the current WAV when its receiver visibility window ends',()=>{
 const a=[];const p=new NativeSoundPlayer(()=>{let item={play(){return Promise.resolve()},pause(){this.stopped=true}};a.push(item);return item})
 const t=nativeStageSound([{...plan(),windows:[[.8,1.2]]}],3.7)
 for(const [v,playing] of [[.8,false],[.9,true],[1.1,true],[1.25,true]])p.sample(0,'slot',t,v,0,playing,1,false,0,3.7)
 assert.equal(a.length,1);assert.equal(a[0].stopped,true)
})