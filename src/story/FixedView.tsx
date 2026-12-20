import { fetchRuntime } from '../services/webRuntime'
import { useLayoutEffect, useRef, useState } from 'react'
import { BufferAttribute, Color, Matrix4, Mesh, Scene, SkinnedMesh, WebGLRenderer } from 'three'
import { ExCamera } from '../engine/ExCamera'
import { RecastBackground } from '../engine/RecastBackground'
import { loadRecastCatalog, readRecastBackground, readRecastCamera } from '../services/recastCatalog'
import type { BackgroundData } from '../services/recastBackground'
import { R98Renderer } from '../engine/rendering/frame'
import { linear, type Library } from '../engine/rendering/library'
import { updateSun, type SceneLighting } from '../engine/rendering/lighting'
import type { RendererSlot } from '../engine/rendering/material'
import { nativeEffects, resources, unlit } from './NativeEffects'
import { data, mediaURL } from './model'
import type { Loading } from './model'

type Range=[number,number]
type Native={
  library:Library; mask:number; attributes:Record<number,Record<string,[Range,number]>>
  environment:Partial<SceneLighting>
  shadow:Pick<SceneLighting['shadow'],'distance'|'size'|'quality'|'bias'|'normalBias'>
  lights:{kind:number; samples:Range; mask:number; shadows:number; near:number}[]
  items:{renderer:number; materials:number[]; layer:number; sort:number; cast:boolean; receive:boolean; root?:number; bind?:number[]
    lightmap?:number;st?:number[];renderingLayer?:number;properties?:{slot:number;key:string;selector:number;samples:Range}[]}[]
}
type Field=Pick<Native,'items'|'attributes'|'library'> & {data:BackgroundData['data']}
type FixedData={base?:string;data:BackgroundData['data'];actors:string[];lens?:Range;cuts?:number[];clear?:[number,number,number];native?:Native
  field?:{id:number;renderers:number;particles:number}}

function stageMaterials(native:Pick<Native,'items'|'attributes'>,source:BackgroundData,cast:RecastBackground,mask:number) {
  const slots:RendererSlot[]=[]
  native.items.forEach(({materials,root,bind,properties,...entry},i)=>{
    const object=cast.group.children[i] as Mesh
    if(!(mask & 1<<entry.layer))return
    const geometry=source.data.items[i].mesh
    for(const [key,[range,width]] of Object.entries(native.attributes[geometry]))
      if(!object.geometry.hasAttribute(key))object.geometry.setAttribute(key,new BufferAttribute(source.floats(range),width))
    const bone=root!==undefined && object instanceof SkinnedMesh?object.skeleton.bones[root]:undefined
    const rootBind=bind && new Matrix4().fromArray(bind)
    materials.forEach((material,index)=>{
      const slot=Math.min(index,source.data.geometry[geometry].groups.length-1)
      if(!source.data.geometry[geometry].groups[slot])return
      const curves=properties?.filter(p=>p.slot===index).map(p=>({...p,values:source.floats(p.samples)}))
      const update:RendererSlot['update']=curves?.length ? u=>{
        for(const {key,selector,values} of curves) {
          const value=values[cast.currentFrame]
          if(selector===8)u[key].value=value
          else u[key].value.setComponent(selector%4,selector>=4 && selector<7?linear(value):value)
        }
      }:undefined
      slots.push({...entry,object,material,slot,root:bone,rootBind,grab:true,update})
    })
  })
  return slots
}

function stageLighting(native:Native,source:BackgroundData) {
  const light=Object.assign(unlit(),native.environment)
  Object.assign(light.shadow,native.shadow)
  const lights=native.lights.map(l=>({...l,values:source.floats(l.samples)}))
  light.shadow.mask=lights.reduce((mask,l)=>l.kind===1 && l.shadows?mask|l.mask:mask,0)
  const sample=(frame:number)=>{
    light.intensity=light.shadow.strength=0
    if(lights.some(l=>l.kind===2))light.lights=[]
    let sun=false
    for(const l of lights) {
      const offset=l.values.length===10?0:frame*10
      const [x,y,z,r,g,b,intensity,range,strength,active]=l.values.subarray(offset,offset+10)
      if(!active)continue
      if(l.kind===1 && !sun) {
        light.direction=[x,y,z]
        light.color=[r,g,b]
        light.intensity=intensity
        Object.assign(light.shadow,{near:l.near,strength:l.shadows?strength:0,soft:l.shadows===2})
        sun=true
      } else if(l.kind===2)light.lights!.push({position:[x,y,z],range,mask:l.mask,linearColor:[r,g,b].map(c=>linear(c)*intensity)})
    }
  }
  sample(0)
  return {light,sample}
}

