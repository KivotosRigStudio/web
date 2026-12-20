import { turretAction, turretCast } from '../engine/MotionBranch'
import { mutedTrackIds, sampleClipAt } from '../engine/TimelineClock'
import { data, type Curve, type Layer } from './model'
import { clamp, curve } from './motion'
import type { Entry as CinemaEntry } from '../../tools/rendering/storyStage'
import { readAsset } from '../engine/rendering/library'
import { sceneInfo } from '../components/recast/sceneLabels'

type EffectIndex=Record<string,CinemaEntry['parts'][number]['effects']>
type CinemaScenes=Map<number,CinemaEntry> & {effects?:EffectIndex}
let performances:Promise<CinemaScenes>
type Conversion = {actors?:number;renderers?:number;constraint?:string}

function convertedScene(scene:CinemaEntry,record?:Conversion,index:EffectIndex={}):CinemaEntry {
  for (const part of scene.parts) {
    const action=turretAction(part.id)
    if (action) part.seats.unshift(...turretCast.map(r=>({...r,family:10,weapon:true,halo:true,
      parts:[{action,at:0,span:part.length,offset:0,speed:1}]})))
  }
  if(scene.issue!=='AssertionError')return scene
  if(record?.renderers && record.actors){
    const key=String(scene.id)
    return {...scene,issue:undefined,parts:[{
      id:'fixed/'+key,key,kind:'fixed',effects:index[key],start:0,duration:scene.duration,length:scene.duration,
      offset:0,speed:1,cuts:[],seats:[],
    }]}
  }
  const constraint=record?.constraint??''
  const issue=record?.renderers?'仅有天空材质，缺少赛车与赛道':
    constraint.includes('pack.items')?'没有可绘制的模型':
    constraint.includes('lens')?'镜头采样或切镜数据不完整':
    constraint.includes('selector')?'材质动画通道未适配':
    constraint.includes('catalog.material')?'材质动画缺少有效绑定':
    constraint.includes('HaloRoot')?'光环与头部挂点不匹配':'场景转换未完成'
  return {...scene,issue}
}

export function cinemaScenes() {
  if (!import.meta.env?.LOCAL_PLAYER) return Promise.resolve(new Map<number,CinemaEntry>())
  return performances ??= Promise.all([
    readAsset<{scenes:CinemaEntry[];effects?:EffectIndex}>('/render-data/story/scenes.json'),
    readAsset<Record<number,Conversion>>('/render-data/story/converted.json'),
  ]).then(([{scenes,effects},converted])=>Object.assign(
    new Map(scenes.map(scene=>[scene.id,convertedScene(scene,converted[scene.id],effects)])),{effects}))
}

