import { fetchRuntime } from '../../src/services/webRuntime'
import {turretCast} from '../../src/engine/MotionBranch'
import {Bone, Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, Matrix4, Mesh, PerspectiveCamera, SkinnedMesh, SRGBColorSpace,
  Points,RawShaderMaterial, ShadowMaterial, Skeleton, Vector3,type Group, type ShaderMaterial, type AnimationClip} from 'three'
import type {SceneManager} from '../../src/engine/SceneManager'
import {ModelLoader,type StudioModel} from '../../src/engine/ModelLoader'
import {characterLights, type ExLighting, type PostFrame} from '../../src/engine/ExLighting'
import exPipeline from '../../src/data/jpExRenderPipeline.json' with { type: 'json' }
import type {ExEffects} from '../../src/engine/ExEffects'
import type {RecastBackground} from '../../src/engine/RecastBackground'
import type {ExCamera} from '../../src/engine/ExCamera'
import {ExPostProcessing} from '../../src/engine/ExPostProcessing'
import {storyTime,type RecastCamera} from '../../src/engine/RecastTrack'
import {cropRect} from '../../src/engine/exportSpec'
import {nativeOrdinal} from '../../src/engine/NativeMotionEvents'
import {nativeParticleGroup} from '../../src/engine/NativeParticleFx'
import {nativeRigidGroup} from '../../src/engine/NativeRigidFx'
import {nativeRenderProperties, type RenderProperties} from '../../src/engine/NativeRenderProperties'
import {useStudioStore as store} from '../../src/store/useStudioStore'
import {R98Renderer,type Frame} from '../../src/engine/rendering/frame'
import {linear,readAsset,RenderResources,type Library,type Uniforms} from '../../src/engine/rendering/library'
import {updateSun,type SceneLighting} from '../../src/engine/rendering/lighting'
import type {RendererSlot} from '../../src/engine/rendering/material'
import {recordedParticles} from '../../src/engine/rendering/sampledParticles'
import {directorMotion} from '../../src/engine/rendering/directorMotion'

interface Source {
  id:number
  name:string
  materials:number[]
  mask:number
  cast:number
  receive:number
  layer:number
}
interface Streams {
  file:string
  layout:Record<string,[number,number,number]>
  groups?:number[]
}
interface StageItem extends Source {
  geometry:number
  root?:number
  bind?:number[]
  st?:number[]
  lightmap?:number
  active?:boolean
  matrix?:number[]
}
interface StageData {
  camera?:{matrix:number[];near:number;far:number;fov:number;mask:number;clear:number}
  items:StageItem[]
  geometry:Record<number,Streams>
  particles:{material:number;encodedTint:boolean;systems:{renderer:number;fudge:number;order:number}[]}[]
}
interface Kaiser {
  geometry:Record<number,Streams>
  items:(StageItem & {poses:string;bones:number})[]
  frames:number
  fps:number
  shared:number[]
  window:[number,number]
}
interface ActorRenderer extends Source {
  primitiveNames:string[]
  primitiveSlots?:number[][]
  groups?:number[]
  bone?:string
  particleOrder?:number
  extra?:Streams
  corners?:Streams[]
}
interface ActorData {
  models:Record<string,{id:number;package:string;renderers: Record<number,ActorRenderer>; path:string}[]>
}
interface StoryLamp {
  sun:boolean
  active:[number,number][]
  values:Float32Array
  cone?:Float32Array
  shadow?:Float32Array
}
export interface StoryBackdrop {
  geometry:Record<number,Streams>
  items:Record<number,StageItem & {sort?:number}>
  lights:{id:number;mask:number}[]
  actors:Record<string,number>
}
export interface StoryLayer {
  library:Library
  slots:RendererSlot[]
  backdrop?:StoryBackdrop
  lighting?:SceneLighting
  fixed?:boolean
  hdr?:boolean
  cast?:boolean
  effects?:boolean
  sample:(time:number,lens?:RecastCamera,camera?:PerspectiveCamera)=>void
  prepare?:(time:number)=>Promise<void>
  dispose:()=>void
  frame?:(previous?:PerspectiveCamera)=>Partial<Frame>
}
interface StudioView {
  studioFloor:Group
  slots:Map<number,{actor?:StudioModel;head?:{swap?:{donor:StudioModel}};driver?:StudioModel;
    engine?:{driverModel:StudioModel;sampled?:{clip:AnimationClip}}}>
  storySet?:Pick<RecastBackground,'group'|'grab'|'cameraPost'|'postMask'|'bindRole'|'sync'|'currentFrame'|'dispose'> & {
    instances:{object:Mesh}[];effects?:{layers:{points:Mesh}[];lights:StoryLamp[];group:Group}}
  captureTimeline:(time:number,continuous:boolean)=>void
  samplePose:(time:number,dt:number,wrapped:boolean,fixed:boolean)=>void
  cutin:ExCamera
  exEffects?:ExEffects
  haloEffects?:ExEffects
  exLighting:ExLighting
  exPost:ExPostProcessing
  previousCutin:ExCamera
  props:{items:Map<string,{model?:StudioModel;content:Group}>;donor:(id:number)=>StudioModel|undefined;haloDonor:(id:number)=>StudioModel|undefined}
}

