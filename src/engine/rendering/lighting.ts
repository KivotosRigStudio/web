import {Matrix4, Vector3, Vector4, type CubeTexture, type OrthographicCamera, type PerspectiveCamera} from 'three'
import {linear, type Uniforms} from './library'

export interface SceneLighting {
  direction:number[]
  characterDirection?:number[]
  color:number[]
  intensity:number
  override?:number[]
  sh:number[]
  subtractive:number[]
  fog:boolean
  fogMode:number
  fogColor:number[]
  fogStart:number
  fogEnd:number
  density:number
  sky?:number
  reflection?:{texture:CubeTexture;decode:number[]}
  shadow:{distance:number; size:number; strength:number; soft:boolean; bias:number; normalBias:number; near:number; mask:number; quality:number}
  lights?:LocalLight[]
}
export interface LocalLight {
  position:number[]
  linearColor:number[]
  range:number
  direction?:number[]
  outer?:number
  inner?:number
  mask?:number
}
export const reflectX = new Matrix4().makeScale(-1,1,1)

export function colorTones(color: number[]) {
  const hi=Math.max(...color), lo=Math.min(...color), d=Math.max(hi,.0001)
  const k=Math.max(0,Math.min(1,.88*(hi-lo)/d))
  return {
    _MxCharLightTone:{value:color.map(v=>.25+.75*v/d)},
    _MxCharShadowTone:{value:color.map(v=>1+k*(.5*v/d-1))},
    _MxCharLightData:{value:[.85*hi+.15,(hi+lo)/2,0,0]},
  }
}

export function updateSun(u:Uniforms,l:SceneLighting){
  const direction:Vector3=u._LightDirection.value
  direction.fromArray(l.direction).normalize()
  u._MainLightPosition.value.set(direction.x,direction.y,direction.z,0)
  u._MxCharLightDir.value.fromArray(l.characterDirection??l.direction).normalize()
  const main=l.color.slice(0,3).map(c=>linear(c)*l.intensity)
  u._MainLightColor.value=[...main,1]
  for(const [k,v] of Object.entries(colorTones(l.override??main))) u[k].value=v.value
}

// Coefficients are stored in RGB order, nine real SH bases per channel.
// Vertex inputs have already been reflected to Unity space.
export function sceneUniforms(l:SceneLighting):Uniforms {
  const main=l.color.slice(0,3).map(c=>linear(c)*l.intensity)
  const dir=new Vector3().fromArray(l.direction).normalize()
  const span=l.fogEnd-l.fogStart
  const globals:Uniforms={
    ...colorTones(l.override?.slice(0,3)??main),
    _MainLightPosition:{value:new Vector4(dir.x,dir.y,dir.z,0)},_MainLightColor:{value:[...main,1]},
    _MxCharLightDir:{value:new Vector3().fromArray(l.characterDirection??l.direction).normalize()},
    _LightDirection:{value:dir},_ShadowBias:{value:new Vector4()},
    _SubtractiveShadowColor:{value:l.subtractive.map((v,i)=>i===3?v:linear(v))},
    _ShadowCoordModifier:{value:new Vector4(0,0,0,0)},
    _MainLightShadowParams:{value:new Vector4(0,0,0,0)},
    _MainLightShadowOffset0:{value:new Vector4()}, _MainLightShadowOffset1:{value:new Vector4()},
    _MainLightShadowmapSize:{value:new Vector4()},
    hlslcc_mtx4x4_MainLightWorldToShadow:{value:new Float32Array(80)},
    r98NativeShadow:{value:new Float32Array(80)},
    unity_FogParams:{value:[l.density/Math.sqrt(Math.LN2),l.density/Math.LN2,-1/span,l.fogEnd/span]},
    unity_FogColor:{value:l.fogColor.map((v,i)=>i===3?v:linear(v))},
    _AdditionalLightsCount:{value:new Vector4(0,0,0,0)},
    _AdditionalLightsPosition:{value:new Float32Array(128)},_AdditionalLightsColor:{value:new Float32Array(128)},
    _AdditionalLightsAttenuation:{value:new Float32Array(128)},_AdditionalLightsSpotDir:{value:new Float32Array(128)},
    _Time:{value:new Vector4()},_SinTime:{value:new Vector4()},_CosTime:{value:new Vector4()},
    _TimeParameters:{value:new Vector4()},_WorldSpaceCameraPos:{value:new Vector3()},
    _ProjectionParams:{value:new Vector4()},_ZBufferParams:{value:new Vector4()},
    _ScreenParams:{value:new Vector4()},_GlobalMipBias:{value:[0,1]},_RTHandleScale:{value:[1,1,1,1]},
    unity_OrthoParams:{value:new Vector4(0,0,0,0)},
    _CameraDepthTexture:{value:null},_CameraOpaqueTexture:{value:null},_GrabPassTexture:{value:null},
    unity_SpecCube0:{value:l.reflection?.texture??null},unity_SpecCube0_HDR:{value:l.reflection?.decode??[1,1,0,0]},
    hlslcc_zcmp_MainLightShadowmapTexture:{value:null},
    hlslcc_mtx4x4unity_MatrixVP:{value:new Float32Array(16)},hlslcc_mtx4x4unity_MatrixV:{value:new Float32Array(16)},
    hlslcc_mtx4x4unity_MatrixInvV:{value:new Float32Array(16)},hlslcc_mtx4x4glstate_matrix_projection:{value:new Float32Array(16)},
  }
  globals._ScaledScreenParams=globals._ScreenParams
  for(let c=0;c<3;c++){
    const a=l.sh.slice(c*9,c*9+9)
    globals['unity_SHA'+'rgb'[c]]={value:[a[3],a[1],a[2],a[0]-a[6]]}
    globals['unity_SHB'+'rgb'[c]]={value:[a[4],a[5],3*a[6],a[7]]}
  }
  globals.unity_SHC={value:[l.sh[8],l.sh[17],l.sh[26],1]}
  return globals
}