export type Take = {
  id:string; name:string; start:number; duration:number; length:number; speed:number; offset:number
  camera:boolean; background:boolean; roles:string[]
}
export type WebAction = { id:string; name:string; rig:string; actor:string|null; duration:number }
type Child = { child:number; director:number; child_timeline:number; status:string; clip_id:number }
type ActorBinding = { name:string; slot:number; entity_type:number; entity_index:number; enabled:number; go:number }
type Target = { target:number|null; assigned:number; name:string; kind:string; go:number|null; binding_track:number|null }
type Control = {
  prefab:number|null; default_go:number|null; exposed_name:string; active:number; post_playback:number
  update_director:number; update_particle:number; update_itime:number; search_hierarchy:number; seed:number
}
type Director = {
  layers?:Layer[]; visibility?:Record<number,[number,number][]>
  id:number; go:number; enabled:number; name:string; wrap:number; initial_time:number; preset:number
  targets:Record<number,Target>; actors:ActorBinding[]
  bindings:{track_id:number;target:number}[]; exposed:{key:string;target:number}[]
}
type FileRef = {key:string; path:string; duration:number|null}
export type TimelineSound = {
  bus?:string; snapshot?:{name:string;levels:Record<string,number>}; restore?:boolean
  resolution:string; files:FileRef[]; delay:number|null; volume:number|null; pitch:number|null; looping:number
  sync_end:number; voice_id:string|null; bgm_id:number|null; fade_in:number; audio_id?:number
}
export type Clip = {
  spine?:{name:string;id:number;loop:boolean}
  id:number; asset:number; class:string; label:string; start:number; stop:number; duration:number; clip_in:number
  speed:number; ease_in:number; ease_out:number; blend_in:number; blend_out:number; mixIn?:Curve; mixOut?:Curve
  pre_mode:number; post_mode:number; pre_time:number|null; post_time:number|null; settings?:Record<string,unknown>
  control?:Control; targets?:Record<number,{source_go:number|null; source_kind:string; prefab:number|null}>
  nested?:Child[]; audio?:TimelineSound
}
type Motion = { animation:number; name:string; clip_id:number|null; slot:string; loop:number; duration:number }
export type Track = {
  id:number; class:string; name:string; parent:number|null; muted:number; effective_mute:number
  settings: Record<string,unknown>; clips: Clip[]; motions:Motion[]; infinite_clip:number|null
}
export type Field = {
  season:number; date:number; interaction_id:number; target_id:number; name:string; director:number; timeline_id:number
  path:string
}
export type AssetHeader = {
  id:number; name:string; asset_path:string; current:number; duration:number; fps:number
  track_count:number; clip_count:number; muted_clips:number; directors:number[]; stages:Take[]
  fixed:number; fixedCast?:{actors:number; base:number|null; unmatched:number; omitted:number; renderers:number
    field?:{id:number;name:string;renderers:number;lightmaps:number;particles:number}}
  parents:{timeline_id:number;director:number;child:number;clip_id:number}[]; stories:{group_id:number;line:number}[]; field:Field[]
  bgm:{start:number;stop:number;bgm_id:number|null;name:string;muted:number;slot:string;clip_id:number;fade_in:number}[]
  web:WebAction[]
}
export type Asset = AssetHeader & {
  variants:Record<number,Director>; tracks:Track[]
  events:{time:number; track_id:number; clip_id:number|null; method:string; files?:FileRef[]; target:number; ordinal:number; cycle:number}[]
  markers:{time:number|null; track_id:number; asset:number; name:string; class:string|null; data:Record<string,unknown>}[]
}
export type TimelineCatalog = { assets:AssetHeader[]; totals:Record<string,number> }

// These individual camera cuts have their own rig and background, but no Timeline asset.
// Negative keys are local route identifiers only.
export async function standaloneCuts() {
  const {loadRecastCatalog}=await import('../services/recastCatalog')
  const cuts:Asset[]=[]
  for (const s of (await loadRecastCatalog()).scenes) {
    if (s.kind!=='story'||!s.supplemental||!s.camera||!s.background) continue
    const info=sceneInfo.get(s.id)
    if (!info)continue
    const {duration,name}=s
    const take={id:s.id,name,start:0,duration,length:duration,speed:1,offset:0,
      camera:true,background:true,roles:s.roles.map(r=>r.key)}
    cuts.push({id:-1-info.index,name,asset_path:s.id,current:1,duration,fps:s.camera.fps,stages:[take],
      track_count:0,clip_count:0,muted_clips:0,directors:[],fixed:0,parents:[],stories:[],field:[],bgm:[],web:[],
      variants:{},tracks:[],events:[],markers:[]})
  }
  return cuts
}

export function cinemaFor(asset:AssetHeader, scenes:CinemaScenes) {
  const entry=scenes.get(asset.id)
  if(entry || !scenes.size || !asset.current || !asset.duration) return entry
  const knownPart=asset.id===1330907 ? scenes.get(1330517)?.parts.find(p=>p.id==='scene/sccutscene-52000-03-01-5') : undefined
  if(knownPart)return {id:asset.id,name:asset.name,duration:asset.duration,parts:[{...knownPart,start:0}],controls:[],signals:[]}
  if(!asset.stages.length) return
  // 独立分段沿用同一角色的席位。动作和镜头由该分段自己的 scene ID 加载。
  const known=[...scenes.values()].flatMap(s=>s.parts).filter(p=>p.kind==='recast')
  const roles=new Map(known.flatMap(p=>p.seats.map(s=>[s.key,s] as const)))
  const parts:CinemaEntry['parts']=[]
  for(const take of asset.stages){
    const source=known.find(p=>p.id===take.id)
    if(asset.parents.length && (!sceneInfo.has(take.id) || [...scenes.values()].some(s=>s.parts.length===1&&s.parts[0].id===take.id)))return
    if(source)parts.push({...source,...take})
    else {
      if(!take.camera || !take.background || !take.roles.every(k=>roles.has(k)))return
      const key=take.id.slice('scene/'.length)
      parts.push({...take,key,kind:'recast',cuts:[],effects:scenes.effects?.[key],
        seats:take.roles.map(k=>({...roles.get(k)!,parts:[]}))})
    }
  }
  return {id:asset.id,name:asset.name,duration:asset.duration,parts,controls:[],signals:[]}
}
export type Event = {
  directorEnd?:number
  key:string; kind:string; time:number; stop:number; track:number; director:number; asset:number
  clip?:number; sound?:TimelineSound; bgm?:number; fade?:number; rate:number; label?:string; source?:number
}
type Window = {
  asset:Asset; director?:Director; start:number; end:number; offset:number; rate:number; id:string
  tracks:Track[]; cycle:number
}
function needsBinding(track:Track) {
  return track.class==='AnimationTrack' || track.class==='ActivationTrack' || track.class==='TimelineAnimatorTrack' ||
    track.class==='SpineAnimationStateTrack'
}
export type Sample = {
  spine?:Clip['spine']
  key:string; director:number; track:number; clip:number; kind:string; label:string; target:number|null
  local:number; weight:number; prefab?:number|null; actor?:ActorBinding; extra?:boolean
}

