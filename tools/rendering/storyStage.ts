import {AnimationClip,Vector3,type Object3D,type PerspectiveCamera,type WebGLRenderTarget} from 'three'
import type {NativeChunk} from '../../src/engine/NativeExGeometry'
import {SceneManager} from '../../src/engine/SceneManager'
import {useStudioStore as store} from '../../src/store/useStudioStore'
import {recast} from '../../src/services/recast'
import {stagePerformance,roleSlot,knownActor} from '../../src/services/recastStage'
import {readRecastMotion} from '../../src/services/recastCatalog'
import {turretCast} from '../../src/engine/MotionBranch'
import {partCompatibility} from '../../src/services/recastCompatibility'
import {snapshotModels} from '../../src/services/wikiCatalog'
import matrix from '../../src/data/recastCompatibility.json' with {type:'json'}
import {compareTransparent,type Channel} from '../../src/engine/rendering/frame'
import {readAsset} from '../../src/engine/rendering/library'
import {bindStudio,directCamera,pose,releasePreview} from './studio'
import {recastLayer,fixedLayer} from './storyLayer'

interface Clip {action:string;at:number;span:number;offset:number;speed:number;loop?:boolean;hold?:boolean}
export interface Seat {
  key:string;actor:string;family:number;rig:string;parts:Clip[]
  weapon:boolean;halo:boolean;active?:[number,number][]
  renderers?:{id:number;name:string}[]
}
export interface Cast {actor?:string;head?:string;weapon?:string;halo?:string}
export type CastMap=Record<string,Cast>
export interface EffectSource {id:string;chunks?:NativeChunk[]}
export interface Take {
  cameraOffset?:[number,number,number]
  key:string;id:string;start:number;duration:number;length:number;offset:number;speed:number;cuts:number[]
  kind:'fixed'|'recast'|'kaiser';seats:Seat[];fixedRoles?:{key:string}[];calibrated?:number;peak?:number;effects?:EffectSource & {peak:number;frames:number;fps:number;tracks:number;inline?:EffectSource}
}
export interface Entry {
  id:number;name:string;duration:number;parts:Take[];issue?:string;controls:number[];signals:number[]
}
export const registry=()=>readAsset<{scenes:Entry[]}>('/render-data/story/scenes.json')
const families=matrix.actors as Record<string,number[]>
const defaults=['Midori','Iori','Hina','Ako','Aru','Airi','Hasumi','Kikyou']
const models=[...new Set([...defaults,...snapshotModels.map(m=>m.id)])].filter(a=>a in families&&knownActor(a))

export function choices(seat:Seat,part:keyof Cast='actor',body=seat.actor){
  const group=models.filter(name=>name!==body&&families[name][1]===seat.family)
  if(part==='actor')return group
  const options=group.map(name=>partCompatibility(part,name,body))
  return options.filter(v=>v&&(['A','B','C'].includes(v.grade)||v.reason==='head_cut')&&
    !['embedded_gear','no_weapon','no_halo'].includes(v.reason))
    .sort((a,b)=>a!.grade.localeCompare(b!.grade)||Number(a!.reason==='weapon_layout')-Number(b!.reason==='weapon_layout'))
    .map(v=>v!.donor)
}
export function seats(entry:Entry){
  return [...new Map(entry.parts.flatMap(p=>p.seats.map(s=>[s.key,s] as const))).values()]
}

export function castFor(entry:Entry,mode:'all'|'random'|'single'|'multi',seed=1225){
  const picked=new Set<string>()
  const result:CastMap={}
  let state=seed>>>0
  for(const seat of seats(entry)){
    const available=choices(seat).filter(c=>!picked.has(c))
    if(!available.length)continue
    state=(Math.imul(1664525,state)+1013904223)>>>0
    const actor=available[mode==='random'?Math.floor(state*available.length/4294967296):0]
    result[seat.key]={actor}
    picked.add(actor)
    if(mode==='single'||(mode==='multi'&&picked.size===2))break
  }
  return result
}