export function localLights(u:Uniforms, lights:LocalLight[]) {
  const count=Math.min(32,lights.length)
  u._AdditionalLightsCount.value.x=count
  for(let i=0;i<count;i++){
    const l=lights[i], shadowIndex=i*4
    const outer=Math.cos((l.outer??0)*Math.PI/360)
    const inner=Math.cos((l.inner??0)*Math.PI/360)
    const scale=l.direction ? 1/Math.max(inner-outer,.001) : 0
    u._AdditionalLightsPosition.value.set([...l.position,1],shadowIndex)
    u._AdditionalLightsColor.value.set([...l.linearColor,1],shadowIndex)
    u._AdditionalLightsAttenuation.value.set([1/(l.range*l.range),1/(1-.8*.8),scale,l.direction?-outer*scale:1],shadowIndex)
    u._AdditionalLightsSpotDir.value.set([...(l.direction??[0,0,1]),0],shadowIndex)
  }
}

export function selectLights(u:Uniforms, lights:LocalLight[], center:Vector3,radius:number,layer:number) {
  const indices:Float32Array=u.unity_LightIndices.value
  let n=0
  for(let i=0;i<Math.min(32,lights.length)&&n<4;i++){
    const l=lights[i],q=l.position
    if(l.mask!==undefined && !(l.mask & 1<<layer)) continue
    if((q[0]+center.x)**2+(q[1]-center.y)**2+(q[2]-center.z)**2<=(l.range+radius)**2) indices[n++]=i
  }
  u.unity_LightData.value.y=n
}

const view=new Matrix4()
const vp=new Matrix4()

export function setFrame(u:Uniforms, camera:PerspectiveCamera|OrthographicCamera, w:number,h:number,t:number) {
  const {near:n,far:f} = camera
  camera.updateMatrixWorld()
  view.multiplyMatrices(camera.matrixWorldInverse,reflectX)
  vp.multiplyMatrices(camera.projectionMatrix,view)
  u.hlslcc_mtx4x4unity_MatrixVP.value.set(vp.elements)
  u.hlslcc_mtx4x4unity_MatrixV.value.set(view.elements)
  u.hlslcc_mtx4x4unity_MatrixInvV.value.set(view.invert().elements)
  u.hlslcc_mtx4x4glstate_matrix_projection.value.set(camera.projectionMatrix.elements)
  u._WorldSpaceCameraPos.value.setFromMatrixPosition(camera.matrixWorld).x*=-1
  u._ScreenParams.value.set(w,h,1+1/w,1+1/h)
  u._ProjectionParams.value.set(1,n,f,1/f)
  u._ZBufferParams.value.set(1-f/n,f/n,1/f-1/n,1/n)
  if('isOrthographicCamera' in camera)
    u.unity_OrthoParams.value.set(camera.right-camera.left,camera.top-camera.bottom,0,1)
  else u.unity_OrthoParams.value.set(0,0,0,0)
  u._Time.value.set(t/20,t,2*t,3*t)
  u._TimeParameters.value.set(t,Math.sin(t),Math.cos(t),0)
  u._SinTime.value.set(Math.sin(t/8),Math.sin(t/4),Math.sin(t/2),Math.sin(t))
  u._CosTime.value.set(Math.cos(t/8),Math.cos(t/4),Math.cos(t/2),Math.cos(t))
}
