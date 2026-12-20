import { bgmSourceTimeAt, loopRegion, type BgmConfig } from '../engine/StoryBgm'
import { mediaURL, type ClipSound, type Layout } from './model'
import type { Score } from './script'
import type { Timeline } from './timeline'
import { clamp } from './motion'
import { channelLevel, useMixer } from '../store/audioSettings'
import type { MixCue } from '../engine/NativeStageSound'

export type TableRow = {
  id:number; name:string; path:string; volume:number; duration:number; loop_start:number; loop_end:number
  transition:number; offset_seconds:number; manual_loop:number; source_loop:number
  scheduled_begin:number|null; scheduled_end:number|null; timing_note:string|null
}
export type Music = Record<number,BgmConfig>
export function musicTable(rows:Record<number,TableRow>):Music {
  return Object.fromEntries(Object.values(rows).map(r=>[r.id,{
    id:r.id, name:r.name, path:r.path, duration:r.duration, volume:r.volume, loopStart:r.loop_start, loopEnd:r.loop_end,
    manualLoop:!!r.manual_loop, sourceLoop:!!r.source_loop, transition:r.transition, offsetSeconds:r.offset_seconds,
    scheduledBegin:r.scheduled_begin, scheduledEnd:r.scheduled_end, timingNote:r.timing_note,
  }]))
}

type MusicCue={id:number; start:number; visit:number; fade:boolean}
type Sound={key:string; kind:string; visit:number; start:number; end:number; path:string; volume:number; pitch:number; loop:boolean; duration:number; bus?:string}
type Snapshot={start:number;end:number;visit:number;name:string;levels:Record<string,number>;restore?:number}
export type AudioPlan={music:MusicCue[]; sounds:Sound[]; snapshots:Snapshot[]; issues:string[]}
export type MixSource={key:string; kind:string; offset:number; gain:number; path:string; pitch:number; loop:boolean}
export type Mix={sources:MixSource[]; id:number; name:string; snapshot?:string; issues:string[]}
export const silentPlan=():AudioPlan=>({music:[],sounds:[],snapshots:[],issues:[]})