export async function loadTimeline(id:number, director?:number, signal?:AbortSignal): Promise<Timeline> {
  const files=new Map<number, Asset>()
  const wanted=new Set([id])
  while (wanted.size) {
    const ids=[...wanted]
    wanted.clear()
    const assets=await Promise.all(ids.map(async n=>{
      if(n>0)return data<Asset>('timelines/'+n,signal)
      const cut=(await standaloneCuts()).find(s=>s.id===n)
      if(!cut)throw Error('找不到该独立分段')
      return cut
    }))
    for (const asset of assets) files.set(asset.id,asset)
    for (const a of assets) for (const t of a.tracks) if (!t.effective_mute)
      for (const c of t.clips) for (const child of c.nested || [])
        if (child.status==='eligible' && !files.has(child.child_timeline)) wanted.add(child.child_timeline)
  }
  const timeline=new Timeline(files.get(id)!,files,director)
  if(!timeline.windows[0]?.director?.layers)timeline.cinema=cinemaFor(timeline.root,await cinemaScenes())
  if(id===5021682 && timeline.cinema?.parts[0]){
    const window=timeline.windows[0]
    const track=window.tracks.find(t=>t.infinite_clip && window.director?.targets[t.id]?.name==='Cameras')
    const offset=track?.settings?.m_InfiniteClipOffsetPosition as {x:number;y:number;z:number}|undefined
    if(offset)timeline.cinema.parts[0].cameraOffset=[-offset.x,offset.y,offset.z]
  }
  return timeline
}

function clipSample(c:Clip, time:number, motion?:Motion) {
  let t=time
  const before=t<c.start, after=t>=c.stop
  if (before || after) {
    const mode=before?c.pre_mode:c.post_mode
    const diff=before?c.start-t:t-c.stop
    const span=before?c.pre_time:c.post_time
    if (!mode || c.duration<=0 || (span!==null && diff>span)) return null
    if (mode===1) t=before?c.start:c.stop-1e-8
    else if (mode===2 || mode===3) {
      let phase=(t-c.start)/c.duration
      phase=mode===2 ? phase-Math.floor(phase) : Math.abs(((phase+1)%2+2)%2-1)
      t=c.start + Math.min(c.duration-1e-8,phase*c.duration)
    }
  }
  const loop=c.settings?.m_Loop===1 || (!c.settings?.m_Loop && motion?.loop)
  const sample=sampleClipAt({id:c.id,start:c.start,duration:c.duration,clipIn:c.clip_in,
    timeScale:c.speed,extrapolation:loop?'loop':'hold'},t,motion?.duration || c.clip_in+c.duration*c.speed)
  if (!sample) return null
  const fadeIn=c.blend_in>0?c.blend_in:c.ease_in
  const fadeOut=c.blend_out>0?c.blend_out:c.ease_out
  let weight=1
  if (fadeIn>0 && t-c.start<fadeIn) {
    const x=clamp((t-c.start)/fadeIn)
    weight*=curve(c.mixIn,x,x)
  }
  if (fadeOut>0 && c.stop-t<fadeOut) {
    const x=clamp((c.stop-t)/fadeOut)
    weight*=curve(c.mixOut,1-x,x)
  }
  return {local:sample.localTime, weight:clamp(weight), extra:before||after}
}

