import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {AnimationClip, NumberKeyframeTrack} from 'three'
import {RiderGeometry} from '../src/engine/RiderGeometry.ts'
import { defaultRig } from '../src/engine/RigDefinition.ts'
import { RiderGearContact } from '../src/engine/RiderGearContact.ts'
import {ModelLoader} from '../src/engine/ModelLoader.ts'
const root=fileURLToPath(new URL('../',import.meta.url)), base=join(root,'..','kivotos-studio-data-story-actors','story-actors')
const files=['LadiesBikerAR-f17264e5a5dc.glb','LadiesBikerMG-3b175501fb5c.glb','LadiesBikerSG-0a63fd22e8b5.glb']
const ordinary=join(root,'..','kivotos-studio-data-studio-assets','studio-models','Sena (Casual).glb')
globalThis.self=globalThis
globalThis.document={baseURI:'https://fixtures.invalid/'}
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}})
globalThis.ProgressEvent??=class extends Event{constructor(type,props){super(type);Object.assign(this,props)}}
const loader=new ModelLoader(1)
async function glb(file){const b=await readFile(file);return loader.load(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength))}
function arm(m){return m.bodyMeshes.find(x=>x.skeleton&&/Ladies_Biker_.._Body/.test(x.name))}
const missing=!existsSync(ordinary)||!files.every(f=>existsSync(join(base,f)))
for(const f of files)test('mounted non-rider / original mesh and explicit authored driving: '+f,{skip:missing},async()=>{
 const [actor,source,companion]=await Promise.all([glb(join(base,f)),glb(ordinary),glb(join(base,files[0]))])
 try{
  const mesh=arm(actor),g=mesh.geometry;assert.ok(mesh&&g)
  const all=new Set(g.index.array),before=g.index.count,body=actor.root.getObjectByName('Bip001'),weapon=actor.root.getObjectByName('Bip001_Weapon_01')
  assert.ok(body)
  const gearNodes=new Set();weapon.traverse(o=>gearNodes.add(o));const chosen=RiderGearContact.from(actor,actor.root.getObjectByName('bone_body'),gearNodes,actor.animations[0]);
  assert.equal(chosen?.support.name,{LadiesBikerAR:'Bip001_R_Hand',LadiesBikerMG:'bone_body',LadiesBikerSG:'Bip001_L_Hand'}[f.split('-')[0]], 'native attachment must follow physical mesh sole nearby hand or chassis');
  function visited(v,marked){for(let n=v;n;n=n.parent)if(n===marked)return true;return false}
  const touched=new Map();const a=g.attributes
  for(const v of all){
   const names=[];let person=false;
   for(let j=0;j<4;j++){
    if(!a.skinWeight.getComponent(v,j))continue;
    const b=mesh.skeleton.bones[a.skinIndex.getComponent(v,j)];names.push(b.name);
    if(visited(b,body)&&(!weapon||!visited(b,weapon)))person=true
   }
   touched.set(v,{names,person})
  }
  const r=new RiderGeometry(actor,source);r.apply(source.animations[11])
  const kept=new Set(mesh.geometry.index.array)
  assert.ok(kept.size>500&&kept.size<all.size,JSON.stringify([f,all.size,kept.size]))
  for(const [v,refs] of touched)if(refs.person)assert.ok(kept.has(v),'missing body bind '+refs.names)
  assert.equal([...kept].filter(v=>touched.get(v).names.every(n=>/wheel_rot/i.test(n))).length,0)
  assert.equal([...kept].filter(v=>touched.get(v).names.every(n=>n==='Bip001_Weapon_01')).length,0)
  const filtered=mesh.geometry
  r.apply(source.animations[11]);assert.equal(mesh.geometry,filtered)
  assert.equal(g.index.count,before);r.dispose();assert.equal(mesh.geometry,g)
  const riding=new RiderGeometry(actor,companion)
  riding.apply(companion.animations[0]);assert.equal(mesh.geometry,g,'original native rider/wheel argument')
  const originalX=actor.root.scale.x;riding.apply(companion.animations[0],{...defaultRig(),mirror:true});assert.equal(actor.root.scale.x,-originalX);riding.releasePose();assert.equal(actor.root.scale.x,originalX)
  riding.apply(new AnimationClip('Unrelated',1,[new NumberKeyframeTrack('Bip001.position[x]',[0,1],[0,1])]))
  assert.notEqual(mesh.geometry,g);riding.apply(companion.animations[0]);assert.equal(mesh.geometry,g);riding.dispose()
  const own=new RiderGeometry(actor,actor);own.apply(actor.animations[0]);assert.equal(mesh.geometry,g);own.dispose()
  console.log('rider triangles / referenced vertices:',f,before/3,filtered.index.count/3,all.size,kept.size)
 } finally{actor.dispose();source.dispose();companion.dispose()}
})