function addTimeline(plan:AudioPlan,graph:Timeline,at:number,until:number,visit:number,speed:number) {
  for (const e of graph.events) {
    if (e.time+at>=until) continue
    const s=e.sound, time=at+e.time
    if (e.bgm) {
      plan.music.push({id:e.bgm,start:time,visit,fade:!!e.fade})
      continue
    }
    if (!s) continue
    if (s.snapshot) {
      plan.snapshots.push({...s.snapshot,start:time,end:Math.min(until,at+(e.directorEnd??graph.root.duration)),visit})
      continue
    }
    if (s.restore) {
      const current=plan.snapshots.at(-1)
      if (current && current.visit===visit && time<current.end) current.restore=time
      continue
    }
    const exMusic=e.kind==='TimeLineEXSkillCutinBGMController'
    const file=exMusic?s.files.find(f=>f.key===(speed<1?'bgmX1':speed>1?'bgmX3':'bgmX2')):
      s.files.length===1?s.files[0]:undefined
    if (!file) {
      plan.issues.push('#'+e.clip+' · '+(s.files.length?'多个候选音轨':s.resolution))
      continue
    }
    const start=time+(s.delay||0)/e.rate
    // AudioSourceData.SetAudioSources only sets pitch for strictly positive values.
    const pitch=(s.pitch && s.pitch>0?s.pitch:1)*e.rate
    const natural=file.duration ? start+file.duration/pitch : Infinity
    const end=Math.min(until,s.sync_end || exMusic ? at+e.stop : s.looping ? until : natural)
    plan.sounds.push({key:visit+':'+e.key,kind:s.voice_id?'voice':'timeline',visit,start,end,
      path:file.path,volume:s.volume??1,pitch,loop:!!s.looping,duration:file.duration||0,bus:s.bus})
  }
}
export function timelinePlan(graph:Timeline,speed=1) {
  const plan=silentPlan()
  addTimeline(plan,graph,0,graph.root.duration,0,speed)
  return plan
}
export function scriptPlan(score:Score,layout:Layout,timelines:Map<number,Timeline>,speed=1) {
  const plan=silentPlan()
  let effect:Sound[]=[]
  const speaker:Sound[]=[]
  for (const f of score.frames) {
    const {step:r,visit,start}=f
    const play=(kind:string,s:Partial<ClipSound> & {path:string},at=start,bound=Infinity)=>{
      const pitch=s.pitch||1
      const sound={key:visit+':'+kind+':'+plan.sounds.length,kind,visit,start:at,
        end:Math.min(bound,s.loop||!s.duration?Infinity:at+s.duration/pitch),path:s.path,
        volume:s.volume??1,pitch,loop:!!s.loop,duration:s.duration||0}
      plan.sounds.push(sound)
      return sound
    }
    if (r.bgm) plan.music.push({start,visit,id:r.bgm,fade:true})
    if (r.se?.path) play('sound',r.se)
    if (r.voice?.path) speaker.push(play('voice',r.voice))
    if (f.display==='ending') {
      const {stampSound,cards}=layout.subtitle
      play('stamp',stampSound,f.showAt+cards.ending.duration+stampSound.time,f.end)
    }
    if (r.bg) for (const v of f.state.bg?.voices || []) {
      const nextBg=score.frames.slice(visit+1).find(other=>other.step.bg)
      play('spine-voice',v,f.state.bgAt+v.time,nextBg?.start)
    }
    if (r.video?.audio_path) play('video',{path:r.video.playback_audio||r.video.audio_path,volume:r.video.volume,
      duration:r.video.decoded_seconds??r.video.audio_seconds},f.mediaAt,f.end)
    const graph=r.timeline && timelines.get(r.timeline.timeline_id)
    if (graph) addTimeline(plan,graph,f.mediaAt,f.end,visit,speed)
    const {bg,introAt}=f.state
    if (r.bg && bg?.intro && introAt!==undefined && score.frames[visit-1]?.state.bg?.go!==bg.go) {
      const intro=timelines.get(bg.intro.timeline_id)
      const next=score.frames.slice(visit+1).find(other=>other.step.bg && other.state.bg?.go!==bg.go)
      if (intro) addTimeline(plan,intro,introAt,Math.min(introAt+intro.root.duration,next?.state.bgAt??Infinity),visit,speed)
    }
    if (r.fx || r.bg) {
      const at=r.fx?f.state.fxAt:f.state.bgAt
      for (const fx of effect) fx.end=Math.min(fx.end,at)
      effect=[]
      const settings=f.state.effect
      for (const key of [settings?.Effect,settings?.Effect2]) if (key)
        for (const s of layout.effects[key]?.sounds || []) effect.push(play('background',s,at))
    }
    for (const mark of f.actionLog) {
      const icon=r.symbols?.[mark.ordinal]?.EmoticonName
      if (icon) for (const s of layout.emotes[icon]?.sounds || []) play('emote',s,mark.at)
      const fx=r.symbols?.[mark.ordinal]?.EffectName
      if (fx) for (const s of layout.effects[fx]?.sounds || []) play('effect',s,mark.at,f.touch?f.end:undefined)
    }
  }
  for (let i=1;i<speaker.length;i++) speaker[i-1].end=Math.min(speaker[i-1].end,speaker[i].start)
  return plan
}

export function musicPositions(track:BgmConfig,elapsed:number) {
  const region=loopRegion(track)
  if (!region || !region.manual || track.transition<=0 || track.transition>=region.end-region.begin) {
    const p=bgmSourceTimeAt({start:0},track,elapsed)
    return p.ended||p.sourceTime>=track.duration ? [] : [{cycle:p.cycle,offset:p.sourceTime,gain:1}]
  }
  const head=elapsed+track.offsetSeconds, overlap=track.transition, first=region.end-overlap
  if (head<first) return head<track.duration ? [{cycle:0,offset:head,gain:1}] : []
  const span=first-region.begin
  const cycle=1+Math.floor((head-first)/span)
  const delta=(head-first)%span
  const fade=clamp(delta/overlap)
  const layers=[{cycle,offset:region.begin+delta,gain:fade}]
  if (fade<1) layers.unshift({cycle:cycle-1,offset:first+delta,gain:1-fade})
  return layers.filter(v=>v.offset<track.duration)
}

