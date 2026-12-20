import {
  GLSL3, Matrix3, Matrix4, RawShaderMaterial, SkinnedMesh, Sphere, Vector2, Vector3, Vector4,
  type BufferGeometry, type Mesh, type Object3D, type ShaderMaterial, type Texture,
} from 'three'
import {borrowedScleraShader} from '../ExCharacterMaterial'
import {adaptGLES, variant, type Profile, type State} from './program'
import {materialState,materialValues, type RenderResources,type Uniforms} from './library'
import {reflectX, selectLights, type SceneLighting} from './lighting'

export interface RendererSlot {
  object: Mesh
  material: number
  renderer: number
  slot?: number
  geometry?: BufferGeometry
  root?: Object3D
  rootBind?: Matrix4
  layer?: number
  renderingLayer?: number
  cast?: boolean
  shadowsOnly?: boolean
  receive?: boolean
  glb?: boolean
  exFace?: boolean
  particles?: boolean
  baked?: boolean
  encodedTint?:boolean
  native?:RawShaderMaterial
  nativeWorld?:Matrix4
  track?:number
  grab?:boolean
  sort?: number
  fudge?: number
  lightmap?: number
  st?: number[]
  keywords?: string[]
  keywordSwitch?:{name:string;enabled:()=>boolean}
  castEnabled?:()=>boolean
  properties?: Record<string,number|number[]|Texture>
  update?: (uniforms: Uniforms, seconds:number)=>void
}

export function keywords(slot:RendererSlot,material:Profile,lighting:SceneLighting) {
  if(slot.native && slot.keywords) return slot.keywords
  const keys=[...(slot.keywords??material.keywords),'_ADDITIONAL_LIGHTS','_MAIN_LIGHT_SHADOWS','EVALUATE_SH_VERTEX']
  // MX/E-Standard has no combined variant. The two cockpit materials have no prefab lightmap input.
  if(material.shader===4022855&&keys.includes('_BAKED_PREFAB')&&keys.includes('_DYNAMIC_LIGHTS')&&!material.maps._PrefabLightmapTex)
    keys.splice(keys.indexOf('_BAKED_PREFAB'),1)
  // MX/E-VertexAnimation compiles dynamic lighting and scene lightmaps as mutually exclusive variants.
  const dynamicVertex=material.shader===2158716&&keys.includes('_DYNAMIC_LIGHTS')
  if (slot.lightmap && !dynamicVertex && !keys.includes('_BAKED_PREFAB')) keys.push('LIGHTMAP_ON')
  if (lighting.fog) keys.push(lighting.fogMode===1?'FOG_LINEAR':lighting.fogMode===2?'FOG_EXP':'FOG_EXP2')
  return keys
}

function applyValues(u:Uniforms, props:RendererSlot['properties']) {
  for(const [k,v] of Object.entries(props??{})) u[k]={value:v}
  for(const uniform of Object.values(u)) {
    const v=uniform.value
    if(Array.isArray(v)&&v.length===4) uniform.value=new Vector4().fromArray(v)
  }
}

