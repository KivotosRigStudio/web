import { fetchRuntime } from '../../services/webRuntime'
import type {Mesh} from 'three'
import {readAsset,type Uniforms} from './library'

interface Property {renderer:number;slot:number;offset:number;name:string;channel:number}
interface Motion {
  frames:number
  fps:number
  file:string
  poses:Record<number,number>
  properties:Property[]
}

export async function directorMotion(url:string) {
  const meta=await readAsset<Motion>(url)
  const source=await fetchRuntime('/render-data/'+meta.file)
  if(!source.ok)throw Error(meta.file+' HTTP '+source.status)
  const data=new Float32Array(await source.arrayBuffer())
  const moving=new Map<Mesh,number>()
  let frame=0
  return {
    bind(renderer:number,object:Mesh,slot:number){
      const start=meta.poses[renderer]
      if(start!==undefined)moving.set(object,start)
      const curves=meta.properties.filter(p=>p.renderer===renderer&&p.slot===slot)
      if(curves.length) return (u:Uniforms)=>{
        for(const {channel,name,offset}of curves){
          const uniform=u[name]
          if(!uniform)continue
          const value=data[offset+frame]
          if(channel===8)uniform.value=value
          else uniform.value.setComponent(channel%4,value)
        }
      }
    },
    sample(time:number){
      frame=Math.max(0,Math.min(meta.frames-1,Math.floor(time*meta.fps+1e-6)))
      for(const [object,offset] of moving){
        object.matrixWorld.fromArray(data,offset+16*frame)
        if(object.parent)object.matrixWorld.premultiply(object.parent.matrixWorld)
      }
    },
  }
}
