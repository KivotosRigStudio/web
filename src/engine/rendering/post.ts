import {
  AlwaysDepth, GLSL3, HalfFloatType, Mesh, PlaneGeometry, RawShaderMaterial, Scene,
  WebGLRenderTarget, type WebGLRenderer, type PerspectiveCamera, type Texture,
} from 'three'
import type {PostFrame} from '../ExLighting'
import {ExPostProcessing} from '../ExPostProcessing'

export interface CameraPost {
  volume: PostFrame
  previous?: PerspectiveCamera
  mask?: Texture
  entrance?: string
}

// Feed the sampled linear frame into the existing JP Volume passes. Their capture output
// bypasses the separate display bloom. The final sRGB conversion belongs to R98Renderer.
export class VolumePass {
  private stack=new ExPostProcessing()
  private output=new WebGLRenderTarget(1,1,{type:HalfFloatType,depthBuffer:false})
  private scene=new Scene()
  private input=new Mesh(new PlaneGeometry(2,2),new RawShaderMaterial({
    uniforms:{image:{value:null},depth:{value:null}},
    glslVersion:GLSL3,depthWrite:true,depthTest:true,depthFunc:AlwaysDepth,
    vertexShader:'in vec3 position;in vec2 uv;out vec2 coord;void main(){coord=uv;gl_Position=vec4(position,1.);}',
    fragmentShader:'precision highp float;uniform sampler2D image;uniform highp sampler2D depth;in vec2 coord;out vec4 result;'+
      'void main(){result=texture(image,coord);gl_FragDepth=texture(depth,coord).x;}',
  }))
  constructor(){
    this.input.frustumCulled=false
    this.scene.add(this.input)
  }
  render(r:WebGLRenderer,source:WebGLRenderTarget,depth:Texture,camera:PerspectiveCamera,seconds:number,
    post:CameraPost,solid:boolean) {
    const {width,height}=source
    this.output.setSize(width,height)
    this.input.material.uniforms.image.value=source.texture
    this.input.material.uniforms.depth.value=depth
    const safe={x:0,y:0,width,height}
    const auto=r.autoClear
    try {
      r.autoClear=true
      this.stack.render(r,this.scene,camera,post.volume,safe,{width,height,safe,dpr:1},true,solid,seconds,
        post.previous,post.entrance,undefined,this.output,undefined,post.mask)
    } finally {
      r.autoClear=auto
    }
    return this.output.texture
  }
  dispose(){
    this.input.geometry.dispose()
    this.input.material.dispose()
    this.output.dispose()
    this.stack.dispose()
  }
}
