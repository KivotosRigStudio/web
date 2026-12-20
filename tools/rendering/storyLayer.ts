import { fetchRuntime } from '../../src/services/webRuntime'
import {Box3,BufferAttribute,Color,Group,Matrix4,Mesh,Quaternion,SkinnedMesh,Sphere,Vector3,type Object3D} from 'three'
import type {EffectSource,Take} from './storyStage'
import {RecastBackground} from '../../src/engine/RecastBackground'
import {ExCamera} from '../../src/engine/ExCamera'
import type {BackgroundData} from '../../src/services/recastBackground'
import {readAsset,linear,type Library} from '../../src/engine/rendering/library'
import {updateSun,type SceneLighting,reflectX} from '../../src/engine/rendering/lighting'
import type {RendererSlot} from '../../src/engine/rendering/material'
import {nativeEffects,unlit} from '../../src/story/NativeEffects'
import {curve} from '../../src/story/motion'
import {type StoryBackdrop,type StoryLayer} from './studio'

type Span=[number,number]
type Field={
  data:BackgroundData['data'];library:Library
  attributes:Record<number,Record<string,[Span,number]>>
  items:{renderer:number;materials:number[];layer:number;sort:number;cast:boolean;receive:boolean;root?:number;bind?:number[]
    lightmap?:number;st?:number[];renderingLayer?:number;properties?:{slot:number;key:string;selector:number;samples:Span}[]}[]
}
type Ground={
  id:number;environment:Partial<SceneLighting>
  lights:{direction:number[];color:number[];intensity:number;mask:number;shadows:number;near:number;strength:number;bias:number;normalBias:number}[]
}
// Multiple GroundSceneName links exist for some takes. Select the story map over the character test map.
const stageFields:Record<number,number>={
  763144:24383,763176:24543,763248:24121,5021814:24543,5021826:24257,5021866:24449,
  5022348:23989,5026965:24471,3086458:24039,
  754116:24529,5021682:24077,5021894:24295,5021945:24071,5024951:24095,
  5026236:24513,5026257:24097,5027579:24213,
  3084512:24039,3084685:24039,3086128:24039,3087101:23995,3087156:23995,
}
type Fixed={
  actors:string[]
  data:Field['data'];lens:Span;clear:[number,number,number];cuts:number[]
  field?:{id:number;renderers:number;particles:number}
  native:Pick<Field,'items'|'attributes'|'library'>&{
    mask:number;environment:Partial<SceneLighting>;shadow:Partial<SceneLighting>
    lights:{kind:number;samples:Span;mask:number;shadows:number;near:number}[]}
}
type FX=Awaited<ReturnType<typeof nativeEffects>>
type Track=FX['tracks'][number]&{anchor?:string;socket?:[string,string]}
type Link={actor:Object3D;bone:string;anchor:string}
const shared=readAsset<Library>('/render-data/story/library.json')

function combine(...src:(Library|undefined)[]):Library{
  const library:Library={shaders:{},materials:{},textures:{}}
  for(const part of src)if(part)for(const k of ['shaders','materials','textures'] as const)Object.assign(library[k],part[k])
  return library
}

async function binary(path:string){
  const r=await fetchRuntime(path)
  if(!r.ok)throw Error(path+' HTTP '+r.status)
  return r.arrayBuffer()
}

function pack(data:Field['data'],buffer:ArrayBuffer):BackgroundData {
  return {data,images:new Map(),files:new Set(),floats:([at,n])=>new Float32Array(buffer,at*4,n),
    indices:([at,n])=>new Uint32Array(buffer,at*4,n)}
}

function place(source:BackgroundData,bindings:Pick<Field,'items'|'attributes'>,mask:number,hidden:Set<number>) {
  const stage=new RecastBackground()
  stage.sync(source,0,true)
  const slots:RendererSlot[]=[]
  for(const [i,{materials,root,bind,properties,...params}]of bindings.items.entries()){
    if(hidden.has(params.renderer)||!(mask&(1<<params.layer)))continue
    const object=stage.group.children[i] as Mesh
    const g=source.data.items[i].mesh
    for(const [name,[part,size]] of Object.entries(bindings.attributes[g])){
      if(!object.geometry.hasAttribute(name))object.geometry.setAttribute(name,new BufferAttribute(source.floats(part),size))
    }
    const bone=root!==undefined&&object instanceof SkinnedMesh?object.skeleton.bones[root]:undefined
    const rootBind=bind?new Matrix4().fromArray(bind):undefined
    for(const [j,material]of materials.entries()){
      const slot=Math.min(j,source.data.geometry[g].groups.length-1)
      if(slot<0)continue
      const curves=properties?.filter(v=>v.slot===j).map(v=>({...v,values:source.floats(v.samples)}))
      const update:RendererSlot['update']=curves?.length?u=>{
        for(const {key,selector,values}of curves){
          if(!u[key])continue
          const a=values[stage.currentFrame]
          if(selector===8)u[key].value=a
          else u[key].value.setComponent(selector%4,selector>=4&&selector<7?linear(a):a)
        }
      }:undefined
      slots.push({...params,object,root:bone,rootBind,material,slot,update,grab:true})
    }
  }
  return {slots,stage,advance(t:number){
    stage.sync(source,t,true)
    stage.group.updateMatrixWorld(true)
  }}
}

