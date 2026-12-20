import { fetchRuntime } from '../../services/webRuntime'
import {
  ClampToEdgeWrapping, DataTexture, FloatType, LinearFilter, NoColorSpace, RedFormat, SRGBColorSpace, Texture,
  type IUniform, type MaterialParameters, type StencilFunc, type StencilOp, type WebGLRenderer,
} from 'three'
import {unityPassState} from '../ExPassState'
import {applyUnitySampler,type UnityTextureSampler} from '../ExUnityTexture'
import type {Profile,Shader,State} from './program'

export interface ImageAsset extends UnityTextureSampler {
  id: number
  name: string
  file?: string
  raw?: string
  width:number
  height:number
  mips?: string[]
  format: string
  mipBias: number
  unsupported?: string
}
export interface Library {
  cafe?:{override:number;batch:number;self:number;tags:string[]}
  shaders: Record<number,Shader>
  materials: Record<number,Profile>
  textures: Record<number,ImageAsset>
}
export type Uniforms = Record<string,IUniform>

export async function readAsset<T>(path: string): Promise<T> {
  const response = await fetchRuntime(path)
  if (!response.ok) throw Error(path+' HTTP '+response.status)
  return response.json()
}

export function linear(c: number) {
  return c<=.04045 ? c/12.92 : c>1 ? c**2.2 : ((c+.055)/1.055)**2.4
}

export function materialValues(shader: Shader, profile: Profile) {
  const result: Uniforms = {}
  for (const [name,prop] of Object.entries(shader.defaults)) {
    if (prop.kind===4) {
      result[name+'_ST']={value:profile.values[name+'_ST'] ?? [1,1,0,0]}
      continue
    }
    let value = profile.values[name] ?? prop.value
    if (Array.isArray(value)) {
      value=value.map(Number)
      if (prop.kind===0 && !(prop.flags&16)) value=[...value.slice(0,3).map(linear),value[3]]
    } else if (prop.flags&32) value=linear(Number(value))
    result[name]={value}
  }
  for (const [k,value] of Object.entries(profile.values)) result[k]??={value}
  return result
}

export function materialState(pass: State): MaterialParameters {
  const s=pass.state
  const params=unityPassState({renderQueue:pass.queue, cull:s.culling,depthWrite:!!s.zWrite,depthTest:s.zTest,
    sourceBlend:s.srcBlend,destBlend:s.destBlend,sourceBlendAlpha:s.srcBlendAlpha,destBlendAlpha:s.destBlendAlpha,
    blendOp:s.blendOp,blendOpAlpha:s.blendOpAlpha})
  const stencilOps=[7680,0,7681,7682,7683,5386,34055,34056]
  const stencilFuncs=[519,512,513,514,515,516,517,518,519]
  return {...params, toneMapped:false, colorWrite:s.colMask!==0,alphaToCoverage:!!s.alphaToMask,
    polygonOffset:!!(s.offsetFactor||s.offsetUnits),polygonOffsetFactor:s.offsetFactor,polygonOffsetUnits:s.offsetUnits,
    stencilWrite:(s.stencilOp_comp!==8 && s.stencilOp_comp!==0) || !!(s.stencilOp_pass||s.stencilOp_fail||s.stencilOp_zFail),
    stencilWriteMask:s.stencilWriteMask,stencilRef:s.stencilRef,stencilFuncMask:s.stencilReadMask,
    stencilFunc:stencilFuncs[s.stencilOp_comp] as StencilFunc, stencilZPass:stencilOps[s.stencilOp_pass] as StencilOp,
    stencilFail:stencilOps[s.stencilOp_fail] as StencilOp,stencilZFail:stencilOps[s.stencilOp_zFail] as StencilOp}
}