async function geometry(name:string,signal:AbortSignal) {
  const r=await fetchRuntime('/story-data/'+name+'.bin',{signal})
  if(!r.ok)throw Error(name+' · HTTP '+r.status)
  const buffer=await r.arrayBuffer()
  return {
    floats:([off,len]:Range)=>new Float32Array(buffer,off*4,len),
    indices:([off,len]:Range)=>new Uint32Array(buffer,off*4,len),
  }
}

async function load(id:number,signal:AbortSignal) {
  const fixed=await data<FixedData>('fixed/'+id,signal)
  const scene=fixed.base && (await loadRecastCatalog()).scenes.find(s=>s.id===fixed.base)
  if(fixed.base && !scene) throw Error('公共场景不可用 · '+fixed.base)
  const images=new Map<string,HTMLImageElement>()
  const files=new Set(fixed.data.materials.flatMap(s=>[s.map,s.light].flatMap(m=>m?[m[0]]:[])))
  const fieldPath=fixed.field && 'field/'+fixed.field.id
  const [stage,shared,buffer,effects,field]=await Promise.all([
    scene?readRecastBackground(scene,signal):undefined,scene?readRecastCamera(scene,signal,true):undefined,
    geometry('fixed/'+id,signal),
    fixed.lens?nativeEffects(id,signal):undefined,
    fieldPath && fixed.field?.renderers ? Promise.all([data<Field>(fieldPath,signal),geometry(fieldPath,signal)]):undefined,
    Promise.all([...files].map(async path=>{
      const img=new Image()
      img.src=mediaURL(path)
      await img.decode()
      images.set(path,img)
    })),
  ])
  signal.throwIfAborted()
  if(scene && (!stage || !shared || stage.data.frames!==fixed.data.frames || !stage.data.sunDirection))
    throw Error('原始镜头、场景或光照不匹配 · '+id)
  const cast:BackgroundData={data:{...fixed.data,sunDirection:stage?.data.sunDirection||fixed.data.sunDirection},images,files,...buffer}
  const terrain:BackgroundData|undefined=field?{data:field[0].data,...field[1],images,files}:stage
  let camera=shared
  if(fixed.lens) {
    const values=cast.floats(fixed.lens),{fps,frames}=fixed.data
    camera={values,cuts:new Set(fixed.cuts),original:true,shot:{id:String(id),fps,duration:(frames-1)/fps,
      stride:10,near:values[8],far:values[9]}}
  }
  if(!camera)throw Error('缺少原始摄像机 · '+id)
  return {stage:terrain,field:field?.[0],camera,cast,actors:fixed.actors,clear:fixed.clear,effects,native:fixed.native,
    particles:fixed.field?.particles||0}
}