const data=readAsset<Library>('/render-data/library.json')
const actors=readAsset<ActorData>('/render-data/actors.json')
export const assets=actors.then(a=>Object.entries(a.models).flatMap(([name,files])=>files.map(file=>({name,file})))
  .sort((a,b)=>a.name.localeCompare(b.name)))
export const sun=readAsset<SceneLighting>('/render-data/trainroof.json')
const batches=readAsset<Record<string,string>>('/render-data/stages.json')
const measuredLens=new WeakMap<SceneManager,RecastCamera>()
const highlander:Record<string,number>={'scene/twinsturret-highlander-mg-op':5027062,'scene/twinsturret-highlander-mg-phasechange':5027158}
interface NativeTrack {index:number;name:string;material:number;renderer:number|null;keywords:string[];cast:number|null;layer:number|null}
const effects=readAsset<Record<string,NativeTrack[]>>('/render-data/effects.json')
const referenced=readAsset<{scenes:Record<string,StoryBackdrop>,
  furniture:ActorData['models']}>('/render-data/extras.json')

function setStoryLights(track:StoryLamp[],masks:{mask:number}[],frame:number,light:SceneLighting) {
  light.lights=[]
  light.intensity=0
  light.shadow.strength=0
  for(const [index,lamp] of track.entries()){
    if(!lamp.active.some(([a,b])=>frame>=a&&frame<b)) continue
    const v=lamp.values,i=v.length===8?0:frame*8
    const position=[-v[i],v[i+1],v[i+2]],rgb=[v[i+3],v[i+4],v[i+5]],power=v[i+6]
    if(power<=0)continue
    if(lamp.sun) {
      if(power<light.intensity)continue
      light.direction=position
      light.color=rgb
      light.intensity=power
      light.shadow.mask=masks[index].mask
      if(lamp.shadow){
        const j=lamp.shadow.length===3?0:frame*3
        light.shadow.strength=lamp.shadow[j]
        light.shadow.bias=lamp.shadow[j+1]
        light.shadow.normalBias=lamp.shadow[j+2]
      }
    } else {
      const c=lamp.cone,j=c?.length===5?0:frame*5
      light.lights.push({position,mask:masks[index].mask,range:v[i+7],linearColor:rgb.map(a=>linear(a)*power),
        direction:c?[c[j],-c[j+1],-c[j+2]]:undefined,outer:c?.[j+3],inner:c?.[j+4]})
    }
  }
}

// Only the lab's own capture instance redirects the final camera. EX may temporarily hide
// the source actor while rendering its replacement, so draw before the player restores it.
export function directCamera(stage:SceneManager,receive:(camera:PerspectiveCamera,previous?:PerspectiveCamera)=>void) {
  const post=(stage as unknown as StudioView).exPost
  const original=post.render
  post.render=(_r,scene,camera,_frame,_crop,_viewport,_native,_opaque,_time,previous)=>{
    scene.updateMatrixWorld(true)
    receive(camera,previous)
  }
  return ()=>{post.render=original}
}

export function releasePreview(stage:SceneManager,standalone=false){
  const v=stage as unknown as StudioView
  if((v.exPost as unknown as {target?:unknown}).target){
    v.exPost.dispose()
    v.exPost=new ExPostProcessing()
  }
  for(const key of ['exEffects','haloEffects'] as const){
    const fx=v[key]
    if(fx && (standalone||!fx.group.visible)){
      fx.group.removeFromParent()
      fx.dispose()
      v[key]=undefined
    }
  }
  if(standalone && v.storySet){
    v.storySet.group.removeFromParent()
    v.storySet.dispose()
    v.storySet=undefined
  }
}