async function bitmap(path:string) {
  const response=await fetchRuntime(path)
  if(!response.ok) throw Error(path+' HTTP '+response.status)
  return createImageBitmap(await response.blob(),{imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none'})
}

// Resources belong to one loaded stage. Values and property blocks belong to one draw.
export class RenderResources {
  private programs = new Map<number,Promise<Record<number,string>>>()
  private images = new Map<number,Promise<Texture>>()
  private textures = new Set<Texture>()
  private constants = new Map<string,Texture>()
  constructor(readonly data:Library, private readonly renderer:WebGLRenderer,
    readonly base='/render-data/', readonly imagesBase='/r98/'){}

  program(sid:number) {
    let codes=this.programs.get(sid)
    if (!codes) {
      codes=readAsset<Record<number,string>>(this.base+'programs/'+sid+'.json')
      this.programs.set(sid,codes)
    }
    return codes
  }
  image(id:number) {
    let result=this.images.get(id)
    if (!result) {
      result=this.loadImage(this.data.textures[id])
      this.images.set(id,result)
    }
    return result
  }
  private async loadImage(asset:ImageAsset) {
    if(asset.raw && asset.format==='R16'){
      const response=await fetchRuntime(this.base+asset.raw)
      if(!response.ok) throw Error('Texture2D '+asset.id+' HTTP '+response.status)
      const input=new Uint16Array(await response.arrayBuffer())
      let {width,height}=asset,offset=0
      const levels=[]
      for(let i=0;i<(asset.mipCount??1);i++){
        const n=width*height
        levels.push({width,height,data:Float32Array.from(input.subarray(offset,offset+n),v=>v/65535)})
        offset+=n
        width=Math.max(1,width>>1)
        height=Math.max(1,height>>1)
      }
      if(offset!==input.length) throw Error('Unexpected R16 storage '+asset.id)
      const map=new DataTexture(levels[0].data,asset.width,asset.height,RedFormat,FloatType)
      map.name=asset.name
      await applyUnitySampler(map,asset,this.base)
      map.mipmaps=levels
      map.generateMipmaps=false
      this.textures.add(map)
      return map
    }
    if(!asset.file) throw Error('Texture2D '+asset.id+' '+asset.unsupported)
    const [base,...mips]=await Promise.all([bitmap(this.imagesBase+encodeURI(asset.file).replaceAll('#','%23')),
      ...(asset.mips??[]).map(f=>bitmap(this.base+f))])
    const map = new Texture(base)
    map.name=asset.name
    map.flipY=false
    await applyUnitySampler(map,asset,this.base)
    // Unity GLES allows anisotropy with bilinear mip selection. Three only sets it for mip-linear filters.
    if(asset.filter===1 && map.anisotropy>1) {
      const gl=this.renderer.getContext()
      const ext=gl.getExtension('EXT_texture_filter_anisotropic')
      if(ext) {
        const level=Math.min(map.anisotropy,this.renderer.capabilities.getMaxAnisotropy())
        map.onUpdate=()=>gl.texParameterf(gl.TEXTURE_2D,ext.TEXTURE_MAX_ANISOTROPY_EXT,level)
      }
    }
    if(mips.length) {
      map.mipmaps=[base,...mips] as unknown as Texture['mipmaps']
      map.generateMipmaps=false
    }
    this.textures.add(map)
    return map
  }
  constant(name:string) {
    let texture=this.constants.get(name)
    if (!texture) {
      const rgb = name==='black' ? [0,0,0] : name==='gray' || name==='grey' ? [128,128,128]
        : name==='bump' ? [128,128,255] : [255,255,255]
      texture=new DataTexture(new Uint8Array([...rgb,255]),1,1)
      texture.minFilter=texture.magFilter=LinearFilter
      texture.wrapS=texture.wrapT=ClampToEdgeWrapping
      texture.colorSpace=name==='gray' ? SRGBColorSpace : NoColorSpace
      texture.needsUpdate=true
      this.textures.add(texture)
      this.constants.set(name,texture)
    }
    return texture
  }
  dispose() {
    for(const texture of this.textures) {
      texture.dispose()
      if(texture.image instanceof ImageBitmap) texture.image.close()
      for(const img of texture.mipmaps??[]) if(img instanceof ImageBitmap && img!==texture.image) img.close()
    }
    this.textures.clear()
    this.images.clear()
    this.programs.clear()
    this.constants.clear()
  }
}