function actorFor(tr:Track,d?:Director) {
  const legacy=Number(tr.settings.EntityIndex)
  const type=Number(tr.settings.EntityType)
  const index=Number(tr.settings.Index)
  return d?.actors.find(a=>a.enabled && (type===0 ? a.entity_index===legacy : a.entity_type===type && a.slot===index))
}

function binding(t:Track,c:Clip|undefined,d:Director|undefined) {
  if (c?.control) {
    const source=c.targets?.[d?.id||0]
    const prefab=c.control.prefab
    const parent=source?.source_go || c.control.default_go
    return {target:parent || null,prefab}
  }
  if (t.class==='TimelineAnimatorTrack') {
    const actor=actorFor(t,d)
    return {target:actor?.go||null,actor}
  }
  const b=d?.targets[t.id]
  return {target:b?.assigned?b.target:null}
}

export class Timeline {
  cinema?:CinemaEntry
  readonly root: Asset
  readonly windows: Window[]=[]
  readonly events: Event[]=[]
  readonly issues: string[]=[]
  private previous=-1
  private instances=new Set<string>()
  constructor(root:Asset, files:ReadonlyMap<number,Asset>, director=root.directors[0]) {
    this.root=root
    if (director && !root.variants[director]) throw Error('导演与资产不匹配 '+director+' / '+root.id)
    const cast=root.fixedCast
    if(cast?.unmatched)this.issues.push('#'+root.id+' · '+cast.unmatched+' 条动画路径未匹配到预制体节点')
    if(cast?.omitted)this.issues.push('#'+root.id+' · '+cast.omitted+' 个渲染组件缺少模型或材质')
    const build=(asset:Asset, did:number, start:number, end:number, offset:number, rate:number,
      path:string, parents:Set<number>, cycle=0)=>{
      const d=asset.variants[did]
      if (parents.has(asset.id) || asset.duration<=0 || end<=start || rate<=0) {
        this.issues.push('空时长或递归引用 #'+asset.id)
        return
      }
      const muted=mutedTrackIds({duration:asset.duration,tracks:asset.tracks.map(t=>({
        id:t.id,parentId:t.parent,muted:!!(t.muted||t.effective_mute),clips:[],
      }))})
      const tracks=asset.tracks.filter(t=>{
        if (muted.has(t.id)) return false
        if (needsBinding(t) && (t.clips.length||t.infinite_clip) && !binding(t,undefined,d).target) {
          this.issues.push('轨道未绑定 #'+t.id)
          muted.add(t.id)
          return false
        }
        return true
      })
      const window:Window={asset,director:d,start,end,offset,rate,id:path,tracks,cycle}
      this.windows.push(window)
      const toRoot=(time:number)=>start+(time-offset)/rate
      const emit=(t:number,endLocal:number,track:number,key:string,kind:string,extra:Partial<Event>)=>{
        const time=toRoot(t)
        if (time<start-1e-7 || time>=end+1e-7) return
        this.events.push({key:path+'/'+key,kind,time:Math.max(time,start),stop:Math.min(end,toRoot(endLocal)),
          track,director:did,asset:asset.id,rate,...extra})
      }
      for (const t of tracks) {
        for (const c of t.clips) {
          if (c.duration<=0) continue
          const first=toRoot(c.start), last=toRoot(c.stop)
          if (first>=end || last<=start) continue
          const {target,prefab}=binding(t,c,d)
          if (c.class==='SpineAnimationStateClip' && !c.spine) {
            this.issues.push('Spine 动画引用为空 #'+c.id)
            continue
          }
          if (c.control && !prefab && !target) {this.issues.push('控制目标未绑定 #'+c.id);continue}
          if (c.class==='AnimationPlayableAsset' && !t.motions.some(m=>m.clip_id===c.id)) {
            this.issues.push('空动画 #'+c.id)
            continue
          }
          const cue=asset.bgm.find(b=>b.clip_id===c.id && b.bgm_id && !b.muted)
          emit(c.start,c.stop,t.id,'c'+c.id,c.class,{clip:c.id,sound:c.audio,directorEnd:end,
            bgm:cue?.bgm_id??undefined,fade:cue?.fade_in,label:c.label,rate:rate*c.speed})
          if (!c.control?.update_director || (!prefab && target===d?.go && !c.control.search_hierarchy)) continue
          for (const link of c.nested || []) {
            if (link.director!==did || link.status!=='eligible') continue
            const child=files.get(link.child_timeline), sub=child?.variants[link.child]
            if (!sub?.enabled || !child || child.id===asset.id) continue
            if (child.duration<=0) {this.issues.push('空时长子导演 #'+link.child);continue}
            const span=child.duration
            const speed=rate*c.speed
            const childEnd=Math.min(end,last)
            const subPath=path+'/'+c.id+':'+link.child
            let origin=Math.max(first,start)
            const elapsed=c.clip_in+(origin-first)*speed
            let n=sub.wrap===1?Math.floor(elapsed/span):0
            let local=elapsed-n*span
            while (origin<childEnd-1e-8) {
              if (sub.wrap===2 && local>=span) break
              const until=sub.wrap===0 ? childEnd : Math.min(childEnd,origin+(span-local)/speed)
              if (until<=origin) break
              build(child,link.child,origin,until,local,speed,subPath+':'+n,new Set([...parents,asset.id]),n)
              if (sub.wrap!==1) break
              n++
              origin=until
              local=0
            }
          }
        }
      }
      for (const m of asset.markers) {
        if (muted.has(m.track_id)) continue
        if (m.time===null) {this.issues.push('标记无时间 #'+m.asset);continue}
        emit(m.time,m.time,m.track_id,'m'+m.asset,m.class||'marker',{source:m.asset,label:m.name})
      }
      for (const e of asset.events) {
        if (muted.has(e.track_id)) continue
        const sound=e.files?.length ? {resolution:'animation',files:e.files,delay:0,volume:1,pitch:1,looping:0,
          sync_end:0,voice_id:null,bgm_id:null,fade_in:0} : undefined
        emit(e.time,asset.duration,e.track_id,'e'+[e.track_id,e.clip_id,e.ordinal,e.cycle].join('.'),e.method,
          {source:e.target,clip:e.clip_id??undefined,sound})
      }
    }
    build(root,director||0,0,root.duration,root.variants[director]?.initial_time || 0,1,
      root.id+':'+(director||0),new Set())
    this.events.sort((a,b)=>a.time-b.time)
  }

