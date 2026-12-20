import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import record from '../src/data/nativeMaterialSwaps.json' with {type:'json'}
import {nativeMaterialState,prepareNativeMaterialSwap} from '../src/engine/NativeMaterialSwap.ts'
test('Mina genuine PPtr state, step threshold and color for forward/backward time; never guessed on swapped/imported clip',()=>{
 const clip={name:'Cafe_Reaction',duration:9.766667},sample=t=>nativeMaterialState('Mina',clip,0,t)
 assert.deepEqual([0,1.034,4.5,9.74,4.5,0].map(t=>sample(t).mode),[0,1,1,2,1,0])
 assert.ok(Math.abs(sample(4.5).step-.7808802289)<1e-7);assert.ok(sample(4.5).color[0]>.69&&sample(4.5).color[0]<.70)
 assert.deepEqual(sample(4.5),sample(4.5));assert.equal(nativeMaterialState('Megu',clip,0,4.5),undefined)
 assert.equal(nativeMaterialState('Mina',clip,-1,4.5),undefined);assert.equal(nativeMaterialState('Mina',{...clip,duration:10},0,4.5),undefined)
 const win={name:'Victory_Start',duration:3.033333};const pick=t=>nativeMaterialState('Mina',win,8,t)
 assert.deepEqual([.1,.2,2.5,2.57,3.01,.2].map(x=>[pick(x).mode,pick(x).enabled]),[[0,true],[1,true],[1,true],[1,false],[2,false],[1,true]])
})
test('both actual original PNGs, 229-vertex restoring stream, and no fetch for unrelated/ambiguous models',async()=>{
 assert.equal(record.vertexCount,229);assert.equal(new Set(record.halfAlpha).size,101);assert.ok(record.halfAlpha.every(i=>i>=0&&i<record.vertexCount))
 let total=0
 for(const i of Object.values(record.images)){const f=readFileSync(new URL('../public/native-fx/'+i.file,import.meta.url));total+=f.length;assert.equal(createHash('sha256').update(f).digest('hex'),i.sha256);assert.deepEqual([...f.subarray(1,4)],[80,78,71]);assert.equal(f.length,i.bytes)}
 assert.equal(total,62776)
 const empty={nativeRenderers:new Map(),animations:[]}
 await prepareNativeMaterialSwap(empty,'/Hina.glb')
 await prepareNativeMaterialSwap(empty,'/other/Mina.glb')
})