export function sampleAudio(plan:AudioPlan, music:Music, time:number,visit=Infinity,base?:Record<string,number>):Mix {
  const sources:MixSource[]=[], issues:string[]=[]
  let snapshot:Snapshot|undefined
  for (const cue of plan.snapshots)
    if (cue.visit<=visit && cue.start<=time && time<cue.end) snapshot=cue
  // DefaultSnapShot returns to the surrounding mix over 0.5 s (OnBehaviourPlay).
  const amount=snapshot?.restore===undefined?1:1-clamp((time-snapshot.restore)/.5)
  function level(bus?:string) {
    if (!bus) return 1
    const db=base?.[bus]??0
    return 10**((db+((snapshot?.levels[bus]??db)-db)*amount)/20)
  }
  let current:MusicCue|undefined, prior:MusicCue|undefined
  for (const cue of plan.music) {
    if (cue.visit>visit || cue.start>time+1e-8) break
    if (!cue.id) continue
    prior=current
    current=cue
  }
  const id=current?.id||0
  const track=music[id]
  if (current && !track && id!==999) issues.push('曲号 '+id+' 无对应配置')
  function add(cue:MusicCue,gain:number) {
    const config=music[cue.id]
    if (!config || cue.id===999 || gain<=0) return
    for(const p of musicPositions(config,time-cue.start)) sources.push({kind:'bgm',key:'bgm:'+cue.visit+':'+cue.id+':'+cue.start+':'+p.cycle,
      offset:p.offset,path:config.path,gain:config.volume*gain*p.gain*level('Music Bus'),pitch:1,loop:false})
  }
  if (current) {
    const fade=track?.transition && track.transition<track.duration ? clamp((time-current.start)/track.transition) : 1
    if (prior && fade<1 && track) add(prior,1-fade)
    if (track && id!==999) add(current,current.fade?Math.max(.00001,fade):1)
  }
  for (const c of plan.sounds) {
    if (c.visit>visit || c.start>time || c.end<=time) continue
    const elapsed=(time-c.start)*c.pitch
    const bus=c.bus || (c.kind==='voice'||c.kind==='spine-voice'?'Voice UI':c.kind==='sound'?'Fx Scenario':undefined)
    sources.push({key:c.key,kind:c.kind,offset:c.loop&&c.duration?elapsed%c.duration:elapsed,
      gain:c.volume*level(bus),path:c.path,pitch:c.pitch,loop:c.loop})
  }
  const mixer=useMixer.getState()
  const custom=mixer.custom
  if(custom){
    for(let i=sources.length-1;i>=0;i--)if(sources[i].kind==='bgm')sources.splice(i,1)
    const pos=bgmSourceTimeAt({start:0},custom,time)
    if(!pos.ended)sources.push({key:'custom:'+custom.id+':'+pos.cycle,kind:'bgm',path:custom.path,
      offset:pos.sourceTime,pitch:1,gain:custom.volume,loop:false})
  }
  for(const source of sources)source.gain*=channelLevel(source.kind,mixer)
  return {id:custom?.id??id,name:custom?.name??(id===999?'静音':track?.name || ''),snapshot:amount?snapshot?.name:undefined,sources,issues}
}

// Include exact cue boundaries as well as gain samples for fades and music loops.
export function timelineAudioCues(plan:AudioPlan,music:Music,start:number,end:number,speed:number,volume:number){
  const times=new Set([start,end])
  for(const cue of plan.sounds){times.add(cue.start);times.add(cue.end)}
  for(const cue of plan.music)times.add(cue.start)
  for(let i=1;start+i/30<end;i++)times.add(start+i/30)
  const sorted=[...times].filter(t=>t>=start&&t<=end).sort((a,b)=>a-b)
  const cues:MixCue[]=[], active=new Map<string,MixCue>()
  for(let i=0;i<sorted.length-1;i++){
    const t=sorted[i],at=(t-start)/speed,until=(sorted[i+1]-start)/speed
    for(const sound of sampleAudio(plan,music,t).sources){
      const gain=sound.gain*volume
      const cue=active.get(sound.key)
      if(!cue||cue.until!==at||Math.abs(cue.offset+(at-cue.at)*cue.rate-sound.offset)>.01){
        const next={url:mediaURL(sound.path),offset:sound.offset,rate:sound.pitch*speed,at,until,gain}
        active.set(sound.key,next)
        cues.push(next)
      } else {
        cue.until=until
        const previous=cue.envelope?.at(-1)?.[1]??cue.gain
        if(gain!==previous){
          cue.envelope??=[]
          const last=(sorted[i-1]-start)/speed
          if(last>(cue.envelope.at(-1)?.[0]??cue.at))cue.envelope.push([last,previous])
          cue.envelope.push([at,gain])
        }
      }
    }
  }
  return cues
}