async function fixedActors(part:Take,selected:Seat[],changes:CastMap,signal:AbortSignal){
  const book=await recast.catalog()
  const actions=new Map(book.actions.map(a=>[a.id,a]))
  const scene='scene/director-'+part.key
  await stagePerformance({playing:false,loop:false,signal},async signal=>{
    const slots=await Promise.all(selected.map(async(seat,i)=>{
      const change=changes[seat.key]
      const slot=roleSlot(i+1,scene,seat.key,seat.actor,{actors:{[seat.key]:change.actor??seat.actor},
        heads:change.head?{[seat.key]:change.head}:undefined})
      const source=seat.parts.map(p=>actions.get(p.action)!)
      const motions=await Promise.all(source.map(a=>readRecastMotion(a,signal)))
      const native=source[0].driver&&source.every(a=>a.driver===source[0].driver)&&knownActor(source[0].driver)
      slot.motion=native?source[0].driver!:'local:motion:recast:'+scene+'/'+seat.key
      slot.clip=scene
      slot.position=[0,0,0]
      const parts=seat.parts.flatMap((p,j)=>{
        const clip=motions[j].clip
        const keys=[]
        let at=p.at,offset=p.offset
        const end=p.at+p.span
        while(at<end-1e-6){
          const span=p.loop&&p.speed>0?Math.min(end-at,(clip.duration-offset)/p.speed):end-at
          if(span<=1e-6)break
          keys.push({clip,at,span,offset,speed:p.speed,mouth:source[j].mouth})
          at+=span
          offset=0
        }
        return keys
      })
      slot.recast={...slot.recast!,parts,worldSpace:true,file:native?undefined:motions[0].file,
        windows:seat.active?.map(([a,b])=>[a/60,b/60])}
      slot.weapon.source=seat.weapon?'actorA':'hidden'
      slot.halo.source=seat.halo?'actorA':'hidden'
      slot.externalClips=[new AnimationClip(scene,part.length,[])]
      return slot
    }))
    return {slots,duration:part.length,wide:true}
  })
}

function configureParts(changes:CastMap,roles:Seat[],kaiser:boolean){
  const slots=store.getState().slots.filter(s=>kaiser||roles.some(r=>r.key===s.recast?.role)).map(s=>{
    const change=changes[s.recast!.role]
    if(!change)return s
    const slot={...s}
    if(change.weapon)slot.weapon=change.weapon==='actorA'||change.weapon==='motionB'||change.weapon==='hidden'?
      {...s.weapon,source:change.weapon}:{...s.weapon,source:'donorC',donor:change.weapon,attach:'rightHand'}
    if(change.halo)slot.halo=change.halo==='hidden'||change.halo==='actorA'||change.halo==='motionB'?
      {...s.halo,source:change.halo}:{...s.halo,source:'donorC',donor:change.halo}
    return slot
  })
  if(slots.length)store.setState({slots,activeId:slots[0].id})
}

