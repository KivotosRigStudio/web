import { CustomBlending, FrontSide, ImageLoader, LessEqualDepth, MeshBasicMaterial,
  OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Texture, Uint8BufferAttribute, Vector4,
  type AnimationClip, type BufferGeometry, type Material, type Mesh } from 'three'
import { loadExImage } from '../services/exAssetLoading'
import type { StudioModel } from './ModelLoader'
import { applyUnitySampler } from './ExUnityTexture'
import { keyAt } from './NativeMotionEvents'
import { nativeCurveValue } from './NativeRenderProperties'
import generated from '../data/nativeMaterialSwaps.json' with {type:'json'}

type Curve=readonly (readonly [number,number,number?,number?,number?])[]
type Switch=readonly [string,number,readonly (readonly [number,number])[],Curve,readonly Curve[],Curve]
const clips=generated.clips as unknown as Record<number,Switch>
const stepVertex=`
#include <common>
#include <skinning_pars_vertex>
#include <morphtarget_pars_vertex>
attribute float nativeSourceAlpha;
varying highp vec2 fxUv;
varying highp float fxVertexAlpha;
void main(){
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  fxUv=vec2(uv.x,1.0-uv.y);
  fxVertexAlpha=nativeSourceAlpha;
}`
// Exact ordinary non-instanced Forward program reduced only by this material's
// confirmed switches/uniforms (builder verifies original program + entire vertex order).
const stepFragment=`
uniform sampler2D originalMain;
uniform sampler2D originalMask;
uniform vec4 originalColor;
uniform float originalStep;
varying highp vec2 fxUv;
varying highp float fxVertexAlpha;
void main(){
  vec4 texel=texture2D(originalMain,fxUv);
  float gate=step(originalStep,texture2D(originalMask,fxUv).r);
  float a=texel.a*gate;
  // One / OneMinusSrcAlpha: the source premultiplies RGB by its texture alpha;
  // per-vertex alpha & _Color.a affect output alpha, not RGB. Never use an opacity fade instead.
  gl_FragColor=vec4(texel.rgb*originalColor.rgb*a,clamp(fxVertexAlpha*originalColor.a*a,0.,1.));
  #include <colorspace_fragment>
}`
export function nativeMaterialState(actor:string, clip:Pick<AnimationClip,'name'|'duration'>|undefined,ordinal:number,time:number){
  if(actor!==generated.actor || !clip || ordinal<0)return
  const e=clips[ordinal]
  if(!e || clip.name!==e[0] || Math.abs(clip.duration-e[1])>=.001)return
  const mode=keyAt(e[2],time)?.[1]??0
  return {mode,enabled:nativeCurveValue(e[5],time,1)>1e-6,step:nativeCurveValue(e[3],time,.043),
    color:e[4].map(k=>nativeCurveValue(k,time,1))}
}
type Mats=Material|Material[]
type SlotFx={mesh:Mesh,base?:Mats,result?:Mats,saved?:BufferGeometry,mapped?:BufferGeometry,
  geometries:Map<BufferGeometry,BufferGeometry>,shader:ShaderMaterial,missing:MeshBasicMaterial,tex:Texture[]}
const state=new WeakMap<StudioModel,SlotFx>()
function original(f:SlotFx) {
  if(f.base && f.mesh.material===f.result)f.mesh.material=f.base
  if(f.saved && f.mesh.geometry===f.mapped)f.mesh.geometry=f.saved
  f.base=f.result=f.saved=f.mapped=undefined
}
export function releaseNativeMaterialSwap(model:StudioModel){
  const f=state.get(model);if(!f)return
  original(f);f.shader.dispose();f.missing.dispose()
  for(const a of f.geometries.values())a.dispose()
  for(const a of f.tex)a.dispose()
  state.delete(model)
}
export async function prepareNativeMaterialSwap(model:StudioModel, source:string|File|ArrayBuffer,signal?:AbortSignal){
  // Do not request the two textures on app startup, EX models, or ordinary actors other than Mina.
  if(typeof source!=='string' || !/\/Mina\.glb(?:[?#].*)?$/i.test(source))return
  const m=model.nativeRenderers.get(generated.node)
  if(m?.name!==generated.renderer || m.meshes.length!==1)return
  const mesh=m.meshes[0]
  if(mesh.geometry.getAttribute('position').count!==generated.vertexCount || model.materialNames(mesh)[0]!==generated.material ||
     ![0,8].every(i=>nativeMaterialState(generated.actor,model.animations[i],i,0)))return
  const base=(import.meta.env?.BASE_URL??'./')+'native-fx/'
  const images=await Promise.all([generated.images.main,generated.images.mask].map(x=>loadExImage(new ImageLoader(),base+x.file,signal)))
  signal?.throwIfAborted()
  const tex=images.map(image=>new Texture(image))
  try{
    await Promise.all(tex.map(t=>{t.flipY=true;return applyUnitySampler(t,{srgb:true,wrapU:1,wrapV:1,filter:1,mipCount:1,aniso:1},base,signal)}))
    signal?.throwIfAborted()
    const shader=new ShaderMaterial({name:'CH0138_SkillProp_Cafe_Reaction',vertexShader:stepVertex,fragmentShader:stepFragment,
      uniforms:{originalMain:{value:tex[0]},originalMask:{value:tex[1]},originalColor:{value:new Vector4(1,1,1,1)},originalStep:{value:.043}},
      side:FrontSide,depthFunc:LessEqualDepth,depthTest:true,depthWrite:false,transparent:true,toneMapped:false,
      blending:CustomBlending,blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor,blendSrcAlpha:OneFactor,blendDstAlpha:OneMinusSrcAlphaFactor})
    const missing=new MeshBasicMaterial({name:'Empty original material slot',visible:false})
    const prev=state.get(model);if(prev)releaseNativeMaterialSwap(model)
    state.set(model,{mesh,geometries:new Map(),shader,missing,tex})
  }catch(error){for(const t of tex)t.dispose();throw error}
}
export function applyNativeMaterialSwap(model:StudioModel,actor:string,clip:AnimationClip|undefined,ordinal:number,time:number){
  const f=state.get(model);if(!f)return
  const v=nativeMaterialState(actor,clip,ordinal,time)
  if(!v || v.enabled&&v.mode===0){original(f);return}
  if(f.mesh.material!==f.result)f.base=f.mesh.material
  const empty=!v.enabled||v.mode===2
  if(empty) {
    if(f.saved && f.mesh.geometry===f.mapped)f.mesh.geometry=f.saved
    f.mapped=f.saved=undefined;f.result=f.mesh.material=f.missing
    return
  }
  if(!f.mapped || f.mesh.geometry!==f.mapped){
    const source=f.mesh.geometry
    if(source.getAttribute('position').count!==generated.vertexCount){original(f);return}
    let copy=f.geometries.get(source)
    if(!copy){copy=source.clone();const alpha=new Uint8Array(generated.vertexCount).fill(255)
      for(const i of generated.halfAlpha)alpha[i]=128
      copy.setAttribute('nativeSourceAlpha',new Uint8BufferAttribute(alpha,1,true));f.geometries.set(source,copy)}
    f.saved=source;f.mapped=copy
  }
  f.mesh.geometry=f.mapped
  f.shader.uniforms.originalStep.value=v.step
  f.shader.uniforms.originalColor.value.fromArray(v.color)
  f.shader.uniformsNeedUpdate=true
  f.result=f.mesh.material=f.shader
}