type Live={node:AudioBufferSourceNode; gain:GainNode; start:number; offset:number; speed:number; path:string; kind:string}
export class StoryAudio {
  private context?:AudioContext
  private live=new Map<string,Live>()
  private buffers=new Map<string,AudioBuffer>()
  private fetching=new Map<string,AbortController>()
  private failed=new Set<string>()
  private revision=0
  private report:(text:string)=>void
  private loading:(id:string,active:boolean)=>void
  constructor(report:(text:string)=>void,loading:(id:string,active:boolean)=>void) {
    this.report=report
    this.loading=loading
  }
  unlock() {
    this.context ??= new AudioContext()
    if (this.context.state==='suspended') void this.context.resume().catch(e=>this.report(String(e)))
  }
  private stop(key:string) {
    const item=this.live.get(key)!
    item.node.stop()
    item.node.disconnect()
    item.gain.disconnect()
    this.live.delete(key)
  }
  sync(mix:Mix,playing:boolean,speed:number,volume:number,revision:number) {
    const ctx=this.context
    if (!ctx) return
    const wants=new Set(mix.sources.map(s=>s.path))
    for (const [path,c] of this.fetching) if (!wants.has(path)) {c.abort();this.fetching.delete(path)}
    for (const path of this.buffers.keys()) if (!wants.has(path)) this.buffers.delete(path)
    for (const key of this.live.keys()) if (!playing || volume===0 || this.revision!==revision ||
      !mix.sources.some(s=>s.key===key)) this.stop(key)
    this.revision=revision
    if (!playing || !volume) return
    for (const s of mix.sources) {
      const {path,key}=s
      const buffer=this.buffers.get(path)
      if (!buffer) {
        if (!this.fetching.has(path) && !this.failed.has(path)) {
          const c=new AbortController()
          this.fetching.set(path,c)
          const wait=s.kind==='timeline' && !!mix.snapshot
          if (wait) this.loading(key,true)
          fetch(mediaURL(path),{signal:c.signal}).then(r=>{
            if (!r.ok) throw Error('HTTP '+r.status)
            return r.arrayBuffer()
          }).then(b=>ctx.decodeAudioData(b)).then(decoded=>{
            if (!c.signal.aborted) this.buffers.set(path,decoded)
          }).catch(e=>{
            if (!c.signal.aborted) {this.failed.add(path);this.report('音频 '+path+' · '+e)}
          }).finally(()=>{
            if (this.fetching.get(path)===c) this.fetching.delete(path)
            if (wait) this.loading(key,false)
          })
        }
        continue
      }
      const rate=speed*s.pitch, active=this.live.get(key)
      if (active) {
        let expected=active.offset+(ctx.currentTime-active.start)*active.speed
        if (s.loop) expected%=buffer.duration
        if (active.speed===rate && active.path===path && Math.abs(expected-s.offset)<.16) {
          active.gain.gain.setTargetAtTime(volume*s.gain,ctx.currentTime,.01)
          continue
        }
        this.stop(key)
      }
      if (!s.loop && s.offset>=buffer.duration) continue
      const node=ctx.createBufferSource(), gain=ctx.createGain()
      node.buffer=buffer
      node.loop=s.loop
      node.playbackRate.value=rate
      gain.gain.value=volume*s.gain
      node.connect(gain).connect(ctx.destination)
      const start=ctx.currentTime+1/60
      node.start(start,s.offset)
      this.live.set(key,{node,gain,start,offset:s.offset,speed:rate,path,kind:s.kind})
    }
  }
  snapshot() {
    const now=this.context?.currentTime || 0
    return [...this.live.values()].map(v=>({kind:v.kind,path:v.path,offset:v.offset+Math.max(0,now-v.start)*v.speed,
      gain:v.gain.gain.value, rate:v.speed,seconds:v.node.buffer?.duration}))
  }
  dispose() {
    for (const key of this.live.keys()) this.stop(key)
    for (const c of this.fetching.values()) c.abort()
    this.fetching.clear()
    this.buffers.clear()
    if (this.context) void this.context.close()
  }
}