// R98 uses Unity UVs. The studio's original GLB face uses glTF UVs, while
// material variants use Unity UVs. Only the borrowed sampler needs conversion.
function bindCutinFace(stages:ReturnType<typeof adaptGLES>, u:Uniforms, slot:RendererSlot) {
  stages.vertexShader=stages.vertexShader.replace('in vec3 position, normal;', 'out highp float exEyeX;\nin vec3 position, normal;')
    .replace('void main(){','void main(){\nexEyeX = position.x;')
  stages.fragmentShader=stages.fragmentShader
    .replace(/\btexture\(_MainTex,\s*(\w+\.xy),/g,'exSampleEye(_MainTex, exFlipEyeY ? vec2($1.x, 1.0 - $1.y) : $1,')
    .replace(/(?=void (?:r98Fragment|main)\(\))/,'uniform bool exFlipEyeY;\n'+borrowedScleraShader.replace('varying highp','in highp')+'\n')
  const eyes=u._MainTex.value, mouth=u._MouthTileTex?.value, tile=u._MouthTileTex_ST?.value
  Object.assign(u,{
    exActorEyes:{value:eyes},exBorrowedEyes:{value:false},exFlipEyeY:{value:false},
    exLiftBorrowedSclera:{value:false},exRemapIris:{value:false},
    exActorIris:{value:[new Vector4(),new Vector4()]},exDonorIris:{value:[new Vector4(),new Vector4()]},
  })
  return ()=>{
    const materials=slot.object.material
    const ref=((Array.isArray(materials)?materials[slot.slot??0]:materials) as ShaderMaterial)?.uniforms
    const borrowed=!!ref?.exBorrowedEyes?.value
    u.exBorrowedEyes.value=borrowed
    u.exFlipEyeY.value=borrowed && !ref.exEyeUnityUV?.value
    u._MainTex.value=borrowed?ref._MainTex.value:eyes
    u.exActorEyes.value=borrowed?ref.exActorEyes.value:eyes
    if(borrowed) {
      for(const key of ['exLiftBorrowedSclera','exRemapIris','exActorIris','exDonorIris']) u[key].value=ref[key].value
    }
    if(u._MouthTileTex) u._MouthTileTex.value=ref?._MouthTileTex?.value??mouth
    if(u._MouthTileTex_ST) u._MouthTileTex_ST.value=ref?._MouthTileTex_ST?.value??tile
  }
}

export async function preparePass(resources:RenderResources,slot:RendererSlot,pass:State,globals:Uniforms,light:SceneLighting) {
  const profile=resources.data.materials[slot.material]
  const shader=resources.data.shaders[profile.shader]
  const active=keywords(slot,profile,light)
  const choice=variant(shader,pass,active)
  if (!choice) throw Error('No GLES variant for '+profile.name+' / '+pass.name+' / '+active.join(' '))
  const code=(await resources.program(shader.id))[choice.blob]
  const obj=slot.object,geo=slot.geometry??obj.geometry
  const morph=geo.morphAttributes
  const debug=!slot.native && pass.kind==='forward'&&!!code.match(/\bout (?:\w+ )?vec4 SV_\w+;/)
  const stages=adaptGLES(code,{native:!!slot.native,skinned:obj instanceof SkinnedMesh, glb:slot.glb, particles:slot.particles,baked:slot.baked,encodedTint:slot.encodedTint,debug,
    morph:morph.position?.length ? {count:morph.position.length,stride:morph.color?3:morph.normal?2:1,normal:!!morph.normal}:undefined})
  const u=materialValues(shader,profile)
  applyValues(u,slot.properties)
  Object.assign(u,globals)
  const mapNames = new Set(Array.from(code.matchAll(/sampler2D\s+([\w]+)\s*;/g),m=>m[1]))
  await Promise.all([...mapNames].map(async k=>{
    if (globals[k] || slot.properties?.[k] || slot.native?.uniforms[k] || k==='_MainLightShadowmapTexture') return
    const tid=k==='unity_Lightmap'?slot.lightmap:profile.maps[k]
    u[k]={value:tid ? await resources.image(tid) : resources.constant(String(shader.defaults[k]?.value??'white'))}
  }))
  const syncFace=slot.exFace && pass.kind==='forward' && shader.name==='MX/C-EyesMouth' && u._MainTex
    ? bindCutinFace(stages,u,slot) : undefined
  const maskBits=new Uint32Array([slot.renderingLayer??1,0,0,0])
  const toWorld=new Matrix4(), inverse=new Matrix4(), fromMesh=new Matrix4()
  const nativeWorld=new Matrix4(),nativeInverse=new Matrix4(),normal=new Matrix3()
  const bounds=new Sphere()
  if(light.lights && !geo.boundingSphere) geo.computeBoundingSphere()
  Object.assign(u,{
    hlslcc_mtx4x4unity_ObjectToWorld:{value:new Float32Array(16)},
    hlslcc_mtx4x4unity_WorldToObject:{value:new Float32Array(16)},
    r98MeshToObject:{value:fromMesh},r98NormalToObject:{value:normal},
    unity_WorldTransformParams:{value:new Vector4(0,0,0,1)},
    unity_RenderingLayer:{value:new Float32Array(maskBits.buffer)},
    unity_LightData:{value:new Vector4(0,0,1,0)},unity_LightIndices:{value:new Float32Array(8)},
    unity_LightmapST:{value:slot.st??[1,1,0,0]},
  })
  if (debug) {
    const diffuse=['_MainTex','_BaseMap','_Tex_Main','_Texture','_Main_TexRGBA','_Tex_MainRGB'].find(k=>u[k]?.value?.isTexture)
    const baked=choice.keywords.includes('_BAKED_PREFAB')
    Object.assign(u,{
      rrWorldNormal:{value:new Matrix3()},rrView:{value:0},
      rrTexture:{value:diffuse?u[diffuse].value:resources.constant('white')},
      rrTexST:diffuse&&u[diffuse+'_ST']||{value:[1,1,0,0]},
      rrLightmap:u[baked?'_PrefabLightmapTex':'unity_Lightmap']??{value:resources.constant('black')},
      rrLightST:u[baked?'_PrefabLightmapTex_ST':'unity_LightmapST']??{value:[1,1,0,0]},
      rrMaterial:{value:new Vector3((profile.id&255)/255,(profile.id>>8&255)/255,(profile.id>>16&255)/255)},
    })
  }
  const material=new RawShaderMaterial({...materialState(pass),...stages,glslVersion:GLSL3,uniforms:u,
    name:shader.name+' / '+profile.name+' / '+pass.name})
  if(pass.kind==='caster') {
    // ShadowUtils.RenderShadowSlice sets constant and slope bias in addition to ApplyShadowBias.
    material.polygonOffset=true
    material.polygonOffsetUnits+=1
    material.polygonOffsetFactor+=2.5
  }
  material.defaultAttributeValues={color:[1,1,1],uv:[0,0],uv1:[0,0],...{
    uv2:[0,0],uv3:[0,0],normal:[0,0,0],tangent:[0,0,0,1],custom0:[0,0,0,0],custom1:[0,0,0,0],particleColor:[1,1,1,1]}}
  material.userData={renderer:slot.renderer,slot:slot.slot??0,material:profile.id,shader:shader.id,sub:pass.sub,pass:pass.index,
    kind:pass.kind,queue:pass.queue,blob:choice.blob,source:choice.source,keywords:choice.keywords}
  if(slot.baked){
    Object.assign(material.defaultAttributeValues,{uv:[0,0,0,0],uv1:[0,0,0,0],uv2:[0,0,0,0],uv3:[0,0,0,0]})
    material.userData.track=slot.track
  }
  if(pass.kind==='grab'){
    u._GrabPassTexture={value:null}
    u.resolution={value:new Vector2()}
    material.depthTest=material.depthWrite=false
  }
  if(slot.native) {
    // NativeExGeometry has already sampled the particle streams. Keep the player's per-draw
    // matrices, property block and animated texture bindings, with this frame's camera buffers.
    for(const [k,entry] of Object.entries(slot.native.uniforms)){
      if(k.startsWith('_MainLightShadow') || k==='hlslcc_zcmp_MainLightShadowmapTexture') continue
      if(pass.kind==='caster' && (globals[k] || k==='hlslcc_mtx4x4unity_ObjectToWorld' || k==='hlslcc_mtx4x4unity_WorldToObject')) continue
      if(!['_CameraDepthTexture','_CameraOpaqueTexture','_GrabPassTexture','_ScaledScreenParams'].includes(k)) u[k]=entry
    }
    u.hlslcc_mtx4x4_MainLightWorldToShadow=globals.r98NativeShadow
    if(pass.kind==='caster'){
      // The recorded vertices are in donor space. The light VP already reflects world X.
      material.onBeforeRender=()=>{
        nativeWorld.multiplyMatrices(reflectX,slot.nativeWorld??obj.matrixWorld)
        u.hlslcc_mtx4x4unity_ObjectToWorld.value.set(nativeWorld.elements)
        u.hlslcc_mtx4x4unity_WorldToObject.value.set(nativeInverse.copy(nativeWorld).invert().elements)
      }
    } else if(u.exFragmentObjectToWorld){
      material.fragmentShader=material.fragmentShader
        .replaceAll('hlslcc_mtx4x4unity_ObjectToWorld','exFragmentObjectToWorld')
        .replaceAll('hlslcc_mtx4x4unity_WorldToObject','exFragmentWorldToObject')
    }
    material.defaultAttributeValues=slot.native.defaultAttributeValues
    material.userData.native=true
    material.userData.track=slot.track
    return material
  }
  material.onBeforeRender=renderer=>{
    if(slot.root) {
      toWorld.copy(slot.root.matrixWorld)
      if(slot.rootBind) toWorld.multiply(slot.rootBind)
      if(Math.abs(toWorld.determinant())<1e-12) toWorld.copy(obj.matrixWorld)
    } else toWorld.copy(obj.matrixWorld)
    inverse.copy(toWorld).invert()
    if(slot.root) fromMesh.multiplyMatrices(inverse,obj.matrixWorld)
    normal.getNormalMatrix(fromMesh)
    nativeWorld.multiplyMatrices(reflectX,toWorld).multiply(reflectX)
    nativeInverse.multiplyMatrices(reflectX,inverse).multiply(reflectX)
    u.hlslcc_mtx4x4unity_ObjectToWorld.value.set(nativeWorld.elements)
    u.hlslcc_mtx4x4unity_WorldToObject.value.set(nativeInverse.elements)
    u.unity_WorldTransformParams.value.w=nativeWorld.determinant()<0?-1:1
    if (debug) u.rrWorldNormal.value.getNormalMatrix(nativeWorld)
    if (light.lights){
      bounds.copy(geo.boundingSphere!).applyMatrix4(obj.matrixWorld)
      selectLights(u,light.lights,bounds.center,bounds.radius,slot.layer??0)
    }
    slot.update?.(u,globals._Time.value.y)
    syncFace?.()
    const mask=pass.state.colMask
    if(mask!==0 && mask!==15) {
      renderer.state.buffers.color.setMask(true)
      renderer.getContext().colorMask(!!(mask&8),!!(mask&4),!!(mask&2),!!(mask&1))
    }
  }
  return material
}