function lighting(src:Fixed['native'],data:BackgroundData){
  const light=Object.assign(unlit(),src.environment)
  Object.assign(light.shadow,src.shadow)
  const lamps=src.lights.map(l=>({...l,values:data.floats(l.samples)}))
  light.shadow.mask=lamps.reduce((m,l)=>l.kind===1&&l.shadows?m|l.mask:m,0)
  function sample(frame:number){
    if(src.lights.some(l=>l.kind===1))light.intensity=light.shadow.strength=0
    light.lights=[]
    let main=false
    for(const lamp of lamps){
      const {values,kind,mask,shadows,near}=lamp
      const a=values.length===10?0:frame*10
      if(!values[a+9])continue
      const [x,y,z,r,g,b,power,range,strength]=values.subarray(a,a+9)
      if(kind===1&&!main){
        light.direction=[x,y,z]
        light.color=[r,g,b]
        light.intensity=power
        Object.assign(light.shadow,{near,strength:shadows?strength:0,soft:shadows===2})
        main=true
      } else if(kind===2)light.lights.push({position:[x,y,z],mask,range,linearColor:[r,g,b].map(c=>linear(c)*power)})
    }
  }
  sample(0)
  return {light,sample}
}

async function effects(source?:EffectSource):Promise<FX|undefined> {
  if(!source)return
  const {id,chunks=[]}=source
  const fx=await nativeEffects(id,new AbortController().signal,chunks)
  fx.slots.forEach((s,i)=>{s.track=i;s.object.userData.r98Effect=true})
  // WebGLRenderer caches bounds across seeks. The arrays are capacity-sized and contain stale trailing vertices.
  const box=new Box3(),point=new Vector3(),socket=new Matrix4()
  function bounds(){
    for(const s of fx.slots){
      if(!s.object.visible)continue
      const g=s.object.geometry,index=g.index!,p=g.getAttribute('position')
      box.makeEmpty()
      for(let i=0;i<g.drawRange.count;i++)box.expandByPoint(point.fromBufferAttribute(p,index.getX(i)))
      const sphere=box.getBoundingSphere(g.boundingSphere??=new Sphere())
      const values=s.native!.uniforms.hlslcc_mtx4x4unity_ObjectToWorld.value
      sphere.applyMatrix4(socket.fromArray(values)).applyMatrix4(reflectX)
    }
  }
  return {...fx,sample(t){const count=fx.sample(t);bounds();return count}}
}

