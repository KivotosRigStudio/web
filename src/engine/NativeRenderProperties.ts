import type { AnimationClip, Color, Material, Mesh } from 'three'
import type { StudioModel } from './ModelLoader'
import { keyAt } from './NativeMotionEvents'
import data from '../data/nativeRenderProperties.json' with { type: 'json' }

type Steps = readonly (readonly [number, number])[]
type Cubic = readonly [number, number, number?, number?, number?]
type Colors = readonly [string, readonly (readonly Cubic[])[]]
type Lane = readonly [number, string, Steps, Steps, readonly (readonly [string, number])[], readonly Cubic[], (readonly Colors[])?]
export type RenderProperties = readonly [string, number, readonly [number, number, number], readonly Lane[]]
const registry=data as unknown as Record<string, Record<string, RenderProperties>>
export function nativeRenderProperties(actor:string, clip:Pick<AnimationClip,'name'|'duration'>|undefined, ordinal:number) {
  if (!clip || ordinal<0 || !Object.hasOwn(registry,actor)) return
  const e=registry[actor][ordinal]
  if (e && clip.name===e[0] && Math.abs(e[1]-clip.duration)<.001) return e
}
export function nativeCurveValue(keys:readonly Cubic[],rawTime:number,fallback:number) {
  const key=keyAt(keys,rawTime)
  if (!key) return fallback
  const x=Math.max(0,rawTime-key[0])
  // Unity's stream record stores a cubic in segment-local seconds, not a scale or an opacity.
  const value=(((key[4]??0)*x+(key[3]??0))*x+(key[2]??0))*x+key[1]
  return Number.isFinite(value) ? value : fallback
}
export function ditherThreshold(keys:readonly Cubic[],rawTime:number) {
  return Math.min(1,Math.max(0,nativeCurveValue(keys,rawTime,0)))
}
type ColorMaterial=Material&{color:Color}
type Materials=Material|Material[]
type Copy={material:Material, level:{value:number}}
type Changes={
  shadows:Map<Mesh,{base:boolean,last:boolean}>,
  swaps:Map<Mesh,{base:Materials,result:Materials}>,
  copies:Map<Mesh,Map<Material,Copy>>
}
const live=new WeakMap<StudioModel,Changes>()
const items=(m:Materials)=>Array.isArray(m)?m:[m]
function patchMaterial(base:Material):Copy|undefined {
  const builtIn=base as Material&{isMeshBasicMaterial?:boolean,isMeshLambertMaterial?:boolean,isMeshStandardMaterial?:boolean,isMeshToonMaterial?:boolean,wireframe?:boolean}
  if (builtIn.wireframe || !(builtIn.isMeshBasicMaterial||builtIn.isMeshLambertMaterial||builtIn.isMeshStandardMaterial||builtIn.isMeshToonMaterial))return
  const material=base.clone(), level={value:0}
  const original=base.onBeforeCompile
  material.onBeforeCompile=function(shader,renderer) {
    original.call(this,shader,renderer)
    const project='#include <project_vertex>', fragment='#include <clipping_planes_fragment>'
    if(!shader.vertexShader.includes(project)||!shader.fragmentShader.includes(fragment))return
    shader.uniforms.kivotosOriginalDither=level
    shader.vertexShader='varying highp float kivotosNativeScreenY;\n'+shader.vertexShader.replace(project,project+'\nkivotosNativeScreenY = .5 + .5 * gl_Position.y / gl_Position.w;')
    shader.fragmentShader='varying highp float kivotosNativeScreenY;\nuniform highp float kivotosOriginalDither;\n'+shader.fragmentShader.replace(fragment,fragment+'\nif (fract(abs(kivotosNativeScreenY * 333.333344)) < kivotosOriginalDither) discard;')
  }
  // A clone preserves other display passes (cloth/eye alpha/skin). Do not
  // mutate the stage variant or another actor who happens to share it.
  material.customProgramCacheKey=()=>base.customProgramCacheKey()+'|kivotosSourceHorizontalLines1'
  material.userData.kivotosNativeDither=level
  return {material,level}
}
function restoreMaterial(s:Changes,mesh:Mesh) {
  const prev=s.swaps.get(mesh)
  if(prev && mesh.material===prev.result) mesh.material=prev.base
  s.swaps.delete(mesh)
}
function restoreShadows(model:StudioModel,s:Changes,mesh:Mesh) {
  const prev=s.shadows.get(mesh)
  // A cinematic may install its own renderer state at the same timeline boundary.
  if(prev && mesh.castShadow===prev.last && model.allowNativeShadowRestore())mesh.castShadow=prev.base
  s.shadows.delete(mesh)
}
export function releaseNativeRenderProperties(model:StudioModel) {
  const s=live.get(model); if(!s)return
  for(const mesh of s.swaps.keys())restoreMaterial(s,mesh)
  for(const mesh of s.shadows.keys())restoreShadows(model,s,mesh)
  for(const bySource of s.copies.values())for(const copy of bySource.values())copy.material.dispose()
  live.delete(model)
}
/** Evaluate only the ordinary source clip's original renderer, material slot and
 * shader. No global phase, guessed particle, inherited A material, or stale EX shadow. */
