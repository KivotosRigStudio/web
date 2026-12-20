import {
  BufferGeometry, CustomBlending, Float32BufferAttribute, FrontSide, Group, ImageLoader,
  LessEqualDepth, Mesh, OneMinusSrcAlphaFactor, ShaderMaterial, SrcAlphaFactor, Texture,
  Vector3, type AnimationClip, type Object3D,
} from 'three'
import {loadExImage} from '../services/exAssetLoading'
import {applyUnitySampler} from './ExUnityTexture'
import type {StudioModel} from './ModelLoader'
import data from '../data/nativeRigidEffect.json' with {type:'json'}

// The original instance has no animator, ParticleSystem or timer: three active, static
// MeshRenderer children. Reconstruct the bounded action's state (including a backward seek),
// not global instantiate/stop side effects. No VFX from a different EX cut is substituted.
export function rigidFxActive(actor:string,clip:Pick<AnimationClip,'name'|'duration'>|undefined,ordinal:number,time:number) {
  return actor===data.actor && ordinal===data.ordinal && clip?.name===data.name &&
    Math.abs(clip.duration-data.seconds)<.001 && time>=data.at && time<=clip.duration+1e-6
}

const vertex=`
varying highp vec2 sourceUv;
void main(){
  sourceUv=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const fragment=`
uniform sampler2D sourceTexture;
uniform vec3 sourceColor;
varying highp vec2 sourceUv;
void main(){
  vec4 texel=texture2D(sourceTexture,sourceUv);
  // Forward (non-instanced); this source has no COLOR0 stream (Unity's default white),
  // no custom UV offset, _Multiply and _RGBRGBA are 1; it does not multiply _Color.a.
  gl_FragColor=vec4(texel.rgb*sourceColor,clamp(texel.a,0.,1.));
  #include <colorspace_fragment>
}`
interface RecordFx {group:Group;anchor:Object3D;dest:WeakMap<StudioModel,Object3D|null>;texture:Texture;material:ShaderMaterial}
const resources=new WeakMap<StudioModel,RecordFx>()
export const nativeRigidGroup = (driver:StudioModel) => resources.get(driver)?.group

export function releaseNativeRigidFx(model:StudioModel){
  const r=resources.get(model)
  if(!r)return
  r.group.removeFromParent()
  for(const item of r.group.children)if(item instanceof Mesh)item.geometry.dispose()
  r.material.dispose();r.texture.dispose();resources.delete(model)
}
export async function prepareNativeRigidFx(model:StudioModel,source:string|File|ArrayBuffer,
  nodeIndex:(node:Object3D)=>number|undefined,signal?:AbortSignal){
  if(typeof source!=='string'||! /\/Mine\.glb(?:[?#].*)?$/i.test(source) ||
     !rigidFxActive(data.actor,model.animations[data.ordinal],data.ordinal,1))return
  const anchor=Array.from(model.rest.keys()).find(o=>nodeIndex(o)===data.node && o.name===data.anchor)
  if(!anchor)return
  const base=(import.meta.env?.BASE_URL??'./')+'native-fx/'
  const image=await loadExImage(new ImageLoader(),base+data.texture.file,signal)
  signal?.throwIfAborted()
  const texture=new Texture(image)
  try{
    texture.flipY=true // geometry carries unflipped original Unity uv0.
    await applyUnitySampler(texture,{srgb:true,wrapU:1,wrapV:1,filter:1,mipCount:1,aniso:1},base,signal)
    signal?.throwIfAborted()
    const material=new ShaderMaterial({name:'FX_MAT_Img_Stone_04',vertexShader:vertex,fragmentShader:fragment,
      uniforms:{sourceColor:{value:new Vector3().fromArray(data.color)},sourceTexture:{value:texture}},
      side:FrontSide,depthFunc:LessEqualDepth,depthWrite:false,depthTest:true,transparent:true,toneMapped:false,
      blending:CustomBlending,blendSrc:SrcAlphaFactor,blendDst:OneMinusSrcAlphaFactor,
      blendSrcAlpha:SrcAlphaFactor,blendDstAlpha:OneMinusSrcAlphaFactor})
    const group=new Group();group.name=data.root;group.userData.originalFxPrefab=data.prefab
    for(const spec of data.meshes){
      const g=new BufferGeometry()
      g.setAttribute('position',new Float32BufferAttribute(spec.position,3))
      g.setAttribute('uv',new Float32BufferAttribute(spec.uv,2));g.setIndex(spec.index);g.computeBoundingSphere()
      const m=new Mesh(g,material);m.name=spec.name;m.castShadow=false;m.receiveShadow=true // Source flag; its unlit Forward has no shadow sample.
      m.userData.originalFxRenderer=spec.renderer;group.add(m)
    }
    releaseNativeRigidFx(model);resources.set(model,{group,anchor,dest:new WeakMap(),texture,material})
  } catch(e){texture.dispose();throw e}
}
export function applyNativeRigidFx(driver:StudioModel,actor:StudioModel,sourceActor:string,clip:AnimationClip|undefined,ordinal:number,time:number){
  const r=resources.get(driver);if(!r)return
  if(!rigidFxActive(sourceActor,clip,ordinal,time)){r.group.removeFromParent();return}
  let anchor:Object3D|null|undefined=r.anchor
  if(actor!==driver){
    anchor=r.dest.get(actor)
    if(anchor===undefined){
      // This event targets the character's bone_root, not the center of the viewport.
      // Source ID was checked on the driver; a swap must have one unambiguous homolog
      // on the actor actually shown. Do not attach to the hidden driver or to the scene.
      const candidates=Array.from(actor.rest.keys()).filter(o=>o.name===data.anchor)
      anchor=candidates.length===1?candidates[0]:null;r.dest.set(actor,anchor)
    }
  }
  if(!anchor){r.group.removeFromParent();return}
  if(r.group.parent!==anchor)anchor.add(r.group)
}