export async function fixedLayer(key:number,sourceFX:Take['effects'],hidden:Set<number>,useCast:boolean,cameraOffset?:[number,number,number]){
  const path='/story-data/fixed/'+key
  const [asset,buffer,fx]=await Promise.all([readAsset<Fixed>(path+'.json'),binary(path+'.bin'),effects(sourceFX)])
  const source=pack(asset.data,buffer)
  // The Janken prefabs are stored on layer 0 before the minigame assigns its actors to the camera layer.
  const janken=asset.actors.some(name=>name.startsWith('Minigame_858_Unit_'))
  const cast=place(source,asset.native,janken?asset.native.mask|1:asset.native.mask,hidden)
  const illumination=lighting(asset.native,source)
  if(key===5021682){
    // Recorded (1), clip 5021693. The fixed pack omits the Screen MeshRenderer's two material curves.
    const screen=cast.slots.find(s=>s.renderer===4972546)!
    screen.update=u=>{
      const frame=cast.stage.currentFrame
      u._Multiply.value=curve([[0,1,0,0],[30,0,0,null],[351,1,null,null],[355,0,null,null],
        [359,1,null,null],[363,0,null,null],[450,0,null,0],[480,1,0,0]],frame)
      const value=linear(curve([[347,0,0,0],[351,1,0,0],[363,1,0,0],[450,0,0,0]],frame))
      u._Color.value.set(value,value,value,1)
    }
  }
  let terrain:ReturnType<typeof place>|undefined
  let terrainData:Field|undefined
  let fieldFX:FX|undefined
  const fieldId=asset.field?.renderers?asset.field.id:stageFields[key]
  if(fieldId){
    const dir='/story-data/field/'+fieldId
    const [field,buf]=await Promise.all([readAsset<Field>(dir+'.json'),binary(dir+'.bin')])
    if(!asset.field?.renderers){
      const grounds=await readAsset<Record<string,Ground>>('/render-data/story/grounds.json')
      const ground=Object.values(grounds).find(g=>g.id===fieldId)!
      const light=illumination.light
      Object.assign(light,ground.environment,asset.native.environment)
      if(!asset.native.lights.some(l=>l.kind===1)){
        const sun=ground.lights[0]
        light.direction=sun.direction
        light.color=sun.color
        light.intensity=sun.intensity
        Object.assign(light.shadow,{near:sun.near,mask:sun.mask,strength:sun.shadows?sun.strength:0,
          soft:sun.shadows===2,bias:sun.bias,normalBias:sun.normalBias})
      }
    }
    terrainData=field
    terrain=place(pack(field.data,buf),field,asset.native.mask,new Set())
    fieldFX=await effects(sourceFX?.inline)
    fieldFX?.slots.forEach((slot,i)=>{
      slot.track=(fx?.slots.length??0)+i
      terrain!.stage.group.add(slot.object)
    })
  }
  const {frames,fps}=asset.data
  const values=source.floats(asset.lens),cuts=new Set(asset.cuts)
  const shot={id:String(key),stride:10,fps,duration:(frames-1)/fps,near:values[8],far:values[9]}
  const lens=new ExCamera(),prior=new ExCamera(),group=new Group()
  const rig=key===5026257?4976172:key===5027579?4977787:key===763176?4970060:undefined
  const root=rig?new Float32Array(await binary('/render-data/story/capture/input/'+key+'/'+rig+'.bin')):undefined
  let sampleMount:((t:number)=>void)|undefined
  if(cameraOffset)group.position.fromArray(cameraOffset)
  if(cameraOffset||root){
    const mount=new Matrix4(),inverse=new Matrix4()
    if(cameraOffset)mount.makeTranslation(-cameraOffset[0],cameraOffset[1],cameraOffset[2])
    if(root){
      // Apply the parent before subframe interpolation. Only camera-bound particles share this transform.
      const p=new Vector3(),q=new Quaternion(),rotation=new Quaternion()
      for(let i=0;i<frames;i++){
        mount.fromArray(root,16*i).transpose().premultiply(reflectX).multiply(reflectX)
        p.fromArray(values,10*i).applyMatrix4(mount).toArray(values,10*i)
        q.fromArray(values,10*i+3).premultiply(rotation.setFromRotationMatrix(mount)).toArray(values,10*i+3)
      }
    }
    const nodes=key===5026257?['4976071','4976072-parent']:key===5027579?['4977636']:key===5021682?['4972395']:[]
    const forward=new Float32Array(mount.elements),reverse=new Float32Array(inverse.copy(mount).invert().elements)
    fx?.tracks.forEach((track,i)=>{
      if(!nodes.some(node=>(track as Track).anchor==='input/'+key+'/'+node+'.bin'))return
      const slot=fx.slots[i]
      const mat=slot.native=slot.native!.clone()
      mat.uniforms.hlslcc_mtx4x4unity_ObjectToWorld.value=forward
      mat.uniforms.hlslcc_mtx4x4unity_WorldToObject.value=reverse
    })
    if(root&&nodes.length)sampleMount=t=>{
      mount.fromArray(root,16*Math.floor(t*fps+1e-6)).transpose()
      forward.set(mount.elements)
      reverse.set(inverse.copy(mount).invert().elements)
    }
  }
  const background=new Color().setRGB(...asset.clear,'srgb')
  const layer:StoryLayer={
    fixed:true,cast:useCast,effects:!!fx,lighting:illumination.light,
    hdr:asset.data.post?.some(volume=>volume.kind==='bloom'),
    library:combine(asset.native.library,terrainData?.library,fx?.library,fieldFX?.library),
    slots:[...cast.slots,...terrain?.slots??[],...fx?.slots??[],...fieldFX?.slots??[]],
    prepare:fx?.prepare,sample:t=>{sampleMount?.(t);fx?.sample(t);fieldFX?.sample(t)},
    frame(previous){
      const volume=cast.stage.cameraPost(true)
      return {background,hairPass:true,stencilPass:true,setLights:u=>updateSun(u,illumination.light),
        post:volume?{volume,previous}:undefined}
    },
    dispose(){
      cast.stage.dispose()
      fieldFX?.dispose()
      terrain?.stage.dispose()
      fx?.dispose()
    },
  }
  function optics(t:number,width:number,height:number){
    cast.advance(t)
    terrain?.advance(t)
    if(asset.native.lights.length)illumination.sample(cast.stage.currentFrame)
    const crop={x:0,y:0,width,height}
    const camera=lens.sample(shot,t,group,crop,width,height,{values,cuts})!
    const previous=cast.stage.cameraPost(true)?.motion&&!cuts.has(cast.stage.currentFrame)?
      prior.sample(shot,Math.max(0,t-1/fps),group,crop,width,height,{values,cuts}):undefined
    return {camera,previous}
  }
  return {layer,optics,terrain:terrain?.stage.group}
}