export function applyNativeRenderProperties(model:StudioModel,e:RenderProperties|undefined,time:number) {
  let s=live.get(model)
  if(!e){if(s)releaseNativeRenderProperties(model);return}
  if(!s){s={shadows:new Map(),swaps:new Map(),copies:new Map()};live.set(model,s)}
  const touchedShadow=new Set<Mesh>(), touchedMat=new Set<Mesh>()
  const raw=e[2][1]+(time-e[2][0])*e[2][2]
  for(const [node,name,shadows,toggles,allowed,curve,colors] of e[3]) {
    const target=model.nativeRenderers.get(node)
    if(!target || target.name!==name)continue
    const shadow=keyAt(shadows,time), enabled=keyAt(toggles,time)?.[1]
    const level=curve.length&&enabled!==0?ditherThreshold(curve,raw):0
    const rgba=colors?.map(([mat,channels])=>[mat,channels.map(keys=>nativeCurveValue(keys,raw,1))] as const)
    for(const mesh of target.meshes) {
      if(shadow){
        const isOn=!!shadow[1],prev=s.shadows.get(mesh)
        const base=!prev||mesh.castShadow!==prev.last?mesh.castShadow:prev.base
        s.shadows.set(mesh,{base,last:isOn});mesh.castShadow=isOn;touchedShadow.add(mesh)
      }
      if(level<=0 && !rgba?.length)continue
      const prev=s.swaps.get(mesh),current=mesh.material
      const base=current===prev?.result?prev.base:current
      const names=model.materialNames(mesh),slots=items(base)
      if(names.length!==slots.length)continue
      let assigned=false
      const next=slots.map((mat,i)=>{
        const info=allowed.find(v=>v[0]===names[i])
        const mask=info&&(enabled??info[1])?level:0
        const tint=rgba?.find(x=>x[0]===names[i])?.[1]
        if(!mask && !tint?.some(x=>Math.abs(x-1)>1e-6))return mat
        let cache=s.copies.get(mesh)
        if(!cache){cache=new Map();s.copies.set(mesh,cache)}
        let copy=cache.get(mat)
        if(!copy){copy=patchMaterial(mat);if(!copy)return mat;cache.set(mat,copy)}
        copy.level.value=mask
        const baseColor=(mat as ColorMaterial).color,layer=(copy.material as ColorMaterial).color
        if(baseColor && layer){layer.setRGB(baseColor.r*(tint?.[0]??1),baseColor.g*(tint?.[1]??1),baseColor.b*(tint?.[2]??1))}
        copy.material.opacity=mat.opacity*Math.min(1,Math.max(0,tint?.[3]??1))
        copy.material.userData.kivotosNativeTint=tint
        assigned=true
        return copy.material
      })
      if(!assigned)continue
      if(!prev||prev.base!==base||items(prev.result).some((m,i)=>m!==next[i])||current!==prev.result) {
        const result=Array.isArray(base)?next:next[0]
        s.swaps.set(mesh,{base,result});mesh.material=result
      }
      touchedMat.add(mesh)
    }
  }
  for(const mesh of s.swaps.keys())if(!touchedMat.has(mesh))restoreMaterial(s,mesh)
  for(const mesh of s.shadows.keys())if(!touchedShadow.has(mesh))restoreShadows(model,s,mesh)
}
