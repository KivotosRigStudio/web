import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { AnimationClip, Group, VectorKeyframeTrack } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { ClipPlayer } from '../src/engine/ClipPlayer.ts'
import { absoluteSampleClip } from '../src/engine/ClipKeyTimes.ts'

const equal=(a,b,eps=1e-5)=>{assert.equal(a.length,b.length);for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<eps,`[${i}] ${a[i]} vs ${b[i]}`)}
test('play and reverse-seek preserve both sides of an authored jump at an equal timestamp',()=>{
  const track=new VectorKeyframeTrack('Joint.position',[0,1,1,2],[0,0,0,1,0,0,9,0,0,10,0,0])
  const clip=new AnimationClip('jump',2,[track]), root=new Group(),joint=new Group()
  joint.name='Joint';root.add(joint)
  const player=new ClipPlayer(root)
  for(const [at,want] of [[0,0],[.5,.5],[.999,.999],[1,9],[1.5,9.5],[2,10],[1,9],[.5,.5]]) {
    player.sample(clip,at); equal(joint.position.toArray(),[want,0,0])
  }
  assert.deepEqual([...track.times],[0,1,1,2]);assert.equal(absoluteSampleClip(clip),absoluteSampleClip(clip))
  const good=new AnimationClip('good',2,[new VectorKeyframeTrack('.position',[0,2],[0,0,0,1,0,0])])
  assert.equal(absoluteSampleClip(good),good);player.dispose()
})
// Load the original sampler through GLTFLoader, without loading unrelated meshes or textures.
function channel(bytes,ordinal,index) {
  const size=bytes.readUInt32LE(12), json=JSON.parse(bytes.subarray(20,20+size)), binary=bytes.subarray(28+size)
  const a=json.animations[ordinal], ch=a.channels[index], sampler=a.samplers[ch.sampler]
  const get=id=>{
    const ac=json.accessors[id], v=json.bufferViews[ac.bufferView], width={SCALAR:1,VEC3:3,VEC4:4}[ac.type]
    assert.equal(ac.componentType,5126)
    const data=Buffer.alloc(ac.count*width*4)
    for(let i=0;i<ac.count;i++){
      const offset=(v.byteOffset||0)+(ac.byteOffset||0)+i*(v.byteStride||width*4)
      binary.copy(data,i*width*4,offset,offset+width*4)
    }
    return {ac:{type:ac.type,count:ac.count,componentType:5126},data,width}
  }
  const input=get(sampler.input),output=get(sampler.output)
  const bin=Buffer.concat([input.data,output.data])
  const make=Buffer.from(JSON.stringify({asset:{version:'2.0'},scenes:[{nodes:[0]}],scene:0,nodes:[{name:'Joint'}],
    buffers:[{byteLength:bin.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:input.data.length},{buffer:0,byteOffset:input.data.length,byteLength:output.data.length}],
    accessors:[{...input.ac,bufferView:0},{...output.ac,bufferView:1}],
    animations:[{name:'asset',samplers:[{input:0,output:1,interpolation:sampler.interpolation}],channels:[{sampler:0,target:{node:0,path:ch.target.path}}]}]}))
  const jsize=(make.length+3)&~3, glb=Buffer.alloc(28+jsize+bin.length)
  glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(jsize,12);glb.write('JSON',16);glb.fill(32,20,20+jsize);make.copy(glb,20)
  glb.writeUInt32LE(bin.length,20+jsize);glb.write('BIN\0',24+jsize);bin.copy(glb,28+jsize)
  const floatArray=b=>Array.from({length:b.length/4},(_,i)=>b.readFloatLE(4*i))
  return {buf:glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.length),times:floatArray(input.data),values:floatArray(output.data),w:output.width,path:ch.target.path}
}
function reference({times,values,w,path},t) {
  let k=0;while(k+1<times.length && times[k+1]<=t)k++
  const val=(key,vec,component)=>values[(key*3+vec)*w+component]
  if(k+1===times.length||t<=times[0])return Array.from({length:w},(_,c)=>val(k,1,c))
  const d=times[k+1]-times[k], u=(t-times[k])/d
  let a=Array.from({length:w},(_,c)=>(2*u**3-3*u*u+1)*val(k,1,c)+(u**3-2*u*u+u)*d*val(k,2,c)+
    (-2*u**3+3*u*u)*val(k+1,1,c)+(u**3-u*u)*d*val(k+1,0,c))
  if(path==='rotation'){const length=Math.hypot(...a);a=a.map(v=>v/length)}
  return a
}
for(const [name,ordinal,index] of [['Akari (New Year)',8,40],['Ayane (Swimsuit)',17,38],['Mutsuki (New Year)',14,15]]){
  const path=new URL('../../kivotos-studio-data-studio-assets/studio-models/'+encodeURIComponent(name)+'.glb',import.meta.url)
  test('real GLTF cubic duplicate keys: '+name,{skip:existsSync(path)?false:'local r98 model archive unavailable'},async()=>{
    const fixture=channel(readFileSync(path),ordinal,index)
    const j=fixture.times.findIndex((t,i,a)=>i>0&&a[i-1]===t);assert.ok(j>=1)
    const {scene,animations}=await new GLTFLoader().parseAsync(fixture.buf,'')
    const joint=scene.getObjectByName('Joint'), clock=new ClipPlayer(scene), at=fixture.times[j]
    const before=(fixture.times[j-2]+at)/2, after=Math.min(fixture.times.at(-1),at+.003)
    for(const t of [0,before,at-1e-6,at,after,at,before,0]){
      clock.sample(animations[0],t)
      const value=(fixture.path==='rotation'?joint.quaternion:joint.position).toArray()
      equal(value,reference(fixture,t),2e-5)
    }
    clock.dispose()
  })
}
