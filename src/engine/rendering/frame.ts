import {
  BoxGeometry, BufferGeometry, Color, DepthTexture, HalfFloatType, LessEqualCompare, LinearFilter, Matrix4, Mesh,
  NoColorSpace, OrthographicCamera, Points, Scene, ShaderMaterial, SkinnedMesh, SRGBColorSpace, Vector2, Vector3,
  DepthStencilFormat, UnsignedInt248Type, WebGLRenderTarget, type Material, type PerspectiveCamera,type WebGLRenderer,
} from 'three'
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js'
import {compareExTransparent,exEffectRenderOrder} from '../ExDrawOrder'
import {ExGrabPass} from '../ExGrabPass'
import {sceneUniforms,localLights,setFrame,reflectX,type SceneLighting} from './lighting'
import {RenderResources, type Uniforms} from './library'
import {preparePass,keywords,type RendererSlot} from './material'
import {variant} from './program'
import {EdgeMask} from './edgeMask'
import {VolumePass,type CameraPost} from './post'

export const channels=['final','texture','color','normal','uv','uv1','lightmap','lighting','material','alpha',
  'depth','shadow','outline','mask','prepass','normalsPass','opaque','beforeGrab','beforePost','cafe','hair','stencil'] as const
export type Channel=typeof channels[number]

// Preserve the player's per-frame order, which is keyed by the sampled source mesh.
const nativeSource=new WeakMap<Mesh,Mesh>()
function sampledItem(item:Parameters<typeof compareExTransparent>[0]){
  const source=nativeSource.get(item.object as Mesh)
  return source?{...item,object:source,id:source.id}:item
}
export const compareTransparent:typeof compareExTransparent=(a,b)=>
  a.renderOrder===b.renderOrder?compareExTransparent(sampledItem(a),sampledItem(b)):compareExTransparent(a,b)

export interface Frame {
  camera:PerspectiveCamera
  seconds:number
  width:number
  height:number
  view?:Channel
  target?:WebGLRenderTarget|null
  sample?:(time:number)=>void
  grab?:{render:(r:WebGLRenderer,camera:PerspectiveCamera,target:WebGLRenderTarget)=>void}
  post?:CameraPost
  background?:Color
  setLights?:(uniforms:Uniforms)=>void
  cafeCameraMask?:number
  hairPass?:boolean
  stencilPass?:boolean
  outline?:boolean
  effects?:boolean
  shadows?:boolean
}

function target(w:number,h:number,shadow=false,hdr=false) {
  const depth=new DepthTexture(w,h)
  if(shadow) {
    depth.compareFunction=LessEqualCompare
    depth.minFilter=depth.magFilter=LinearFilter
  }
  return new WebGLRenderTarget(w,h,{depthTexture:depth,minFilter:LinearFilter,magFilter:LinearFilter,
    colorSpace:shadow||hdr?NoColorSpace:SRGBColorSpace,type:hdr?HalfFloatType:undefined})
}

function proxy(slot:{object:Mesh|Points;sort?:number;fudge?:number},geometry:BufferGeometry,mat:Material) {
  const source=slot.object
  const mesh=source instanceof SkinnedMesh ? new SkinnedMesh(geometry,mat) :
    source instanceof Points?new Points(geometry,mat):new Mesh(geometry,mat)
  if(source instanceof SkinnedMesh && mesh instanceof SkinnedMesh) {
    mesh.bindMode=source.bindMode
    mesh.skeleton=source.skeleton
    mesh.bindMatrix=source.bindMatrix
    mesh.bindMatrixInverse=source.bindMatrixInverse
  }
  mesh.matrixAutoUpdate=false
  mesh.matrixWorldAutoUpdate=false
  mesh.matrixWorld=source.matrixWorld
  mesh.frustumCulled=source.frustumCulled
  mesh.renderOrder=exEffectRenderOrder(mat.userData.queue??2000,slot.sort??0,slot.fudge??0,true)
  mesh.name=source.name
  if (source.morphTargetInfluences) mesh.morphTargetInfluences=source.morphTargetInfluences
  return mesh
}