  stageAt(t:number) {
    const part=this.root.stages.find(s=>t>=s.start && t<s.start+s.duration)
    if (part) return {part, time:Math.min(part.length,(t-part.start)*part.speed+part.offset)}
  }
  sample(t:number) {
    const active:Sample[]=[], directors:{id:number;asset:number;time:number;cycle:number}[]=[]
    for (const w of this.windows) {
      if (t<w.start || t>=w.end) continue
      const d=w.director
      const time=Math.min(w.asset.duration-1e-8,w.offset+(t-w.start)*w.rate)
      const did=d?.id||0
      directors.push({id:did,asset:w.asset.id,time,cycle:w.cycle})
      for (const tr of w.tracks) {
        const generic=binding(tr,undefined,d)
        if (tr.infinite_clip && generic.target) {
          const m=tr.motions.find(m=>m.animation===tr.infinite_clip)
          const local=m?.loop && m.duration>0 ? time%m.duration : Math.min(time,m?.duration??time)
          active.push({key:w.id+'/i'+tr.id,director:did,track:tr.id,clip:tr.infinite_clip,kind:'Infinite',
            label:m?.name||tr.name,target:generic.target,local,weight:1})
        }
        for (const c of tr.clips) {
          const m=tr.motions.find(m=>m.clip_id===c.id)
          if (c.class==='AnimationPlayableAsset' && !m) continue
          const sample=clipSample(c,time,m)
          if (!sample) continue
          const b=binding(tr,c,d)
          if (c.control && !b.target && !b.prefab) continue
          if (c.class==='SpineAnimationStateClip' && !c.spine) continue
          active.push({key:w.id+'/c'+c.id,director:did,track:tr.id,clip:c.id,kind:c.class,label:c.label,spine:c.spine,...b,...sample})
        }
      }
    }
    return {directors,active}
  }
  release() {
    const destroyed=[...this.instances]
    this.instances.clear()
    this.previous=-1
    return destroyed
  }
  update(time:number,seek=false) {
    const now=this.sample(time)
    const live=new Set(now.active.filter(c=>c.prefab).map(c=>c.key))
    const fired=!seek && time>this.previous ? this.events.filter(e=>e.time>this.previous && e.time<=time) : []
    const created=[...live].filter(k=>!this.instances.has(k))
    const destroyed=[...this.instances].filter(k=>!live.has(k))
    this.instances=live
    this.previous=time
    return {...now,created,destroyed,fired}
  }
}
