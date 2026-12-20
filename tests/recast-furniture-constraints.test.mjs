import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, BoxGeometry, BufferAttribute, Group, MeshBasicMaterial, Object3D, Quaternion, Skeleton, SkinnedMesh, Vector3 } from 'three'
import { weightedOwner, sourceBoneKey, bonePath, mapBranches, RigBinding } from '../src/engine/RigBinding.ts'
import { originalRotationLinks, BorrowedRotationLinks } from '../src/engine/RecastNativeRotations.ts'
import { FurnitureGripSurface, palmPoint } from '../src/engine/FurnitureGripSurface.ts'
import { defaultRig } from '../src/engine/RigDefinition.ts'
import native from '../src/data/recastRotations.json' with {type:'json'}

const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<t,`expected ${a} ~ ${b}`)
function b(name,parent,raw=name) {const n=new Bone();n.name=name;n.userData.name=raw;parent.add(n);return n}
test('a halo reference listed first does not own the actor biped; only positive Body weights claim anatomical bones',()=>{
 const root=new Group(),halo=b('HaloRoot',root),fake=b('Bip001',halo),fakeSp=b('Bip001_Pelvis',fake,'Bip001 Pelvis'),real=b('Bip001_1',root,'Bip001'),realSp=b('Bip001_Pelvis_1',real,'Bip001 Pelvis')
 const body=new SkinnedMesh(new BoxGeometry(.3,.5,.2),new MeshBasicMaterial());body.name='CH_Body'
 const count=body.geometry.attributes.position.count,idx=[],w=[]
 for(let i=0;i<count;i++){idx.push(0,1,0,0);w.push(0,1,0,0)}
 body.geometry.setAttribute('skinIndex',new BufferAttribute(new Uint16Array(idx),4))
 body.geometry.setAttribute('skinWeight',new BufferAttribute(new Float32Array(w),4))
 body.bind(new Skeleton([fakeSp,realSp]));const nodes=[fake,fakeSp,real,realSp];const genuine=weightedOwner(nodes,[body])
 assert.equal(genuine.has(fakeSp),false);assert.equal(genuine.has(realSp),true);assert.equal(genuine.has(real),true)
 const wrap=node=>({node,key:sourceBoneKey(node),path:bonePath(node,root),primaryWeight:genuine.has(node)})
 const a=new RigBinding(nodes.map(wrap)),d=new RigBinding([wrap(real),wrap(realSp)])
 assert.equal(a.byKey.get('bip001').node,real);assert.equal(mapBranches(a,d,false).size,2)
 assert.ok([...mapBranches(a,d,false).keys()].every(j=>genuine.has(j.node)))
})
test('native rotation constraints require their own ordinal, full-path root and source agreement; skip authored offsets and overrides',()=>{
 const key=Object.keys(native)[0],[count,rows]=native[key],[id,name,si,sname]=rows[0]
 const root=new Group(),holder=b('carrier',root),src=b(sname,root),dst=b(name,holder);const doc={nodes:Array.from({length:count},()=>({name:''}))}
 doc.nodes[id].name=name;doc.nodes[si].name=sname;const indices=new Map([[dst,{nodes:id}],[src,{nodes:si}]])
 const pairs=originalRotationLinks(key,doc,indices,root);assert.equal(pairs.length,1)
 root.rotation.set(.2,.8,-.1);holder.rotation.set(.3,.1,.7);src.rotation.set(-.6,.3,.1);dst.position.set(.1,-.2,.1)
 const prior=dst.quaternion.clone(),pos=dst.position.clone(),solver=new BorrowedRotationLinks(root,pairs)
 solver.apply(defaultRig());near(dst.getWorldQuaternion(new Quaternion()).angleTo(src.getWorldQuaternion(new Quaternion())),0);near(dst.position.distanceTo(pos),0)
 solver.restore();near(dst.quaternion.angleTo(prior),0)
 solver.apply({...defaultRig(),overrides:{[name]:{muted:true}}});near(dst.quaternion.angleTo(prior),0)
 doc.nodes[id].name='other';assert.equal(originalRotationLinks(key,doc,indices,root).length,0)
 assert.equal(originalRotationLinks('jp-actors/10135.glb',doc,indices,root).length,0)
})
test('a moving hand leaves a named furniture surface; invisible or unrelated surfaces cannot manufacture a contact',()=>{
 const o=new Object3D(),mesh=new SkinnedMesh(new BoxGeometry(.01,.01,.01),new MeshBasicMaterial()),j=b('stick',o)
 mesh.bind(new Skeleton([j]));const count=mesh.geometry.attributes.position.count
 mesh.geometry.setAttribute('skinIndex',new BufferAttribute(new Uint16Array(4*count),4))
 const w=new Float32Array(4*count);for(let i=0;i<count;i++)w[i*4]=1;mesh.geometry.setAttribute('skinWeight',new BufferAttribute(w,4));o.add(mesh)
 const surf=new FurnitureGripSurface([mesh]);surf.refresh();assert.ok(surf.strength(new Vector3(),.15)>.99);near(surf.strength(new Vector3(.5,0,0),.15),0)
 mesh.visible=false;surf.refresh();near(surf.strength(new Vector3(),.15),0)
 const hand=b('Bip001_L_Hand',o),base=b('Bip001_L_Finger2',hand);base.position.x=.05;near(palmPoint(hand,new Vector3()).x,.0325)
})