export function pose(stage:SceneManager,time:number,advance=true) {
  const v=stage as unknown as StudioView
  const {slots,viewport,exportSettings}=store.getState()
  const track=slots.find(s=>s.recast?.camera||s.recast?.background)?.recast
  if(slots.some(s=>s.exEffects)||track?.storyClip?.follow) return
  if(advance){
    v.captureTimeline(time,false)
    v.samplePose(time,0,false,true)
  }
  const t=storyTime(track?.storyClip,time)
  const lens=track?.camera&&(measuredLens.get(stage)??track.camera)
  const crop=cropRect(viewport,exportSettings.aspect)
  const camera=lens?v.cutin.sample(lens.shot,t,stage.scene,crop,
    viewport.width,viewport.height,lens):stage.camera
  if(track?.background && v.storySet){
    v.storySet.sync(track.background,t,true)
    for(const seat of slots) if(seat.recast) v.storySet.bindRole(seat.recast.role,v.slots.get(seat.id)?.actor?.root)
  }
  stage.scene.updateMatrixWorld(true)
  const previous=lens && v.storySet?.cameraPost(true)?.motion && !lens.cuts.has(Math.floor(t*lens.shot.fps+1e-6))
    ?v.previousCutin.sample(lens.shot,Math.max(0,t-1/lens.shot.fps),stage.scene,crop,viewport.width,viewport.height,lens)
    :undefined
  return {camera:camera??stage.camera,previous}
}

// ExLighting samples in Three.js coordinates. Undo the X reflection on vectors and odd SH terms.
function useExLights(u:Uniforms){
  for(const [key,uniform] of Object.entries(characterLights)) {
    if(!u[key] || key==='unity_OrthoParams') continue
    const src=uniform.value
    const dst=u[key].value
    if(src instanceof Float32Array) {
      dst.set(src.subarray(0,dst.length))
      if(key==='_AdditionalLightsPosition'||key==='_AdditionalLightsSpotDir')
        for(let i=0;i<dst.length;i+=4) dst[i]*=-1
    } else if(Array.isArray(dst)) {
      src.toArray(dst)
      if(key.startsWith('unity_SHA')||key.startsWith('unity_SHB')) dst[0]*=-1
      if(key.startsWith('unity_SHB')) dst[3]*=-1
    } else {
      dst.copy(src)
      if(key==='_MainLightPosition'||key==='_MxCharLightDir') dst.x*=-1
    }
  }
  u._LightDirection.value.copy(u._MainLightPosition.value)
}

async function supplement(stream:Streams,base?:BufferGeometry) {
  const response=await fetchRuntime('/render-data/'+stream.file)
  if (!response.ok) throw Error('Missing '+stream.file)
  const buf=await response.arrayBuffer()
  const geometry=base?.clone()??new BufferGeometry()
  for (const [name,[offset,count,size]] of Object.entries(stream.layout)) {
    if (name==='index') geometry.setIndex(new BufferAttribute(new Uint32Array(buf,offset,count),1))
    else geometry.setAttribute(name,new BufferAttribute(new Float32Array(buf,offset,count),size))
  }
  let offset=0
  for (const [i,n] of (stream.groups??[]).entries()) {
    geometry.addGroup(offset,n,i)
    offset+=n
  }
  return geometry
}

function parameters(r:Source) {
  return {renderer:r.id,renderingLayer:r.mask,cast:!!r.cast,receive:!!r.receive,layer:r.layer??24}
}