export function storyStage(host:HTMLElement,width=1280) {
  const initial=store.getState()
  const controller=new AbortController()
  const {signal}=controller
  const stage=new SceneManager(host)
  stage.renderer.setTransparentSort((a,b)=>{
    const i=a.object.userData.r98Order,j=b.object.userData.r98Order
    return i===undefined||j===undefined?compareTransparent(a,b):a.groupOrder-b.groupOrder||
      a.renderOrder-b.renderOrder||b.z-a.z||i-j
  })
  stage.renderer.setOpaqueSort((a,b)=>a.groupOrder-b.groupOrder||a.renderOrder-b.renderOrder||
    (a.object.userData.r98Order??a.material.id)-(b.object.userData.r98Order??b.material.id)||a.z-b.z||a.id-b.id)
  stage.renderer.shadowMap.enabled=false
  let entry:Entry,part:Take|undefined
  let scene:Awaited<ReturnType<typeof bindStudio>>|undefined
  let fixed:Awaited<ReturnType<typeof fixedLayer>>|undefined
  let release:(()=>void)|undefined
  let prepare:((t:number)=>Promise<void>)|undefined
  let assignments:CastMap={}
  let camera:PerspectiveCamera
  let clock=0
  const view={free:false,background:true,effects:true}
  let orbit=false
  function resize(w:number){
    const h=w*9/16
    store.setState({viewport:{width:w,height:h,dpr:1,safe:{x:0,y:0,width:w,height:h}}})
    stage.renderer.setDrawingBufferSize(w,h,1)
    stage.camera.aspect=16/9
    stage.camera.updateProjectionMatrix()
    width=w
  }
  resize(width)

  function close(){
    scene?.dispose()
    scene=undefined
    fixed=undefined
    part=undefined
    prepare=undefined
    releasePreview(stage,true)
    release?.()
    release=undefined
    store.setState({slots:[],props:[],runtime:{},selectedProp:null})
  }

  async function install(next:Take){
    signal.throwIfAborted()
    // Loading a cast frames the new models in SceneManager. Keep the user's orbit across that change.
    const free=orbit&&view.free ? {camera:stage.camera.clone(),target:stage.controls.target.clone()} : undefined
    close()
    const roles=next.seats
    const selected=roles.filter(s=>Object.values(assignments[s.key]??{}).some(Boolean))
    if(next.kind==='fixed'){
      if(selected.length)await fixedActors(next,selected,assignments,signal)
    }else{
      const actors:Record<string,string>={},heads:Record<string,string>={}
      for(const s of selected){
        const change=assignments[s.key]
        if(change?.actor)actors[s.key]=change.actor
        else if(turretCast.some(r=>r.key===s.key))actors[s.key]=s.actor
        if(change?.head)heads[s.key]=change.head
      }
      // The shared mocap loader needs a temporary owner even for an actorless rig.
      // configureParts excludes these tracks from the installed cast before any frame is sampled.
      for(const r of next.fixedRoles??[])actors[r.key]=roles[0].actor
      // B_02_09 has no parent director. Its local actor tracks and the baked camera FX use the aligned lens.
      const camera=next.key==='sccutscene-52000-03-b-02-09'?true:'original'
      await recast.play(next.id,{playing:false,loop:false,background:true,camera,actors,heads,signal})
    }
    signal.throwIfAborted()
    if(next.kind==='recast'||selected.length)configureParts(assignments,roles,next.kind==='kaiser')
    if(next.kind!=='fixed'||selected.length)await recast.ready(AbortSignal.any([signal,AbortSignal.timeout(90000)]))
    signal.throwIfAborted()
    release=stage.beginCapture('studio')
    resize(width)
    let layer
    if(next.kind==='fixed'){
      releasePreview(stage,true)
      const hidden=new Set(selected.flatMap(s=>s.renderers?.map(r=>r.id)??[]))
      fixed=await fixedLayer(Number(next.key),next.effects,hidden,!!selected.length,next.cameraOffset)
      layer=fixed.layer
    }else{
      const restore=directCamera(stage,()=>{})
      try {await stage.sampleDeterministicAsync(0,0)} finally {restore()}
      signal.throwIfAborted()
      releasePreview(stage)
      if(!next.calibrated){
        const replacements=new Map<string,{body?:Object3D;head?:Object3D}>()
        const view=stage as unknown as {slots:Map<number,{actor?:{root:Object3D};head?:{swap?:{donor:{root:Object3D}}}}>}
        for(const seat of store.getState().slots){
          const key=seat.recast?.role
          if(!key)continue
          const model=view.slots.get(seat.id)
          const body=assignments[key]?.actor?model?.actor?.root:undefined
          const head=model?.head?.swap?.donor.root
          if(body||head)replacements.set(key,{body,head})
        }
        layer=await recastLayer(next.key,next.effects,replacements)
      }
    }
    if(signal.aborted){layer?.dispose();signal.throwIfAborted()}
    const bound=await bindStudio(stage,next.kind==='kaiser',undefined,true,layer)
    if(signal.aborted){bound.dispose();signal.throwIfAborted()}
    if(free){
      stage.camera.copy(free.camera)
      stage.controls.target.copy(free.target)
      stage.controls.authoredUp=true
    }
    scene=bound
    prepare=layer?.prepare
    part=next
  }
  function frame(at:number,mode:Channel='final',target?:WebGLRenderTarget) {
    const t=Math.max(0,Math.min((Math.round(part!.length*60)-1)/60,at))
    if(!fixed||fixed.layer.cast)stage.resetCapturePose()
    const {width:w,height:h}=stage.canvas
    const posed=(!fixed||fixed.layer.cast)?pose(stage,t):undefined
    const lens=fixed?fixed.optics(t,w,h):posed!
    if(view.free&&!orbit){
      stage.camera.copy(lens.camera)
      stage.camera.clearViewOffset()
      stage.camera.up.set(0,1,0).applyQuaternion(lens.camera.quaternion)
      stage.controls.authoredUp=true
      const direction=lens.camera.getWorldDirection(new Vector3())
      stage.controls.target.copy(lens.camera.position).addScaledVector(direction,Math.max(lens.camera.near*2,2))
    }
    orbit=view.free
    stage.controls.enabled=orbit
    if(orbit)stage.controls.update()
    camera=orbit?stage.camera:lens.camera
    const back=(stage as unknown as {storySet?:{group:Object3D;effects?:{group:Object3D}}}).storySet
    if(back){
      back.group.visible=view.background
      if(back.effects)back.effects.group.visible=view.effects
    }
    if(fixed?.terrain)fixed.terrain.visible=view.background
    const draw=scene!.frame(orbit?undefined:lens.previous)
    if(!view.background)draw.background=undefined
    scene!.pipeline.options.solid=view.background
    scene!.pipeline.render({...draw,camera,seconds:t,width:w,height:h,view:mode,target,effects:view.effects})
    clock=part!.start+(at-part!.offset)/part!.speed
  }
  async function seek(time:number,mode:Channel='final'){
    signal.throwIfAborted()
    const t=Math.max(0,Math.min(time,entry.duration-1e-7))
    const take=entry.parts.find(s=>t>=s.start-1e-8&&t<s.start+s.duration-1e-8)
    if(!take)throw Error('缺少原始分镜窗口 #'+entry.id+' @ '+t)
    if(part!==take)await install(take)
    const seconds=(t-take.start)*take.speed+take.offset
    if(prepare)await prepare(seconds)
    signal.throwIfAborted()
    frame(seconds,mode)
  }
  async function open(value:Entry,time=0,changes:CastMap={}){
    if(!value.parts.length)throw Error(value.issue??'没有可用场景')
    part=undefined
    entry=value
    assignments=changes
    await seek(time)
  }
  function inspect(role:string,face:boolean) {
    const slot=store.getState().slots.find(s=>s.recast?.role===role)
    if(!slot || !part)return false
    stage.camera.up.set(0,1,0)
    stage.camera.near=.01
    stage.camera.fov=32
    stage.controls.authoredUp=false
    stage.frameCamera(face?'face':'front',slot)
    orbit=true
    return true
  }
  function setCast(changes:CastMap){
    const available=seats(entry)
    for(const [key,values]of Object.entries(changes)){
      const s=available.find(v=>v.key===key)
      if(!s)throw Error('没有此演员席位 '+key)
      for(const [field,name]of Object.entries(values))if(name&&name!==s.actor&&
        !((field==='weapon'||field==='halo')&&['hidden','actorA','motionB'].includes(name))&&
        !knownActor(name))throw Error('缺少角色模型 '+name)
    }
    return open(entry,clock,changes)
  }
  function dispose(){
    controller.abort()
    close()
    stage.dispose()
    stage.renderer.forceContextLoss()
    const {slots,activeId,props,runtime,selectedProp,viewport,joint,exportSettings,camera,stage:settings,timeline}=initial
    store.setState({slots,activeId,props,runtime,selectedProp,viewport,joint,exportSettings,camera,stage:settings,
      timeline:{...timeline,playing:false}})
  }
  return {open,seek,frame,close,dispose,resize,setCast,inspect,stage,view,exporting:false,resetCamera(){orbit=false},get camera(){return camera},get current(){return entry},
    get changes(){return assignments},get time(){return clock},get take(){return part!},get bound(){return scene!},
    get actors(){return fixed&&!fixed.layer.cast?[]:recast.status().filter(r=>part?.seats.some(s=>s.key===r.role))}}
}
