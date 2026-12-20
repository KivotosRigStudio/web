import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { parseCafeCatalog, cafePartnerTracks } from '../src/services/cafeCatalog.ts'

const original = fileURLToPath(new URL('../../kivotos-studio-data/jp-cafe/r98-7213edc/',import.meta.url))
const overlay = fileURLToPath(new URL('../public/jp-cafe/',import.meta.url))
const ready = existsSync(join(original,'index.json')) && existsSync(join(overlay,'index.json'))
const local = ready ? test : test.skip
const sha = b => createHash('sha256').update(b).digest('hex')
function glb(file) {
 const b=readFileSync(file), n=b.readUInt32LE(12); assert.equal(b.readUInt32LE(8),b.length)
 assert.equal(b.toString('ascii',0,4),'glTF');assert.equal(b.toString('ascii',16,20),'JSON')
 assert.equal(b.toString('ascii',24+n,28+n),'BIN\x00')
 const d=JSON.parse(b.subarray(20,20+n));return {d,b,bin:b.subarray(28+n,28+n+d.buffers[0].byteLength)}
}
function floats({d,bin}, index) {
 const a=d.accessors[index],v=d.bufferViews[a.bufferView],n=({SCALAR:1,VEC3:3,VEC4:4})[a.type]
 assert.equal(a.componentType,5126);const offset=(v.byteOffset||0)+(a.byteOffset||0)
 return Array.from({length:a.count*n},(_,i)=>bin.readFloatLE(offset+4*i))
}
const sorted=a=>a.slice().sort((u,v)=>u-v)
local('the 525 old selections and their URLs survive; actor roles belong only to their source branch',()=>{
 const raw=readFileSync(join(original,'index.json'))
 assert.equal(sha(raw),'98757dcb5f1f2f1bfaab6e686c6d44a239c6131fc44879aea472a6524f589a1b')
 const old=parseCafeCatalog(JSON.parse(raw)),curr=parseCafeCatalog(JSON.parse(readFileSync(join(overlay,'index.json'))))
 assert.equal(old.reduce((n,e)=>n+e.motions.length,0),525);assert.equal(curr.reduce((n,e)=>n+e.motions.length,0),533)
 assert.equal(curr.length,old.length+1)
 for(let i=0;i<old.length;i++){const src=old[i],next=curr[i];assert.deepEqual({...next,motions:next.motions.slice(0,src.motions.length)},src)}
 const exp={'207312':[[0,2],[3,1]],'210391':[[2,2],[3,2]],'211311':[[10,2],[11,2]],'211314':[[2,2],[3,2]],'211325':[[0,1]]}
 for(const [key,scenes] of Object.entries(exp))for(const [pos,expected] of scenes){
  const item=curr.find(e=>e.id===key),m=item.motions[pos];assert.equal(1+cafePartnerTracks(item,m).size,expected)
  if(key==='211314')assert.equal(m.furnitureClip,undefined)
 }
})
local('new prop branches retain every original mesh, texture, animation and binary accessor byte',()=>{
 for(const [id,clip] of [['210391','Furniture_300391'],['211311','Furniture_301311']]){
  const a=glb(join(original,'models',id+'.glb')),b=glb(join(overlay,'models',id+'.glb'))
  for(const field of ['scenes','scene','nodes','skins','meshes','images','textures','materials'])assert.deepEqual(b.d[field],a.d[field])
  for(const field of ['bufferViews','accessors','animations'])assert.deepEqual(b.d[field].slice(0,a.d[field].length),a.d[field])
  assert.deepEqual(b.bin.subarray(0,a.bin.length),a.bin)
  assert.equal(b.d.animations.length,a.d.animations.length+1)
  const added=b.d.animations.at(-1);assert.equal(added.name,clip)
  assert.ok(added.channels.length>=24);let moving=0
  for(const ch of added.channels){const s=added.samplers[ch.sampler],v=floats(b,s.output),t=floats(b,s.input);
   assert.ok(t.every((x,i)=>Number.isFinite(x)&&(!i||x>t[i-1])));assert.ok(v.every(Number.isFinite));
   if(v.some((x,i)=>Math.abs(x-v[i%({translation:3,scale:3,rotation:4}[ch.target.path])])>1e-4))moving++
  }
  assert.ok(moving>0,clip+' animated channels')
 }
})
local('the added blanket set uses two skinned geometries, real embedded texture and the 422 character tracks from the matching source prefab',()=>{
 const b=glb(join(overlay,'models','211325.glb')), actor=glb(join(overlay,'motion','10155--7639150215815240083.glb'))
 assert.equal(b.d.nodes.length,17);assert.equal(b.d.meshes.length,2);assert.deepEqual(sorted(b.d.skins.map(s=>s.joints.length)),[2,8])
 assert.deepEqual(sorted(b.d.meshes.map(m=>b.d.accessors[m.primitives[0].attributes.POSITION].count)),[308,4929])
 for(const m of b.d.meshes){const a=m.primitives[0].attributes;assert.equal(b.d.accessors[a.JOINTS_0].count,b.d.accessors[a.WEIGHTS_0].count)}
 assert.equal(b.d.images[0].mimeType,'image/png');const bv=b.d.bufferViews[b.d.images[0].bufferView];assert.equal(bv.byteLength,211089);assert.equal(b.bin.subarray(bv.byteOffset,bv.byteOffset+8).toString('hex'),'89504e470d0a1a0a')
 assert.equal(b.d.animations[0].name,'Furniture_301325');assert.equal(b.d.animations[0].channels.length,36)
 assert.equal(actor.d.animations[0].name,'CH0327_Cafe_my_event098_blanketset_01');assert.equal(actor.d.animations[0].channels.length,422)
})