export async function dayStage(stage:SceneManager) {
  const [library,lighting,source]=await Promise.all([data,sun,readAsset<StageData>('/render-data/stages/day.json')])
  const pipeline=new R98Renderer(stage.renderer,new RenderResources(library,stage.renderer),lighting,{diagnostics:true,solid:true})
  const view=source.camera!
  const camera=new PerspectiveCamera(view.fov,16/9,view.near,view.far)
  new Matrix4().fromArray(view.matrix).decompose(camera.position,camera.quaternion,camera.scale)
  const initial=camera.position.clone()
  const geometries=new Map<number,BufferGeometry>()
  const slots:RendererSlot[]=[]
  const dispose=()=>{pipeline.dispose(); for(const g of geometries.values()) g.dispose()}
  try {
    await Promise.all(Object.entries(source.geometry).map(async ([id,stream])=>{
      geometries.set(Number(id),await supplement(stream))
    }))
    for (const r of source.items) {
      const mesh=new Mesh(geometries.get(r.geometry)!)
      mesh.name=r.name
      mesh.matrixAutoUpdate=false
      mesh.matrixWorld.fromArray(r.matrix!)
      mesh.visible=!!(r.active && view.mask & (1<<r.layer))
      r.materials.forEach((material,slot)=>slots.push({...parameters(r),object:mesh,slot,material,lightmap:r.lightmap,st:r.st}))
    }
    await pipeline.bind(slots)
    if(view.clear===1 && lighting.sky) await pipeline.skybox(lighting.sky)
    const areas=source.items.filter(r=>r.active && (view.mask & (1<<r.layer)))
      .sort((a,b)=>Number(!!b.lightmap)-Number(!!a.lightmap))
    function focus(renderer:number){
      camera.position.copy(initial)
      const object=slots.find(s=>s.renderer===renderer)?.object
      if(!object) return
      object.geometry.computeBoundingSphere()
      const bounds=object.geometry.boundingSphere!.clone().applyMatrix4(object.matrixWorld)
      const distance=bounds.radius/Math.sin(camera.fov*Math.PI/360)
      camera.position.copy(bounds.center).addScaledVector(camera.getWorldDirection(new Vector3()),-distance)
    }
    return {pipeline,slots,dispose,camera,areas,focus,frame:():Partial<Frame>=>({})}
  } catch (e) {
    dispose()
    throw e
  }
}

