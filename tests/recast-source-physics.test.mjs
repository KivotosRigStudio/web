import test from 'node:test'
import assert from 'node:assert/strict'
import { AnimationClip, Bone, Group, InterpolateDiscrete, Vector3, VectorKeyframeTrack } from 'three'
import { bindFilePhysics, physicsFileKey } from '../src/engine/AuthorPhysics.ts'
import { bindHeight, scaleAroundRoot, isolateCastScale, scaleAt, storyScale } from '../src/engine/RecastScale.ts'
import catalog from '../src/data/recastPhysics.json' with {type:'json'}
import { SpringBoneSolver } from '../src/engine/SpringBoneSolver.ts'
import { StudioModel,rigBones } from '../src/engine/ModelLoader.ts'
import { defaultRig } from '../src/engine/RigDefinition.ts'

const near=(x,y,eps=1e-7)=>assert.ok(Math.abs(x-y)<=eps,`expected ${x}≈${y}`)
test('file-scoped source physics validates exact raw node indices, names and ancestry rather than names alone',async()=>{
  const key='studio-models/Asuna (School Uniform).glb'
  assert.equal(physicsFileKey('/models/'+encodeURI(key)+'?v=2'),key)
  assert.equal(physicsFileKey('/exports/Asuna.glb'),undefined)
  assert.equal(physicsFileKey(new ArrayBuffer(1)),undefined)
  const [count,rows]=catalog.files[key],row=rows.find(q=>q[0]!==q[3]),[i,name,profile,ri,rname]=row
  const root=new Group(),hub=new Bone(),bone=new Bone()
  root.add(hub);hub.add(bone)
  const nodes=Array.from({length:count},()=>({name:'unused'}))
  nodes[i].name=catalog.names[name];nodes[ri].name=catalog.names[rname]
  const a=new Map([[hub,{nodes:ri}],[bone,{nodes:i}]])
  const pass=await bindFilePhysics(key,{nodes},a,root)
  assert.equal(pass.get(bone).damping,catalog.coeffs[profile][0])
  assert.equal(pass.get(bone).gy,catalog.coeffs[profile][6])
  root.add(bone)
  assert.equal((await bindFilePhysics(key,{nodes},a,root)).has(bone),false)
  hub.add(bone);nodes[i].name+=' other';assert.equal((await bindFilePhysics(key,{nodes},a,root)).has(bone),false)
  assert.equal(await bindFilePhysics(key,{nodes:nodes.slice(1)},a,root),undefined)
})

function sampleSpring(profile){
  const root=new Group()
  const make=(name,parent,x,y,z)=>{const b=new Bone();b.name=name;b.position.set(x,y,z);parent.add(b);return b}
  const head=make('Bip001_Head',root,0,1,0),hair=make('bone_hair_front',head,.1,0,0),end=make('bone_hair_front_01',hair,0,-.08,.04)
  const model=new StudioModel(root,[],1),s=new SpringBoneSolver(rigBones(model),model.rest,new Set(),defaultRig().spring,undefined,new Map([[hair,profile],[end,profile]]))
  assert.ok(s.particles.some(p=>p.bone===hair&&p.author))
  s.step(0)
  for(let i=0;i<24;i++){head.position.x=.015*Math.sin(i*.4);root.updateMatrixWorld(true);s.step(1/120)}
  const q=s.particles.find(p=>p.bone===hair).swing.clone();model.dispose();return q
}
test('file-bound damping/elasticity/stiffness and signed gravity reach the actual spring, not only an index',()=>{
 const base={damping:.4,elasticity:.05,stiffness:0,inert:.2,hz:60,gx:0,gy:-30,gz:0}
 const free=sampleSpring(base),fixed=sampleSpring({...base,stiffness:1}),repeat=sampleSpring(base)
 assert.ok(free.angleTo(fixed)>1e-3);near(free.angleTo(repeat),0,1e-6)
})

test('cast scale preserves source STEP interpolation and a zero/negative scale cannot lose the moving hip anchor',()=>{
 const times=[0,1,2],track=new VectorKeyframeTrack('Bip001.scale',times,[1,1,1,0,0,0,-1,-1,-1],InterpolateDiscrete)
 const r=isolateCastScale(new AnimationClip('step',2,[track]));assert.equal(r.scale,track)
 for(const [t,k] of [[.8,1],[1.8,0],[2,-1],[.8,1]])near(scaleAt(track,t),k)
 const group=new Group(),carrier=new Group(),hip=new Bone()
 group.position.set(2,1,0);group.scale.set(2,2,2);group.rotation.y=.3;carrier.position.set(.3,.1,0);hip.position.set(.1,.7,-.2)
 group.add(carrier);carrier.add(hip)
 const base={position:group.position.toArray(),scale:group.scale.toArray()},expected=hip.getWorldPosition(new Vector3())
 for(const k of [1,0,-1,0,.25,1]){scaleAroundRoot(group,hip,base,k);near(hip.getWorldPosition(new Vector3()).distanceTo(expected),0)}
})

test('stature handles seated/right-only and space-name rigs without cross-rig or low threshold scaling',()=>{
 function make(giant,folded){
  const root=new Group(),rest=new Map(),v=(x,y,z)=>new Vector3(x*giant,y*giant,z*giant)
  const j=(name,parent,pos)=>{const n=new Bone();n.name=name;parent.add(n);rest.set(n,{restWorldPos:pos});return n}
  const p=j('Bip001 Pelvis',root,v(0,1,0))
  const top=j('Bip001 Spine',p,v(0,1.25,0));j('Bip001 Head',top,v(0,1.5,0))
  const thigh=j('Bip001 R Thigh',p,v(0,1,0)),calf=j('Bip001 R Calf',thigh,folded?v(.5,1,0):v(0,.5,0))
  j('Bip001 R Foot',calf,folded?v(.5,.5,0):v(0,0,0))
  return {root,rest}
 }
 near(bindHeight(make(1,true)),1.5);near(storyScale(make(1,true),make(12,false)),12);near(storyScale(make(1,false),make(2,true)),1)
})
