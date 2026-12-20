import { runtimeBase } from '../services/webRuntime'
import type { NativeSoundKey, SoundTrack } from './NativeSoundPlayer'
import lengths from '../data/nativeAudioDurations.json' with { type: 'json' }

export const nativePlaybackRate=(speed:number,pitch:number)=>Math.max(.25,Math.min(4,speed*pitch))
export const nativeWavURL=(id:string)=>(import.meta.env?.BASE_URL??'/')+'native-sfx/'+id+'.wav'
export interface SoundSlot {
  source:string
  parts:readonly { index:number;track?:SoundTrack;span:number }[]
  loop:boolean
  windows?:readonly (readonly [number,number])[]
}
/** Project each actually loaded GLB sequence onto the same stage clock as the pose.
 * Identical copies of an original event at exactly the same time must not double its gain;
 * a second later occurrence using the same WAV remains a separate cue. */
export function nativeStageSound(slots:readonly SoundSlot[],length:number):SoundTrack|undefined{
  if(!Number.isFinite(length)||length<=0)return
  const events=new Map<string,NativeSoundKey>()
  for(const slot of slots) {
    const period=slot.parts.reduce((n,p)=>n+p.span,0)
    if(!Number.isFinite(period)||period<=0||!slot.parts.some(p=>p.track?.[2].length))continue
    const cycles=slot.loop?Math.ceil(length/period):1
    for(let cycle=0;cycle<cycles;cycle++){
      let local=0
      for(const [partIndex,part] of slot.parts.entries()){
        for(const [ordinal,key] of (part.track?.[2]??[]).entries()){
          const pos=local+key[0],at=cycle*period+pos
          if(at>=length||key[0]>part.span+1e-6)continue
          // The last unlooped slot can hold at its final pose while another role plays.
          let until=partIndex===slot.parts.length-1&&!slot.loop?length:Math.min(length,cycle*period+local+part.span)
          if(slot.windows){
            const permitted=slot.windows.filter(([a,b])=>pos+1e-6>=a&&pos<b-1e-6)
            if(!permitted.length)continue
            until=Math.min(until,cycle*period+Math.max(...permitted.map(x=>x[1])))
          }
          if(until<=at)continue
          const identity=JSON.stringify([slot.source,part.index,ordinal,at.toFixed(6)])
          const before=events.get(identity)
          if(!before || (before[4]??0)<until)events.set(identity,[at,key[1],key[2],key[3],until])
        }
        local+=part.span
      }
    }
  }
  return events.size?['stage-sound',length,[...events.values()].sort((a,b)=>a[0]-b[0])]:undefined
}
export type MixCue={url:string,at:number,until:number,offset:number,rate:number,gain:number,fade?:number,envelope?:[number,number][]}
export const exAudioURL=(path:string)=>(runtimeBase?runtimeBase+'audio/':(import.meta.env?.BASE_URL??'/')+'ex-audio/')+path
export const musicGain=(age:number,fade:number)=>Math.max(0,Math.min(1,age/.314,1-(age-fade)/.314))
/** Output time is seconds of the video; offsets are original WAV seconds. */
export function nativeMixCues(track:SoundTrack|undefined,start:number,duration:number,speed:number):MixCue[]{
  if(!track||duration<=0||!Number.isFinite(duration)||!Number.isFinite(speed)||speed<=0)return []
  const out:MixCue[]=[]
  for(const [at,id,gain,pitch,limit,media] of track[2]){
    if((!media&&!Object.hasOwn(lengths,id))||!gain)continue
    const rate=nativePlaybackRate(speed,pitch)
    const seconds=media?.seconds??(lengths as Record<string,number>)[id]
    const from=Math.max(start,at),before=Math.min(start+duration*speed,limit??track[1],at+seconds*speed/rate)
    if(before<=from+1e-8)continue
    out.push({url:media?exAudioURL(id):nativeWavURL(id),at:(from-start)/speed,until:(before-start)/speed,
      offset:(from-at)*rate/speed,rate,gain,...(media?.fade===undefined?{}:{fade:media.fade})})
  }
  return out
}