function bindTransform(slots:RendererSlot[]){
  const forward=new Float32Array(16),reverse=new Float32Array(16),inverse=new Matrix4()
  for(const slot of slots){
    const source=slot.native!
    const mat=slot.native=source.clone()
    mat.defaultAttributeValues=source.defaultAttributeValues
    mat.uniforms.hlslcc_mtx4x4unity_ObjectToWorld.value=forward
    mat.uniforms.hlslcc_mtx4x4unity_WorldToObject.value=reverse
  }
  return (matrix:Matrix4)=>{
    forward.set(matrix.elements)
    reverse.set(inverse.copy(matrix).invert().elements)
  }
}

export async function recastLayer(key:string,sourceFX:Take['effects'],replacements:Map<string,{body?:Object3D;head?:Object3D}>):Promise<StoryLayer>{
  type SetData=StoryBackdrop & {prefabs:{anchor:string;camera:boolean}[]}
  const [backdrop,library,fx]=await Promise.all([readAsset<SetData>('/render-data/story/sets/'+key+'.json'),shared,effects(sourceFX)])
  const inline=await effects(sourceFX?.inline)
  const slots=fx?.slots??[]
  if(inline)inline.slots.forEach((slot,i)=>{slot.track=slots.length+i})
  const mounts=new Map<string,Link>()
  const cameraAnchors=new Set(backdrop.prefabs.filter(p=>p.camera).map(p=>'input/'+sourceFX?.id+'/'+p.anchor))
  const cameraSlots=slots.filter((_,i)=>{
    const item=fx!.tracks[i] as Track
    // r98 bg_particle_piece [6] simulates in world space even though its emitter follows the camera.
    return item.particle!==1329340&&!!item.anchor&&cameraAnchors.has(item.anchor)
  })
  const moveCamera=cameraSlots.length?bindTransform(cameraSlots):undefined
  const origin=new Vector3(),rotation=new Quaternion(),delta=new Matrix4()
  for(const item of (fx?.tracks??[])as Track[]){
    if(!item.socket||!item.anchor)continue
    const [role,bone]=item.socket
    const model=replacements.get(role)
    const actor=model?.head&&/^Bip001 (Head|Xtra_eye[LR]|eye_[LR])$/.test(bone)?model.head:model?.body
    if(actor)mounts.set(item.anchor,{anchor:item.anchor,bone,actor})
  }
  const updates:((tick:number)=>void)[]=[]
  for(const {anchor,bone,actor}of mounts.values()){
    let target:Object3D|undefined
    actor.traverse(node=>{if(!target&&(node.userData.name??node.name).replaceAll('_',' ')===bone.replaceAll('_',' '))target=node})
    if(!target)continue
    const raw=new Float32Array(await binary('/render-data/story/capture/'+anchor))
    const m=new Matrix4(),inv=new Matrix4()
    const move=bindTransform(slots.filter((_,i)=>(fx!.tracks[i] as Track).anchor===anchor))
    updates.push(tick=>{
      const index=Math.min(tick,raw.length/16-1)
      inv.fromArray(raw,index*16).transpose().invert()
      m.copy(reflectX).multiply(target!.matrixWorld).multiply(reflectX).multiply(inv)
      move(m)
    })
  }
  return {library:combine(library,fx?.library,inline?.library),slots:inline?slots.concat(inline.slots):slots,backdrop,effects:!!fx,
    prepare:inline?.prepare?async t=>{await fx?.prepare?.(t);await inline.prepare!(t)}:fx?.prepare,
    sample(t,lens,camera){
      const tick=Math.floor(t*60+1e-6)
      if(moveCamera&&lens&&camera){
        // BakeMesh already includes the sampled lens. Apply only the subframe camera motion.
        const at=tick*(lens.shot.stride??8)
        rotation.fromArray(lens.values,at+3).invert().premultiply(camera.quaternion)
        origin.fromArray(lens.values,at).applyQuaternion(rotation).negate().add(camera.position)
        delta.makeRotationFromQuaternion(rotation).setPosition(origin)
        moveCamera(delta.premultiply(reflectX).multiply(reflectX))
      }
      for(const update of updates)update(tick)
      fx?.sample(t)
      inline?.sample(t)
    },
    frame:()=>({hairPass:true,stencilPass:true}),dispose(){fx?.dispose();inline?.dispose()}}
}
