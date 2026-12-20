import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Mesh,PlaneGeometry,MeshBasicMaterial} from 'three'
import {StudioModel} from '../src/engine/ModelLoader.ts'
import {nativeEvents,nativeMouthAt,nativeOrdinal,applyNativeMouth,releaseNativeMouth,keyAt} from '../src/engine/NativeMotionEvents.ts'

test('real r98 Megu flipped-zero source survives serialization, seek and catalog identity',()=>{
 const c={name:'Normal_Callsign_Random',duration:1.7333334684371948}
 const e=nativeEvents('Megu',c,15)
 assert.ok(e)
 const s={externalClips:[],recast:{nativeClip:{name:c.name,index:0}}}
 assert.equal(nativeOrdinal(s,{animations:[c]},c),0)
 assert.equal(nativeOrdinal(s,{animations:[{...c}]},c),-1) // imported lookalike
 assert.deepEqual([0,1,2,0].map(t=>nativeMouthAt(['',2,[[0,300],[1,null,2],[2,null]],[]],t)),[300,undefined,null,300])
 assert.deepEqual([0,.4,1.1,.4,0].map(t=>nativeMouthAt(e,t)),[-0,-3,-1,-3,-0])
 assert.equal(nativeEvents('Megu',c,1),undefined)
 assert.equal(nativeEvents('Megu',{...c,duration:3},15),undefined)
 assert.equal(nativeEvents('NPC Yukino',c),undefined)
 assert.equal(nativeMouthAt(undefined,.4),undefined)
 assert.equal(nativeMouthAt(['',2,[[1,30]],[]],0),null)
})
function model(cards){
 const root=new Group()
 const entries=cards.map(([name,v])=>{
  const m=new Mesh(new PlaneGeometry(.2,.2),new MeshBasicMaterial({name:'X_EyeMouth_'+name}))
  m.name=name;m.morphTargetInfluences=[v];root.add(m);return m
 })
 const instance=new StudioModel(root,[],1)
 return {m:instance,entries,weights:()=>entries.map(x=>x.morphTargetInfluences[0])}
}
test('chooses authored normal/flipped cards independently; no borrowed UV, stale morph, or neighbour guesses',t=>{
 const {m,entries,weights}=model([['Mouth_0',1],['Mouth_0_Flipped',1],['Mouth_101',0],['Mouth_102',1]])
 t.after(()=>m.dispose())
 const orig=entries.map(x=>x.geometry)
 for(const [tile,expected] of [[-0,[1,0,1,1]],[0,[0,1,1,1]],[101,[1,1,0,1]],[102,[1,1,1,0]],[103,[1,1,0,1]],[null,[1,1,0,1]]]){
   releaseNativeMouth(m);applyNativeMouth(m,tile,true)
   assert.deepEqual(weights(),expected);assert.ok(entries.every((c,i)=>c.geometry===orig[i]))
 }
 releaseNativeMouth(m);assert.deepEqual(weights(),[1,1,0,1])
 applyNativeMouth(m,-102,true)
 assert.notEqual(entries[3].geometry,orig[3])
 const before=orig[3].getAttribute('uv'),after=entries[3].geometry.getAttribute('uv')
 for(let i=0;i<before.count;i++){assert.equal(after.getX(i),1-before.getX(i));assert.equal(after.getY(i),before.getY(i))}
 releaseNativeMouth(m);assert.deepEqual(weights(),[1,1,0,1]);assert.equal(entries[3].geometry,orig[3])
 entries[0].morphTargetInfluences[0]=.46
 applyNativeMouth(m,103,false);assert.equal(weights()[0],.46) // own unknown cell honors baked motion
})
test('child renderer events resolve by original owning GLB node and restore on replay, exit and user hide',t=>{
 const root=new Group(),a=new Mesh(new PlaneGeometry(),new MeshBasicMaterial()),b=a.clone()
 a.name=b.name='variant';root.add(a,b)
 const m=new StudioModel(root,[],1);t.after(()=>m.dispose())
 m.nativeRenderers.set(8,{name:'variant',meshes:[a]})
 m.nativeRenderers.set(7,{name:'another_file_variant',meshes:[b]})
 const tracks=[[8,'variant',[[.1,0],[.6,1]]],[7,'variant',[[0,0]]]]
 for(const [time,visible] of [[0,true],[.1,false],[.65,true],[.2,false],[0,true]]){
  m.syncNativeRenderEvents(tracks,time);assert.equal(a.visible,visible);assert.equal(b.visible,true)
 }
 m.setPartEnabled(a,false);m.syncNativeRenderEvents(tracks,.6);assert.equal(a.visible,false)
 m.setPartEnabled(a,true);m.syncNativeRenderEvents(tracks,.2);assert.equal(a.visible,false)
 m.syncNativeRenderEvents(undefined,.6);assert.equal(a.visible,true)
 assert.equal(keyAt([],1),undefined)
})
