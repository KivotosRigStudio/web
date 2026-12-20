import tracks from '../data/nativeAudioEvents.json' with {type:'json'}
import type {AnimationClip} from 'three'

import {nativePlaybackRate,nativeWavURL} from './NativeStageSound'
export type NativeSoundKey=readonly [number,string,number,number,number?,{seconds:number,fade?:number,kind?:'bgm'|'voice'|'sfx'}?]
export type SoundTrack=readonly [string,number,readonly NativeSoundKey[]]
const catalog=tracks as unknown as Record<string,Record<string,SoundTrack>>
export function nativeSounds(actor:string,clip:Pick<AnimationClip,'name'|'duration'>|undefined,ordinal?:number){
  if(!clip || !Object.hasOwn(catalog,actor))return
  const bank=catalog[actor]
  const e=ordinal!==undefined?bank[ordinal]:Object.values(bank).find(t=>t[0]===clip.name&&Math.abs(clip.duration-t[1])<.001)
  if(!e || e[0]!==clip.name || Math.abs(clip.duration-e[1])>=.001)return
  if(ordinal===undefined && Object.values(bank).some(t=>t!==e&&t[0]===e[0]))return
  return e
}

/** Separate from the deterministic pose sampler: only real-time, forward
 * presentation can cross a one-shot. A seek or render/export warm-up cannot. */
export class NativeSoundPlayer {
  private previous=new Map<number,{owner:string,track:SoundTrack,time:number,revision:number,playing:boolean}>()
  private voices=new Map<number,Set<HTMLAudioElement>>()
  private ends=new WeakMap<HTMLAudioElement,number>()
  constructor(private make=(src:string)=>new Audio(src)){}
  end(slot:number) {
    this.stop(slot)
    this.previous.delete(slot)
  }
  private stop(slot:number){
    for(const a of this.voices.get(slot)??[]) {
      a.pause();a.onended=null;a.onerror=null
    }
    this.voices.delete(slot)
  }
  reset(){for(const slot of this.previous.keys())this.end(slot)}
  prune(active:Set<number>){for(const slot of this.previous.keys())if(!active.has(slot))this.end(slot)}
  sample(slot:number,owner:string,track:SoundTrack|undefined,time:number,revision:number,playing:boolean,speed:number,
    wrapped:boolean,rangeStart=0,rangeEnd=track?.[1]??0) {
    if(!track){this.end(slot);return}
    const old=this.previous.get(slot)
    this.previous.set(slot,{owner,track,time,revision,playing})
    if(!playing || !old || old.owner!==owner || old.track!==track || old.revision!==revision){
      this.stop(slot);return
    }
    for(const a of this.voices.get(slot)??[])if((this.ends.get(a)??Infinity)<=time+1e-6 || wrapped){a.pause();a.onended=null;a.onerror=null;this.voices.get(slot)!.delete(a)}
    const play=(cue:NativeSoundKey)=>{
      if(cue[4]!==undefined && time>=cue[4]-1e-6 && !wrapped)return
      const [,id,volume,pitch]=cue
      const a=this.make(nativeWavURL(id))
      if(cue[4]!==undefined)this.ends.set(a,cue[4])
      let set=this.voices.get(slot);if(!set)this.voices.set(slot,set=new Set())
      set.add(a);a.volume=volume;a.playbackRate=nativePlaybackRate(speed,pitch);a.preservesPitch=false
      const finish=()=>{set!.delete(a);a.onended=null;a.onerror=null}
      a.onended=finish;a.onerror=finish
      void a.play().catch(finish)
    }
    const interval=(a:number,b:number,includeA=false)=>{
      if(b<a)return
      for(const k of track[2])if((includeA?k[0]>=a-1e-6:k[0]>a+1e-6)&&k[0]<=b+1e-6)play(k)
    }
    if(wrapped&&old.playing) {
      interval(old.time,Math.min(track[1],rangeEnd));interval(Math.max(0,rangeStart),time,true)
    } else if(time>=old.time && (time>old.time+1e-6 || !old.playing)) {
      interval(old.time,time,!old.playing && old.time===0)
    } else if(time<old.time)this.stop(slot)
  }
}
