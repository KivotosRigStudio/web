import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {NativeSoundPlayer,nativeSounds} from '../src/engine/NativeSoundPlayer.ts'

test('only forward-presentation crossings generate one-shot sound; seek, capture/reset, replacement and pause are silent',()=>{
 const made=[]
 const p=new NativeSoundPlayer(src=>{
   const a={src,starts:0,pauses:0,play(){this.starts++;return Promise.resolve()},pause(){this.pauses++}}
   made.push(a);return a
 })
 const s=['clip',1,[[0,'0',.7,.5],[.3,'1',1,1],[.8,'2',.4,1]]]
 const step=(time,revision,playing=true,wrap=false,owner='A',lo=0,hi=1)=>p.sample(1,owner,s,time,revision,playing,1,wrap,lo,hi)
 step(0,1,false);step(.05,1);step(.31,1);step(.31,1);assert.deepEqual(made.map(a=>a.src),['/native-sfx/0.wav','/native-sfx/1.wav'])
 assert.equal(made[0].volume,.7);assert.equal(made[0].playbackRate,.5)
 step(.9,2,false);step(.1,3,false);step(.4,4,false)
 assert.equal(made.length,2);assert.equal(made[0].pauses,1)
 step(.45,4);assert.equal(made.length,2)
 step(.81,4);assert.equal(made.length,3)
 step(.32,4,true,true,'A',.2,.91);assert.equal(made.length,4);assert.ok(made[3].src.endsWith('/1.wav'))
 step(.95,4,true,false,'B');assert.equal(made.length,4)
 p.prune(new Set());step(.98,4);assert.equal(made.length,4)
 p.reset()
})
test('ordinary AudioInfo references are packaged WAVs, not generated substitute tones',()=>{
 const e=nativeSounds('Aru (Dress)',{name:'Public01',duration:2.0},30)
 // Duration is checked. Use the source-specific record for exact values.
 const map=JSON.parse(readFileSync(new URL('../src/data/nativeAudioEvents.json',import.meta.url)))
 const source=map['Aru (Dress)'][30]
 const track=nativeSounds('Aru (Dress)',{name:source[0],duration:source[1]},30)
 assert.ok(track);assert.deepEqual(track[2],source[2])
 assert.equal(nativeSounds('Aru (Dress)',{name:source[0],duration:source[1]},31),undefined)
 if(source[1]!==2)assert.equal(e,undefined)
 for(const t of Object.values(map).flatMap(Object.values))
   for(const [,digest] of t[2]){
     const bytes=readFileSync(new URL('../public/native-sfx/'+digest+'.wav',import.meta.url))
     assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WAVE')
   }
})