export default function FixedView({id,time,busy,error}:{id:number;time:number;busy:Loading;error:(s:string)=>void}) {
  const canvas=useRef<HTMLCanvasElement>(null)
  const frame=useRef<((t:number)=>void) | undefined>(undefined)
  const current=useRef(time)
  const [actors,setActors]=useState<string[]>([])
  const [failure,setFailure]=useState('')
  useLayoutEffect(()=>{
    const control=new AbortController(),el=canvas.current!
    const key='fixed-'+id
    busy(key,true)
    const env=new RecastBackground(),cast=new RecastBackground(),lens=new ExCamera(),prior=new ExCamera()
    const scene=new Scene()
    scene.add(env.group,cast.group)
    let renderer:WebGLRenderer|undefined
    let pipeline:R98Renderer|undefined
    let effects:Awaited<ReturnType<typeof nativeEffects>>|undefined
    load(id,control.signal).then(async assets=>{
      control.signal.throwIfAborted()
      renderer=new WebGLRenderer({canvas:el,antialias:true})
      const background=assets.clear && new Color().setRGB(...assets.clear,'srgb')
      effects=assets.effects
      let stage:ReturnType<typeof stageLighting>|undefined
      if(effects && assets.native) {
        if(effects.sceneSystems!==assets.particles)error('场地粒子采样缺失 · #'+id)
        el.dataset.fieldParticles=String(effects.sceneSystems)
        cast.sync(assets.cast,0,true)
        stage=stageLighting(assets.native,assets.cast)
        const slots=stageMaterials(assets.native,assets.cast,cast,assets.native.mask)
        const scenery=assets.field
        if(scenery && assets.stage) {
          env.sync(assets.stage,0,true)
          const field=stageMaterials(scenery,assets.stage,env,assets.native.mask)
          slots.push(...field)
          el.dataset.scenery=String(field.length)
        }
        const library=assets.native.library
        for(const key of ['shaders','materials','textures'] as const)Object.assign(library[key],effects.library[key],scenery?.library[key])
        pipeline=new R98Renderer(renderer,resources(library,renderer),stage.light,{solid:true})
        if(stage.light.sky)await pipeline.skybox(stage.light.sky)
        await pipeline.bind([...slots,...effects.slots])
        el.dataset.materials=String(slots.length)
        control.signal.throwIfAborted()
      }
      frame.current=t=>{
        const width=Math.round(el.clientWidth*devicePixelRatio),height=Math.round(el.clientHeight*devicePixelRatio)
        if(el.width!==width || el.height!==height)renderer!.setSize(width,height,false)
        env.sync(assets.stage,t,true)
        cast.sync(assets.cast,t,true)
        const crop={x:0,y:0,width,height}, {shot,cuts}=assets.camera
        const camera=lens.sample(shot,t,scene,crop,width,height,assets.camera)
        if(!camera)return
        if(pipeline && effects && stage) {
          scene.updateMatrixWorld(true)
          stage.sample(cast.currentFrame)
          el.dataset.particles=String(effects.sample(t))
          const volume=cast.cameraPost(true)
          const previous=volume?.motion && !cuts.has(Math.floor(t*shot.fps+1e-6))
            ? prior.sample(shot,Math.max(0,t-1/shot.fps),scene,crop,width,height,assets.camera):undefined
          el.dataset.post=volume?Object.keys(volume).join(','):''
          pipeline.render({camera,seconds:t,width,height,background,hairPass:true,stencilPass:true,
            post:volume?{volume,previous}:undefined,
            setLights:u=>updateSun(u,stage!.light)})
          el.dataset.draws=String(pipeline.drawn.size)
        } else renderer!.render(scene,camera)
        el.dataset.frame=String(cast.currentFrame)
        el.dataset.active=String(cast.group.children.filter(v=>v.visible).length)
        el.dataset.fov=String(camera.fov)
      }
      setActors(assets.actors)
    }).catch(e=>{
      if (!control.signal.aborted) {setFailure(String(e));error(String(e))}
    }).finally(()=>{if(!control.signal.aborted)busy(key,false)})
    return ()=>{
      control.abort()
      frame.current=undefined
      pipeline?.dispose()
      effects?.dispose()
      env.dispose()
      cast.dispose()
      renderer?.dispose()
      renderer?.forceContextLoss()
      busy(key,false)
    }
  },[id,busy,error])
  useLayoutEffect(()=>{current.current=time;frame.current?.(time)},[time,actors])
  useLayoutEffect(()=>{
    if(!actors.length)return
    const observer=new ResizeObserver(()=>frame.current?.(current.current))
    observer.observe(canvas.current!)
    return ()=>observer.disconnect()
  },[actors])
  return <div className="scene-background" data-take={id} data-ready={!!actors.length} data-actors={actors.length}>
    <canvas ref={canvas} style={{width:'100%',height:'100%'}} aria-label={actors.join('、')}/>
    {!actors.length && <div className="media-warning">{failure||'正在载入原始镜头和固定阵容…'}</div>}
  </div>
}
