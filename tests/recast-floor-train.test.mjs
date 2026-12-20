import test from 'node:test'
import assert from 'node:assert/strict'
import { AnimationClip, Matrix4, Object3D, Quaternion, Vector3 } from 'three'
import { floorTrainSupport, FloorTrain, isTrainWalk } from '../src/engine/FloorTrain.ts'

const close=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,`${a} /= ${b}`)
const clip=(name, nodes=[])=>new AnimationClip(name,1,nodes.map(n=>({name:n+'.quaternion'})))
const threeNodes=['bone_dresscover_B_03','bone_dress_BL_03','bone_dress_BR_03']
test('native dress or non-grounded performances are not classified as a borrowed ground gait',()=>{
 for(const n of ['Move_Ing','CH0238_Move_Start','Cafe_Walk','Run'])assert.equal(isTrainWalk(clip(n)),true)
 for(const n of ['Formation_Idle','Jump_Run','EX_Move_Ing','Vital_Dying_Ing'])assert.equal(isTrainWalk(clip(n)),false)
 assert.equal(isTrainWalk(clip('Move_Ing',threeNodes)),false)
 assert.equal(floorTrainSupport(.02,.35,.01),1);assert.equal(floorTrainSupport(.34,.35,.01),0)
})
test('a proven flattened train follows its authored hem, actor planar turn and user lift, never the donor hip pitch',()=>{
 const ref=new Object3D(),a=new Object3D();a.position.y=.36;ref.add(a)
 const anchors=[],byName=new Map()
 for(const [i,n] of threeNodes.entries()){let b=new Object3D();b.name=n;b.position.set((i-1)*.1,.02,-.43);ref.add(b);byName.set(n,{node:b});anchors.push(b)}
 ref.updateWorldMatrix(true,true)
 const target=new Object3D();target.position.set(.2,.35,-.15);target.rotation.set(-1.1,.2,.15);target.updateWorldMatrix(true,true)
 const rig={byKey:new Map([['bip001_pelvis',{node:a}]]),byName,player:{dispose(){}},sample(){}}
 const walk=clip('Cafe_Walk',threeNodes),panel=anchors[0],train=FloorTrain.build(rig,walk,new Set(anchors),target,()=>true),m=new Matrix4().makeTranslation(1,.55,1)
 assert.equal(FloorTrain.build(rig,walk,new Set(anchors),target,()=>false),undefined)
 assert.ok(train);train.sample(.5);train.prepare(new Matrix4(),.2);train.blend(panel,m,new Matrix4(),new Matrix4())
 close(m.elements[13],.22);close(Math.hypot(m.elements[12]-.2,m.elements[14]+.15),Math.hypot(.1,.43))
 target.scale.set(0,0,0);target.updateWorldMatrix(true,true);train.prepare(new Matrix4(),0);let old=m.clone();train.blend(panel,m,new Matrix4(),new Matrix4());assert.deepEqual(m.elements,old.elements)
 assert.equal(FloorTrain.build(rig,clip('Cafe_Walk',threeNodes.slice(1)),new Set(anchors),a,()=>true),undefined)
 anchors.forEach(b=>b.position.z=-.005);ref.updateWorldMatrix(true,true)
 assert.equal(FloorTrain.build(rig,walk,new Set(anchors),target,()=>true),undefined)
})