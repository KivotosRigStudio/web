import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Object3D } from 'three'
import { locateMotionBranch, tagMotionFile } from '../src/engine/MotionBranch.ts'
import { rigBones } from '../src/engine/ModelLoader.ts'
function mk(parent,name,raw=name) {
  const n=new Object3D();n.name=name;n.userData.name=raw;parent.add(n);return n
}
function paired() {
  const root=new Group(),stage=mk(root,'ScCutScene_EN0012'),shared=mk(stage,'bone_root')
  const n=mk(shared,'bone_root_NPC0001'),a=mk(n,'Bip001'),aHead=mk(a,'Bip001_Head','Bip001 Head')
  const e=mk(shared,'bone_root_EN0012'),b=mk(e,'Bip001_1','Bip001'),bHead=mk(b,'Bip001_Head_1','Bip001 Head')
  const rest=new Map();root.traverse(o=>rest.set(o,{}))
  return {root,stage,shared,n,e,a,aHead,b,bHead,rest}
}
test('a dual-performer motion follows its selected catalog role, not first traversal or a loader numeric suffix',()=>{
  const m=paired(),mkFile=()=>new Blob([])
  for(const [role,expected,yes,no] of [['en0012',m.e,m.bHead,m.aHead],['npc0001',m.n,m.aHead,m.bHead]]) {
    const branch=locateMotionBranch(tagMotionFile(mkFile(),role),m.root)
    assert.equal(branch,expected)
    const joints=rigBones({...m,motionBranch:branch})
    assert.ok(joints.includes(yes));assert.ok(!joints.includes(no));assert.ok(joints.includes(m.shared))
  }
  assert.throws(()=>locateMotionBranch(tagMotionFile(mkFile(),'absent'),m.root),/unresolved_recast_rig/)
  assert.equal(locateMotionBranch(mkFile(),m.root),undefined)
})
test('only distinct character hubs with actual biped children prove two performers',()=>{
  const m=paired(),f=tagMotionFile(new Blob([]),'en0012')
  m.n.name='HaloRoot'; m.n.userData.name='HaloRoot'
  assert.equal(locateMotionBranch(f,m.root),undefined)
  m.n.name='bone_root_EN0012_1';m.n.userData.name='bone_root_EN0012'
  assert.throws(()=>locateMotionBranch(f,m.root),/unresolved_recast_rig/)
})