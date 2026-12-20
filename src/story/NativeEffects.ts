import { fetchRuntime, runtimeBase } from '../services/webRuntime'
import { BufferGeometry, Matrix4, Mesh, RawShaderMaterial, Vector4, type WebGLRenderer } from 'three'
import { NativeExGeometry, NativeExStream, type NativeChunk, type NativeTrack } from '../engine/NativeExGeometry'
import { exEffectRenderOrder } from '../engine/ExDrawOrder'
import { type Library, RenderResources } from '../engine/rendering/library'
import type { SceneLighting } from '../engine/rendering/lighting'
import type { RendererSlot } from '../engine/rendering/material'
import { data } from './model'

type EffectTrack=NativeTrack & {renderer:number; particle:number|null; plane?:string; property?:string; samples?:number[][]}
type Effect={fps:number; duration:number; tracks:EffectTrack[]; library:Library; sceneSystems?:number}

export const resources=(library:Library,renderer:WebGLRenderer)=>new RenderResources(library,renderer,'/story-data/r98/','/story-file/')

export function unlit():SceneLighting {
  return {
    direction:[0,0,-1],color:[0,0,0],intensity:0,sh:Array(27).fill(0),subtractive:[0,0,0,1],
    fog:false,fogMode:0,fogColor:[0,0,0,1],density:0,fogStart:0,fogEnd:1,
    shadow:{distance:1,size:1,strength:0,soft:false,bias:0,normalBias:0,near:.1,mask:0,quality:0},
  }
}

export async function nativeEffects(id:number|string,signal:AbortSignal,chunks:NativeChunk[]=[]) {
  const [asset,frames]=await Promise.all([
    data<Effect>('effects/'+id,signal),
    fetchRuntime('/story-data/effects/'+id+'.gz',{signal}).then(r=>{
      if(!r.ok)throw Error('粒子顶点 #'+id+' · HTTP '+r.status)
      return NativeExGeometry.fromResponse(r)
    }),
  ])
  signal.throwIfAborted()
  const {library,tracks,fps,duration}=asset
  // BakeMesh writes world-space streams, so the per-renderer model transform is identity.
  const identity=new Float32Array(new Matrix4().elements)
  const native=new RawShaderMaterial({uniforms:{
    hlslcc_mtx4x4unity_ObjectToWorld:{value:identity},hlslcc_mtx4x4unity_WorldToObject:{value:identity},
    unity_WorldTransformParams:{value:new Vector4(0,0,0,1)},
  }})
  Object.assign(native.defaultAttributeValues,{
    in_COLOR0:[1,1,1,1],in_NORMAL0:[0,0,0],in_TANGENT0:[0,0,0,1],
    in_TEXCOORD0:[0,0,0,0],in_TEXCOORD1:[0,0,0,0],in_TEXCOORD2:[0,0,0,0],in_TEXCOORD3:[0,0,0,0]})
  const geometries=tracks.map(()=>new BufferGeometry())
  const slots:RendererSlot[]=tracks.map((t,i)=>{
    const material=library.materials[+t.material]
    const object=new Mesh(geometries[i],native)
    // The capture stores Unity's triangle indices before the view reflects X.
    object.geometry.userData.unityClockwise=true
    object.name=t.name
    object.frustumCulled=false
    object.renderOrder=exEffectRenderOrder(material.passes[0].queue,t.order,t.sort,true)
    const holder=t.property?native.clone():native
    if(t.property) holder.uniforms[t.property]={value:new Vector4()}
    return {object,native:holder,material:material.id,renderer:t.renderer,grab:true}
  })
  const later=chunks.length>1 ? new NativeExStream(chunks.slice(1),(runtimeBase??'/')+'story-data/effects/') : undefined
  const tick=(time:number)=>Math.floor(time*fps+1e-6)
  let last=-1,active=0
  return {
    library,slots,tracks,duration,sceneSystems:asset.sceneSystems||0,
    prepare:later ? async (time:number)=>{
      const frame=tick(time)
      if(frame>=chunks[0].end)await later.prepare(frame)
    } : undefined,
    sample(t:number) {
      const frame=tick(t)
      if(frame!==last) {
        if(later && frame>=chunks[0].end) {
          if(!later.apply(frame,geometries,tracks))throw Error('特效分段尚未加载 '+id+' @ '+frame)
        } else frames.apply(frame,geometries,tracks)
        active=0
        for(const [i,{object,native:holder}] of slots.entries()) {
          const {property,samples}=tracks[i]
          if(property && samples)holder!.uniforms[property].value.fromArray(samples[Math.min(samples.length-1,frame)])
          object.visible=object.geometry.drawRange.count>0
          if(object.visible)active++
        }
        last=frame
      }
      return active
    },
    dispose() {
      for(const g of geometries)g.dispose()
      for(const slot of slots)if(slot.native!==native)slot.native!.dispose()
      native.dispose()
    },
  }
}