// This read-only bridge is confined to the lab. The renderer itself only needs the sampled objects.
export async function bindStudio(stage:SceneManager,kaiser=false,asset?:{model:StudioModel;name:string;id:number},calibrated=true,layer?:StoryLayer,live=false) {
  const view=stage as unknown as StudioView
  const [base,models,template,other]=await Promise.all([data,actors,sun,referenced])
  const library=layer?{...base,materials:{...base.materials,...layer.library.materials},
    textures:{...base.textures,...layer.library.textures},shaders:{...base.shaders,...layer.library.shaders}}:base
  const lighting=layer?.lighting??structuredClone(template)
  const resources=new RenderResources(library,stage.renderer,layer?'/story-data/r98/':undefined)
  const slots:RendererSlot[]=layer?[...layer.slots]:[]
  const extras:BufferGeometry[]=[]
  const squad=kaiser?await readAsset<Kaiser>('/render-data/stages/kaiser.json'):undefined
  const skins:{object:SkinnedMesh;data:Float32Array}[]=[]
  let sampled:Awaited<ReturnType<typeof recordedParticles>>|undefined
  let curves:Awaited<ReturnType<typeof directorMotion>>|undefined
  function sample(seconds:number){
    const t=storyTime(track?.storyClip,seconds)
    layer?.sample(t,track?.camera,view.cutin.camera)
    curves?.sample(t)
    sampled?.sample(t)
    if(!squad) return
    const frame=Math.min(squad.frames-1,Math.floor(seconds*squad.fps+1e-6))
    for(const {object,data} of skins){
      object.visible=seconds>=squad.window[0]&&seconds<squad.window[1]
      if(!object.visible) continue
      const bones=object.skeleton.bones
      bones.forEach((b,i)=>b.matrixWorld.fromArray(data,16*(frame*bones.length+i)))
    }
  }
  function dispose(){
    measuredLens.delete(stage)
    sampled?.dispose()
    pipeline.dispose()
    layer?.dispose()
    for(const g of extras) g.dispose()
    for(const {object} of skins) object.skeleton.dispose()
  }
  const {slots:cast,props}=asset||layer?.fixed&&!layer.cast?{slots:[],props:[]}:store.getState()
  const track=cast.find(v=>v.recast?.background)?.recast
  const capture=track?.storySource?.scene??track?.scene
  const file=capture && (await batches)[capture]
  const replacements=file ? turretCast.filter(r=>cast.some(s=>s.recast?.role===r.key)) : []
  const backdrop=layer?.backdrop??(capture?other.scenes[capture]:undefined)
  const shot=cast.find(s=>s.exEffects)?.exEffects
  const exFace=live && cast.some(s=>s.jpEx && s.exCamera)
  if(backdrop&&backdrop.lights.length){
    lighting.shadow.distance=75
    lighting.shadow.quality=2
    lighting.shadow.mask=backdrop.lights[0].mask
    lighting.lights=[]
  }
  const pipeline=new R98Renderer(stage.renderer,resources,lighting,{diagnostics:!layer&&!live,outlines:live,solid:!!layer||!!capture||!!shot,hdr:!!shot||layer?.hdr})
  const bg=new Color()
  const borrowed=new Set<Mesh|Points>()
  function borrow(group:StudioModel['root'],particle=false) {
    group.traverse(object=>{
      if(!(object instanceof Mesh||object instanceof Points)||borrowed.has(object)||!object.layers.mask) return
      if(object.material instanceof ShadowMaterial||Array.isArray(object.material)&&object.material.some(m=>m instanceof ShadowMaterial))return
      if(particle)object.userData.r98Effect=true
      borrowed.add(object)
      if(Array.isArray(object.material)) {
        for(const [index,mat] of object.material.entries()) pipeline.attach(object,mat,index)
      } else pipeline.attach(object,object.material)
    })
  }
  function frame(previous?:PerspectiveCamera):Partial<Frame>{
    if(live&&!shot) for(const seat of cast) {
      const model=view.slots.get(seat.id)
      const particles=model?.actor&&nativeParticleGroup(model.actor)
      if(particles?.visible)borrow(particles,true)
      const rigid=model?.engine&&nativeRigidGroup(model.engine.driverModel)
      if(rigid){
        rigid.visible=!!rigid.parent
        if(rigid.visible)borrow(rigid)
      }
    }
    if(asset) return {}
    if(layer?.fixed)return {sample,...layer.frame?.(previous)}
    if(shot) {
      const {exLighting:lights,exEffects:fx}=view
      const dir=characterLights._MainLightPosition.value
      lighting.direction=[-dir.x,dir.y,dir.z]
      const native=lights as unknown as {tracks:unknown[];pack?:{lights:{
        shadows:number;softShadowQuality?:number;ownShadowBias?:boolean;bias:number;normalBias:number}[]}}
      const main=lights.group.children.find((o):o is DirectionalLight=>o instanceof DirectionalLight && o.castShadow && o.visible)
      lighting.shadow.strength=main?.shadow.intensity??0
      if(main){
        const source=native.pack!.lights[native.tracks.indexOf(main)]
        const lens=main.shadow.camera
        lighting.shadow.distance=lens.right-lens.left
        lighting.shadow.near=lens.near
        lighting.shadow.soft=source.shadows===2
        lighting.shadow.quality=source.softShadowQuality||exPipeline.softShadowQuality
        lighting.shadow.bias=source.ownShadowBias?source.bias:exPipeline.shadowDepthBias
        lighting.shadow.normalBias=source.ownShadowBias?source.normalBias:exPipeline.shadowNormalBias
      }
      const [r,g,b]=lights.background
      return {setLights:useExLights,grab:fx?.group.visible?fx.grabPass:undefined,
        background:r===undefined?undefined:bg.setRGB(r,g,b,SRGBColorSpace),
        post:{volume:lights.post,previous,entrance:shot}}
    }
    const set=view.storySet
    const post:PostFrame|undefined=set?.cameraPost(!!track?.camera)
    const lights=backdrop&&set?.effects?.lights
    if(lights?.length) setStoryLights(lights,backdrop!.lights,set!.currentFrame,lighting)
    return {grab:layer?.effects?undefined:set?.grab,sample,setLights:lights?.length?u=>updateSun(u,lighting):undefined,
      ...layer?.frame?.(previous),
      post:post?{volume:post,mask:set?.postMask(post.mxBlur?.maskTexture),
      previous}:undefined}
  }
  try {
    if (file && view.storySet) {
      const scene=await readAsset<StageData>('/render-data/stages/'+file+'.json')
      const tid=calibrated&&capture&&highlander[capture]
      if(tid)curves=await directorMotion('/render-data/calibration/motion-'+tid+'.json')
      const set=view.storySet
      const geometries=new Map<number,BufferGeometry>()
      await Promise.all(Object.entries(scene.geometry).map(async ([id,stream])=>{
        const n=scene.items.findIndex(v=>v.geometry===Number(id))
        const geometry=await supplement(stream,set.instances[n].object.geometry)
        geometries.set(Number(id),geometry)
        extras.push(geometry)
      }))
      for(const [i,r] of scene.items.entries()) {
        if(replacements.some(twin=>r.name.startsWith(twin.rig+'_')))continue
        const object=set.instances[i].object
        const root=object instanceof SkinnedMesh && r.root!==undefined?object.skeleton.bones[r.root]:undefined
        r.materials.forEach((material,slot)=>slots.push({...parameters(r),renderer:squad?.shared[i]??r.id,object,root,material,slot,
          update:curves?.bind(r.id,object,slot),
          rootBind:r.bind?new Matrix4().fromArray(r.bind):undefined,geometry:geometries.get(r.geometry)}))
      }
      if(squad) {
        const meshes=new Map<number,BufferGeometry>()
        for(const [id,stream] of Object.entries(squad.geometry)){
          const geo=await supplement(stream)
          meshes.set(Number(id),geo)
          extras.push(geo)
        }
        for(const r of squad.items) {
          const resp=await fetchRuntime('/render-data/'+r.poses)
          if(!resp.ok) throw Error('Pose '+r.poses)
          const object=new SkinnedMesh(meshes.get(r.geometry)!)
          const bones=Array.from({length:r.bones},()=>new Bone())
          object.bind(new Skeleton(bones),new Matrix4())
          object.frustumCulled=false
          object.name=r.name
          skins.push({object,data:new Float32Array(await resp.arrayBuffer())})
          r.materials.forEach((material,slot)=>slots.push({...parameters(r),object,material,slot,
            root:r.root!==undefined?bones[r.root]:undefined,rootBind:r.bind?new Matrix4().fromArray(r.bind):undefined}))
        }
      }
      if(tid&&track?.camera){
        const [source,fx]=await Promise.all([
          readAsset<Record<number,{fps:number;values:number[][]}>>('/render-data/calibration/cameras.json'),
          recordedParticles(kaiser?5027195:tid)])
        const {fps,values}=source[tid]
        measuredLens.set(stage,{...track.camera,shot:{...track.camera.shot,fps,stride:10},values:new Float32Array(values.flat())})
        sampled=fx
        for(const slot of fx.slots)slot.object.userData.r98Effect=true
        slots.push(...fx.slots)
      } else for (const [i,fx] of scene.particles.entries()) {
        const object=set.effects!.layers[i].points
        const fudge=fx.systems.every(s=>s.fudge===fx.systems[0].fudge)?fx.systems[0].fudge:0
        const sort=fx.systems.every(s=>s.order===fx.systems[0].order)?fx.systems[0].order:0
        if(fx.material) slots.push({object,particles:true,encodedTint:fx.encodedTint,material:fx.material,renderer:fx.systems[0].renderer,fudge,sort})
        else pipeline.faults.push('Particle batch '+i)
      }
    }
    if(backdrop && view.storySet){
      const set=view.storySet
      const geometry=new Map<number,BufferGeometry>()
      await Promise.all(Object.entries(backdrop.geometry).map(async ([id,stream])=>{
        const entry=Object.entries(backdrop.items).find(([,v])=>v.geometry===Number(id))!
        const geo=await supplement(stream,stream.layout.position?undefined:set.instances[+entry[0]].object.geometry)
        geometry.set(Number(id),geo)
        extras.push(geo)
      }))
      for(const [i,r] of Object.entries(backdrop.items)){
        const object=set.instances[Number(i)].object
        borrowed.add(object)
        const root=object instanceof SkinnedMesh&&r.root!==undefined?object.skeleton.bones[r.root]:undefined
        r.materials.forEach((material,slot)=>slots.push({...parameters(r),object,root,material,slot,sort:r.sort,
          rootBind:r.bind?new Matrix4().fromArray(r.bind):undefined,geometry:geometry.get(r.geometry)}))
      }
    }
    if(layer?.effects)view.storySet?.effects?.group.traverse(o=>{if(o instanceof Mesh||o instanceof Points)borrowed.add(o)})
    if(!asset&&!file&&!layer?.fixed && view.storySet) borrow(view.storySet.group)
    if(live&&!shot&&!capture)borrow(view.studioFloor)
    for(const prop of props) {
      const item=view.props.items.get(prop.id)
      const owner=cast.find(v=>v.recast?.ownedProp===prop.id)?.recast?.scene
      if(item?.model && owner && other.furniture[owner]) await actor(item.model,owner)
      else if(item) borrow(item.content)
    }
    if(shot && view.exEffects){
      const fx=view.exEffects
      const tracks=(await effects)[shot]
      const {nativeMeshes,donorToWorld}=fx as unknown as {nativeMeshes:Mesh<BufferGeometry,RawShaderMaterial>[];donorToWorld:Matrix4}
      for(const track of tracks??[]){
        const o=nativeMeshes[track.index]
        if(o?.name!==track.name) throw Error('EX '+shot+' #'+track.index+' '+track.name)
        const profile=library.materials[track.material]
        const grab=profile.passes.some(p=>p.kind==='grab')
        if(grab && !fx.grabPass) continue
        slots.push({material:track.material,renderer:track.renderer??0,keywords:track.keywords,object:o,grab,native:o.material,
          track:track.index,layer:track.layer??undefined,cast:!!track.cast,shadowsOnly:track.cast===3,nativeWorld:donorToWorld})
        borrowed.add(o)
      }
      borrow(fx.group)
    }
    if(shot && view.haloEffects) borrow(view.haloEffects.group)
    async function actor(model:StudioModel,name:string,animation?:RenderProperties) {
      if(!model.nativeRenderers.size){borrow(model.root);return}
      const files=models.models[name]??other.furniture[name]??[]
      function matches(x:typeof files[number]) {
        return Object.entries(x.renderers).filter(([n,record])=>model.nativeRenderers.get(+n)?.name===record.name).length
      }
      const file=asset?files.find(f=>f.id===asset.id):files.slice().sort((a,b)=>matches(b)-matches(a))[0]
      if(!file || !matches(file)) pipeline.faults.push('GLB '+name)
      for(const [n,record] of model.nativeRenderers){
        const raw=file?.renderers[n]
        const r=raw?.name===record.name?raw:undefined
        let channels:BufferGeometry|undefined
        for(const [i,object] of record.meshes.entries()) {
          const indices=r?.primitiveSlots?.[i]??[i]
          const original=model.materialNames(object)[0]??''
          if(!r || !indices.every(index=>library.materials[r.materials[index]]?.passes.length)) {
            if(!Array.isArray(object.material)) pipeline.attach(object,object.material)
            if(!/mouth/i.test(record.name+' '+original)) pipeline.faults.push(name+' / '+record.name+' #'+i)
            continue
          }
          let geometry=object.geometry
          if(r.extra||r.groups||r.corners) {
            geometry=r.corners?object.geometry.toNonIndexed():object.geometry.clone()
            if(r.extra && !channels) channels=await supplement(r.extra)
            if(r.corners) channels=await supplement(r.corners[i])
            for(const key of Object.keys((r.corners?.[i]??r.extra)?.layout??{})) {
              if(key==='index'){
                geometry.setIndex(channels!.getIndex())
                continue
              }
              const attr=channels!.getAttribute(key)
              if(attr.count===geometry.getAttribute('position').count) geometry.setAttribute(key,attr)
              else pipeline.faults.push(name+' / '+record.name+' '+key)
            }
            if(r.groups){
              geometry.clearGroups()
              let offset=0
              for(const [index,count] of r.groups.entries()){
                geometry.addGroup(offset,count,index)
                offset+=count
              }
            }
            extras.push(geometry)
          }
          const root=r.bone&&object instanceof SkinnedMesh?object.skeleton.bones.find((b:Bone)=>
            (b.userData.name??b.name).replaceAll(' ','_')===r.bone!.replaceAll(' ','_')):undefined
          const lane=animation?.[3].find(l=>l[0]===n && l[1]===record.name)
          const props=()=> (object.material as ShaderMaterial).userData
          const dither=()=>props().kivotosNativeDither?.value??0
          const keywordSwitch=lane?.[5].length?{name:'_DITHER_HORIZONTAL_LINES',enabled:()=>dither()>0}:undefined
          for(const slot of indices){
            const material=r.materials[slot]
            const tintKey=lane?.[6]?.some(a=>a[0]===original)?(library.materials[material].values._Tint?'_Tint':'_Color'):undefined
            const base=tintKey?library.materials[material].values[tintKey]:undefined
            const update=shot||lane?(u:Uniforms)=>{
              if(keywordSwitch && u._DitherThreshold) u._DitherThreshold.value=dither()
              if(tintKey && Array.isArray(base) && u[tintKey]) u[tintKey].value.fromArray(props().kivotosNativeTint??base)
              const ref=(object.material as ShaderMaterial).uniforms
              if(!shot||!ref) return
              for(const key of ['_MouthTileTex_ST','_MouthTileTex','unity_LightData','unity_LightIndices','_DitherThreshold',
                '_CodeAddColor','_CodeMultiplyColor','_CodeAddRimColor','_GlowTint','_GlowStrength']){
                if(ref[key] && u[key]) u[key].value=ref[key].value
              }
            }:undefined
            slots.push({...parameters(r),layer:backdrop?.actors[r.name]??(shot?24:r.layer),object,geometry,material,slot,root,glb:true,exFace,update,keywordSwitch,sort:r.particleOrder,
              castEnabled:lane?.[2].length?()=>object.castShadow:undefined})
          }
        }
        channels?.dispose()
      }
    }
    if(asset) await actor(asset.model,asset.name)
    for(const seat of cast){
      if(squad&&!replacements.some(twin=>twin.key===seat.recast?.role))continue
      const entry=view.slots.get(seat.id)
      if (entry?.actor){
        const clip=entry.engine?.sampled?.clip
        const animation=entry.actor===entry.engine?.driverModel
          ?nativeRenderProperties(seat.motion,clip,nativeOrdinal(seat,entry.actor,clip)):undefined
        await actor(entry.actor,seat.actor,animation)
      }
      if (entry?.head?.swap&&seat.headActor) await actor(entry.head.swap.donor,seat.headActor)
      if(live||layer||file){
        if(!file&&entry?.driver&&entry.driver!==entry.actor)await actor(entry.driver,seat.motion)
        const weapon=view.props.donor(seat.id),halo=view.props.haloDonor(seat.id)
        if(weapon&&seat.weapon.source==='donorC'&&seat.weapon.donor)await actor(weapon,seat.weapon.donor)
        if(halo&&halo!==weapon&&seat.halo.source==='donorC'&&seat.halo.donor)await actor(halo,seat.halo.donor)
      }
    }
    await pipeline.bind(slots)
    if(layer?.fixed&&lighting.sky)await pipeline.skybox(lighting.sky)
    return {pipeline,slots,frame,dispose,lens:measuredLens.get(stage)}
  } catch (err) {
    dispose()
    throw err
  }
}