const present = `
uniform sampler2D image;
uniform highp sampler2D depth;
uniform highp sampler2DShadow sun;
uniform mat4 inverseVP, shadowVP;
uniform vec2 planes;
uniform int channel;
uniform bool encode,solid;
varying vec2 coord;
void main(){
  vec4 c=texture2D(image,coord);
  if(channel==10||channel==14) {
    float d=texture2D(depth,coord).x;
    float z=planes.x*planes.y/(planes.y-d*(planes.y-planes.x));
    c=vec4(vec3((z-planes.x)/(planes.y-planes.x)),1.);
  }
  if(channel==13) c=vec4(c.rrr,1.);
  // Layer masks in an opaque pass can occupy alpha. The copied depth is from before transparency.
  if(solid||texture2D(depth,coord).x<1.) c.a=1.;
  if(!solid&&c.a>0.&&c.a<1.) c.rgb/=c.a;
  if(encode) c=sRGBTransferOETF(c);
  gl_FragColor=c;
  #include <colorspace_fragment>
  if(!solid) gl_FragColor.rgb*=gl_FragColor.a;
}`
const clipToUV=new Matrix4().set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1)

export class R98Renderer {
  private opaque=new Scene()
  private transparent=new Scene()
  private casters=new Scene()
  private sky=new Scene()
  private outlines=new Scene()
  private cafeOutlines=new Scene()
  private depthOnly=new Scene()
  private depthNormals=new Scene()
  private shadowLens=new OrthographicCamera()
  private uniforms:Uniforms
  private sceneColor:WebGLRenderTarget
  private snapshot:WebGLRenderTarget
  private edgeMask?:EdgeMask
  private post?:VolumePass
  private distortion?:ExGrabPass
  private shadow:WebGLRenderTarget
  readonly stats={calls:0,triangles:0}
  private full=new FullScreenQuad(new ShaderMaterial({
    uniforms:{image:{value:null},depth:{value:null},sun:{value:null},channel:{value:0},encode:{value:false},solid:{value:false},
      planes:{value:new Vector2()},inverseVP:{value:new Matrix4()},shadowVP:{value:new Matrix4()}},
    vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position,1.);}',
    fragmentShader:present,depthTest:false,depthWrite:false,toneMapped:false,
  }))
  private meshes:{mesh:Mesh|Points;source:Mesh|Points;mat:Material;owned:boolean;group?:number;enabled?:()=>boolean}[]=[]
  private geometries=new Set<BufferGeometry>()
  private center=new Vector3()
  private sunDirection=new Vector3()
  readonly drawn=new Set<Material>()
  readonly faults:string[]=[]
  constructor(readonly renderer:WebGLRenderer,readonly resources:RenderResources,readonly light:SceneLighting,
    readonly options:{hdr?:boolean;solid?:boolean;diagnostics?:boolean;outlines?:boolean}={}){
    this.sceneColor=target(1,1,false,options.hdr)
    this.snapshot=target(1,1,false,options.hdr)
    this.uniforms=sceneUniforms(light)
    this.shadow=target(light.shadow.size,light.shadow.size,true)
    this.uniforms.hlslcc_zcmp_MainLightShadowmapTexture.value=this.shadow.depthTexture
    this.uniforms._CameraDepthTexture.value=this.snapshot.depthTexture
    this.uniforms._CameraOpaqueTexture.value=this.snapshot.texture
  }
  get materials() {return this.meshes.map(m=>m.mat)}
  get targets() {return [this.sceneColor,this.snapshot,this.shadow,...(this.edgeMask?.targets??[])]}

  async skybox(id:number){
    const profile=this.resources.data.materials[id]
    const pass=profile.passes.find(p=>p.kind==='forward' && p.sub===0)!
    const geo=new BoxGeometry(2,2,2).scale(-1,1,1)
    this.geometries.add(geo)
    const mesh=new Mesh(geo)
    mesh.matrixAutoUpdate=false
    mesh.frustumCulled=false
    const material=await preparePass(this.resources,{object:mesh,material:id,renderer:0},pass,this.uniforms,this.light)
    // Unity draws the built-in skybox at the far plane. Preserve its material and gradient UVs.
    material.vertexShader=material.vertexShader.replace(/return;\s*}/,'gl_Position.z=gl_Position.w;return;}')
    const sky=new Mesh(geo,material)
    sky.frustumCulled=false
    sky.onBeforeRender=(_r,_scene,camera)=>mesh.matrixWorld.copyPosition(camera.matrixWorld)
    sky.onAfterRender=()=>this.drawn.add(material)
    this.sky.add(sky)
  }

  private submesh(geo:BufferGeometry,slot?:number) {
    const group=slot===undefined?undefined:geo.groups.find(g=>g.materialIndex===slot)
    if(!group || geo.groups.length<=1) return geo
    const part=new BufferGeometry()
    part.index=geo.index
    part.attributes=geo.attributes
    part.morphAttributes=geo.morphAttributes
    part.morphTargetsRelative=geo.morphTargetsRelative
    part.setDrawRange(group.start,group.count)
    this.geometries.add(part)
    return part
  }
  async bind(slots:RendererSlot[]) {
    const needsStencil=slots.some(s=>this.resources.data.materials[s.material].passes.some(p=>
      p.sub===0 && p.name==='StencilMask' && p.kind!=='disabled' && p.state.stencilOp_pass===2))
    if(needsStencil) for(const buffer of [this.sceneColor,this.snapshot]){
      buffer.stencilBuffer=true
      buffer.depthTexture!.format=DepthStencilFormat
      buffer.depthTexture!.type=UnsignedInt248Type
    }
    const entries=await Promise.all(slots.map(async slot=>{
      const geo=this.submesh(slot.geometry??slot.object.geometry,slot.slot)
      const profile=this.resources.data.materials[slot.material]
      const cafe=this.resources.data.cafe
      const layer=1<<(slot.layer??24)
      const list=profile.passes.filter(p=>p.sub===0 && p.kind!=='disabled' && (!slot.shadowsOnly||p.kind==='caster')).map(p=>{
        if(p.mode==='MXHairPass' && p.queue>2500) return {...p,kind:'hair'}
        if(needsStencil && p.name==='StencilMask' && p.mode==='SRPDEFAULTUNLIT' && p.state.stencilOp_pass===2)
          return {...p,kind:'stencil-mask'}
        if(needsStencil && p.mode==='Outline' && p.state.stencilOp_comp===6) return {...p,kind:'stencil-outline'}
        return p
      }).filter(p=>(p.kind==='forward' || p.kind==='hair' || p.kind.startsWith('stencil-') ||
        (p.kind==='grab' && slot.grab) ||
        (p.kind==='caster' && (slot.cast||slot.castEnabled) && (this.light.shadow.mask & (1<<(slot.layer??24)))) ||
        ((this.options.diagnostics || this.options.outlines) && !slot.native && p.kind==='outline-candidate' && geo.hasAttribute('tangent')) ||
        (this.options.diagnostics && !slot.native && (p.kind==='depth'||p.kind==='normals') && p.queue<=2500)))
      const toggle=slot.keywordSwitch
      const choices=list.flatMap(pass=>{
        const cast=pass.kind==='caster'?slot.castEnabled:undefined
        if(toggle) {
          const shader=this.resources.data.shaders[profile.shader]
          const base=(slot.keywords??profile.keywords).filter(k=>k!==toggle.name)
          const active=keywords({...slot,keywords:base},profile,this.light)
          const off=variant(shader,pass,active),on=variant(shader,pass,[...active,toggle.name])
          if(off && on && off.blob!==on.blob) return [false,true].map(live=>({
            pass,choice:{...slot,keywords:live?[...base,toggle.name]:base},
            enabled:()=>toggle.enabled()===live && (!cast||cast()),
          }))
        }
        return [{pass,choice:slot,enabled:cast}]
      })
      if(cafe && list.some(p=>p.kind==='forward' && p.queue<=2500) && !slot.native) {
        if((layer&cafe.batch) && geo.hasAttribute('tangent') && geo.hasAttribute('color')){
          const pass=this.resources.data.materials[cafe.override].passes[0]
          choices.push({pass:{...pass,kind:'batch-outline'},choice:{...slot,material:cafe.override,update:undefined},
            enabled:undefined})
        }
        if(layer&cafe.self) {
          const tag=profile.passes.find(p=>p.sub===0 && p.kind!=='disabled' && cafe.tags.includes(p.mode))
          if(tag) choices.push({pass:{...tag,kind:'self-outline'},choice:slot,enabled:undefined})
        }
      }
      return Promise.all(choices.map(async ({pass,choice,enabled})=>{
        const mat=await preparePass(this.resources,choice,pass,this.uniforms,this.light)
        const mesh=proxy(slot,geo,mat)
        if(slot.native && mesh instanceof Mesh) nativeSource.set(mesh,slot.object)
        const scene=pass.kind==='caster'?this.casters:pass.kind==='outline-candidate'?this.outlines:
          pass.kind==='self-outline'||pass.kind==='batch-outline'?this.cafeOutlines:
          pass.kind==='grab'?(this.distortion??=new ExGrabPass()).particles:
          pass.kind==='depth'?this.depthOnly:pass.kind==='normals'?this.depthNormals:
          pass.queue>2500?this.transparent:this.opaque
        mesh.onAfterRender=renderer=>{
          this.drawn.add(mat)
          if(pass.state.colMask!==0 && pass.state.colMask!==15) renderer.getContext().colorMask(true,true,true,true)
        }
        if(scene===this.cafeOutlines)mat.userData.layer=layer
        return {scene,source:slot.object,mesh,mat,owned:true,enabled}
      }))
    }))
    for(const entry of entries.flat()) {
      entry.mesh.userData.r98Order=this.meshes.length
      entry.scene.add(entry.mesh)
      this.meshes.push(entry)
    }
  }
  // Keep independent studio-only parts (e.g. an expression primitive) on their own material.
  attach(source:Mesh|Points,material:Material,group?:number) {
    const mesh=proxy({object:source},this.submesh(source.geometry,group),material)
    mesh.onBeforeRender=(...args)=>source.onBeforeRender(...args)
    mesh.onAfterRender=()=>{this.drawn.add(material)}
    ;(material.transparent?this.transparent:this.opaque).add(mesh)
    this.meshes.push({source,mesh,mat:material,owned:false,group})
  }

  private bindShadow(camera:PerspectiveCamera) {
    const config=this.light.shadow, lens=this.shadowLens,u=this.uniforms
    const far=Math.min(config.distance,camera.far),near=camera.near
    const diagonal=Math.tan(camera.fov*Math.PI/360)*Math.hypot(1,camera.aspect)/camera.zoom
    const center=Math.min(far,(far+near)*(1+diagonal*diagonal)/2)
    const radius=Math.hypot(far-center,diagonal*far)
    camera.getWorldDirection(this.center).multiplyScalar(center).add(camera.position)
    this.sunDirection.fromArray(this.light.direction).normalize()
    this.sunDirection.x*=-1
    lens.position.copy(this.center).addScaledVector(this.sunDirection,radius+config.near)
    lens.lookAt(this.center)
    Object.assign(lens,{left:-radius,right:radius,top:radius,bottom:-radius,near:config.near,far:2*radius+config.near})
    lens.updateProjectionMatrix()
    lens.updateMatrixWorld()
    const shadowVP:Matrix4=(this.full.material as ShaderMaterial).uniforms.shadowVP.value
    shadowVP.copy(clipToUV).multiply(lens.projectionMatrix).multiply(lens.matrixWorldInverse)
    u.r98NativeShadow.value.set(shadowVP.elements)
    u.hlslcc_mtx4x4_MainLightWorldToShadow.value.set(shadowVP.clone().multiply(reflectX).elements)
    const kernel=config.soft ? [2.5,1.5,2.5,3.5][config.quality] : 1
    const dx=.5/config.size, texel=2*radius/config.size*kernel
    u._ShadowBias.value.set(-config.bias*texel,-config.normalBias*texel,1,0)
    // The r98 pipeline has a zero cascade border. URP uses squared camera distance.
    u._MainLightShadowParams.value.set(config.strength,config.soft?config.quality||2:0,1000,-1000*far*far)
    u._MainLightShadowmapSize.value.set(dx*2,dx*2,config.size,config.size)
    u._MainLightShadowOffset0.value.set(-dx,-dx,dx,-dx)
    u._MainLightShadowOffset1.value.set(-dx,dx,dx,dx)
  }

  render({camera,seconds,width:w,height:h,view='final',target=null,sample,grab,post,background,setLights,cafeCameraMask,hairPass,stencilPass,outline,effects=true,shadows=true}:Frame) {
    const r=this.renderer,prev=r.getRenderTarget(),clear=r.autoClear
    const oldColor=r.getClearColor(new Color()),oldAlpha=r.getClearAlpha()
    const oldShadow=r.shadowMap.enabled
    const autoReset=r.info.autoReset
    const {calls,triangles}=r.info.render
    const index=channels.indexOf(view)
    sample?.(seconds)
    this.drawn.clear()
    camera.updateMatrixWorld()
    this.sceneColor.setSize(w,h)
    this.snapshot.setSize(w,h)
    this.bindShadow(camera)
    localLights(this.uniforms,this.light.lights??[])
    setLights?.(this.uniforms)
    const composite=view==='final'||view==='beforeGrab'||view==='beforePost'||view==='outline'||view==='cafe'||view==='hair'||view==='stencil'
    for(const {source,mesh,mat,owned,group,enabled} of this.meshes) {
      mesh.visible=source.visible && (!enabled||enabled()) && (mat.userData.kind==='grab'||source.layers.test(camera.layers))
      if(!effects&&source.userData.r98Effect)mesh.visible=false
      if(mat.userData.kind==='hair') mesh.visible&&=!!hairPass||view==='hair'
      if(mat.userData.kind?.startsWith('stencil-')) mesh.visible&&=!!stencilPass||view==='stencil'
      if(mesh.parent===this.cafeOutlines && view!=='cafe') mesh.visible&&=!!((cafeCameraMask??0)&mat.userData.layer)
      if(mat.userData.native) {
        mesh.renderOrder=source.renderOrder
        mesh.geometry=source.geometry
      }
      if(!owned){
        const background=!mat.transparent&&!mat.depthTest&&!mat.depthWrite&&source.renderOrder<0
        mesh.renderOrder=background?Number.MIN_SAFE_INTEGER:source.renderOrder
        if(background&&!composite&&view!=='opaque') mesh.visible=false
        if(group===undefined) mesh.geometry=source.geometry
        const uniforms=(mat as ShaderMaterial).uniforms
        if(mesh.parent===this.transparent && uniforms){
          if(uniforms._CameraDepthTexture) uniforms._CameraDepthTexture.value=this.snapshot.depthTexture
          if(uniforms._CameraOpaqueTexture) uniforms._CameraOpaqueTexture.value=this.snapshot.texture
        }
      }
      for(let parent=source.parent;mesh.visible && parent;parent=parent.parent) mesh.visible=parent.visible
      const debug=(mat as ShaderMaterial).uniforms?.rrView
      if(debug) debug.value=(index>0 && index<=9) || index===11 ? index : 0
      if(!composite && mesh.parent===this.transparent) mesh.visible=false
    }
    try {
      r.info.autoReset=false
      r.autoClear=false
      r.shadowMap.enabled=false
      r.setClearColor(0,0)
      r.setRenderTarget(this.shadow)
      r.clear()
      if(shadows && this.light.shadow.strength>0){
        setFrame(this.uniforms,this.shadowLens,this.shadow.width,this.shadow.height,seconds)
        r.render(this.casters,this.shadowLens)
      }
      setFrame(this.uniforms,camera,w,h,seconds)
      r.setRenderTarget(this.sceneColor)
      if(background) r.setClearColor(background,1)
      r.clear()
      r.render(view==='prepass'?this.depthOnly:view==='normalsPass'?this.depthNormals:this.opaque,camera)
      if(view==='outline'||(view==='final'&&outline)) r.render(this.outlines,camera)
      if(view==='cafe'||(view==='final'&&cafeCameraMask)) r.render(this.cafeOutlines,camera)
      if(this.options.solid!==false && this.sky.children.length && (composite||view==='opaque')) r.render(this.sky,camera)
      r.initRenderTarget(this.snapshot)
      r.copyTextureToTexture(this.sceneColor.depthTexture!,this.snapshot.depthTexture!)
      r.copyTextureToTexture(this.sceneColor.texture,this.snapshot.texture)
      r.setRenderTarget(this.sceneColor)
      r.render(this.transparent,camera)
      if(view==='final'||view==='beforePost') (this.distortion??grab)?.render(r,camera,this.sceneColor)
      const output=(this.full.material as ShaderMaterial).uniforms
      output.image.value=view==='opaque'?this.snapshot.texture:this.sceneColor.texture
      output.encode.value=target?.texture.colorSpace===NoColorSpace
      output.solid.value=!!this.options.solid
      output.sun.value=this.shadow.depthTexture
      output.depth.value=this.snapshot.depthTexture
      output.planes.value.set(camera.near,camera.far)
      output.inverseVP.value.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse)
      output.channel.value=index
      if(view==='final' && post){
        this.post??=new VolumePass()
        output.image.value=this.post.render(r,this.sceneColor,this.snapshot.depthTexture!,camera,seconds,post,!!this.options.solid)
      }
      if(view==='mask'){
        this.edgeMask??=new EdgeMask(output,this.uniforms._ShadowCoordModifier)
        output.image.value=this.edgeMask.render(r,w,h)
      }
      r.setRenderTarget(target)
      this.full.render(r)
      this.stats.calls=r.info.render.calls-calls
      this.stats.triangles=r.info.render.triangles-triangles
    } finally {
      r.info.autoReset=autoReset
      r.setRenderTarget(prev)
      r.autoClear=clear
      r.shadowMap.enabled=oldShadow
      r.setClearColor(oldColor,oldAlpha)
    }
  }
  dispose(){
    for(const {mat,owned} of this.meshes) if(owned) mat.dispose()
    this.meshes.length=0
    this.drawn.clear()
    this.sky.traverse(o=>{if(o instanceof Mesh) o.material.dispose()})
    this.sky.clear()
    for(const scene of [this.opaque,this.transparent,this.casters,this.outlines,this.cafeOutlines,this.depthOnly,this.depthNormals]) scene.clear()
    for(const geo of this.geometries) geo.dispose()
    this.geometries.clear()
    for(const t of [this.sceneColor,this.snapshot,this.shadow]) t.dispose()
    this.edgeMask?.dispose()
    this.post?.dispose()
    this.distortion?.dispose()
    this.full.material.dispose()
    this.resources.dispose()
  }
}
