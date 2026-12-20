import { create } from 'zustand'
import { bgmSourceTimeAt, type BgmConfig } from '../engine/StoryBgm'
import { mediaURL } from '../story/model'
import type { SoundTrack } from '../engine/NativeSoundPlayer'
import type { MixCue } from '../engine/NativeStageSound'

export type AudioLevels = {master:number; bgm:number; voice:number; sfx:number; muted:boolean}
type Mixer = AudioLevels & {custom?:BgmConfig; audition:boolean}
const saved = import.meta.env?.LOCAL_PLAYER && localStorage.getItem('kivotos.audio')
export const useMixer = create<Mixer>(()=>({
  master:import.meta.env?.LOCAL_PLAYER ? .8 : 1,bgm:1,voice:1,sfx:1,muted:false,audition:false,
  ...(saved && JSON.parse(saved)),
}))
export function setLevels(change:Partial<AudioLevels>){
  useMixer.setState(change)
  const {master,bgm,voice,sfx,muted}=useMixer.getState()
  if(import.meta.env?.LOCAL_PLAYER)localStorage.setItem('kivotos.audio',JSON.stringify({master,bgm,voice,sfx,muted}))
}
export function outputLevel(mix:Mixer){
  return mix.muted || mix.audition ? 0 : mix.master
}
export function channelLevel(kind:string,mix:Mixer){
  return kind==='bgm'?mix.bgm:kind.includes('voice')?mix.voice:mix.sfx
}
export function usePlayerVolume(){
  const mixer=useMixer()
  return [outputLevel(mixer),(master:number)=>setLevels(master?{master,muted:false}:{muted:true})] as const
}

export function mixStage(track:SoundTrack|undefined,mix:Mixer):SoundTrack|undefined{
  if(!track || !outputLevel(mix))return
  const events=track[2].filter(c=>!mix.custom || c[5]?.kind!=='bgm').map(c=>{
    const gain=c[2]*outputLevel(mix)*channelLevel(c[5]?.kind??'sfx',mix)
    return [c[0],c[1],gain,c[3],c[4],c[5]] as const
  })
  return [track[0],track[1],events]
}

export function customMusicCues(start:number,duration:number,speed:number,mix:Mixer):MixCue[]{
  const config=mix.custom
  const gain=outputLevel(mix)*mix.bgm*(config?.volume??0)
  if(!config||!gain)return []
  const cues:MixCue[]=[]
  const end=config.manualLoop ? config.scheduledEnd ?? (config.loopEnd || config.duration) : config.duration
  let at=0
  while(at<duration-1e-6){
    const pos=bgmSourceTimeAt({start:0},config,start+at*speed+1e-7)
    const until=Math.min(duration,at+(end-pos.sourceTime)/speed)
    if(pos.ended||until<=at)break
    cues.push({url:mediaURL(config.path),at,until,offset:pos.sourceTime,rate:speed,gain})
    at=until
  }
  return cues
}