export async function modelStage(stage:SceneManager,id:number){
  const {name,file}=(await assets).find(x=>x.file.id===id)!
  const path='/'+file.path.split('/').slice(1).map(encodeURIComponent).join('/')
  const response=await fetch(path)
  if(!response.ok) throw Error(path+' HTTP '+response.status)
  const model=await new ModelLoader(stage.renderer.capabilities.getMaxAnisotropy()).load(await response.arrayBuffer())
  try {
    model.root.updateMatrixWorld(true)
    const camera=new PerspectiveCamera(30,16/9,.01,100)
    const bounds=new Box3()
    const box=new Box3()
    model.root.traverseVisible(o=>{
      if(!(o instanceof Mesh)||o.userData.isOutline) return
      const shape=o instanceof SkinnedMesh?o:o.geometry
      if(!shape.boundingBox) shape.computeBoundingBox()
      bounds.union(box.copy(shape.boundingBox!).applyMatrix4(o.matrixWorld))
    })
    const size=bounds.getSize(new Vector3())
    const d=Math.max(size.y,size.x/camera.aspect)*.5/Math.tan(camera.fov*Math.PI/360)+size.z*.5
    const pivot=bounds.getCenter(new Vector3())
    camera.position.copy(pivot).add(new Vector3(0,0,d))
    camera.lookAt(pivot)
    const bound=await bindStudio(stage,false,{id,model,name})
    return {...bound,camera,dispose(){bound.dispose();model.dispose()}}
  } catch(e){
    model.dispose()
    throw e
  }
}
