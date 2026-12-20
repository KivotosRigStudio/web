import {FloatType, NearestFilter, RedFormat, ShaderMaterial, WebGLRenderTarget, type WebGLRenderer} from 'three'
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js'
import type {Uniforms} from './library'

// Diagnostic translation of MXShadowMaskCS. CafeRenderer skips this feature on GLES3.
export class EdgeMask {
  readonly targets=Array.from({length:2},()=>new WebGLRenderTarget(1,1,{
    type:FloatType,format:RedFormat,depthBuffer:false,minFilter:NearestFilter,magFilter:NearestFilter,
  }))
  private passes:FullScreenQuad[]
  constructor(frame:Uniforms,modifier:Uniforms[string]) {
    const vertexShader='varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position,1.);}'
    this.passes=[
      new FullScreenQuad(new ShaderMaterial({
        depthTest:false,depthWrite:false,toneMapped:false,vertexShader,
        uniforms:{sun:frame.sun,depth:frame.depth,inverseVP:frame.inverseVP,shadowVP:frame.shadowVP,modifier},
        fragmentShader:'varying vec2 coord;uniform highp sampler2D depth;uniform highp sampler2DShadow sun;'+
          'uniform mat4 inverseVP,shadowVP;uniform vec4 modifier;void main(){'+
          'vec4 p=inverseVP*vec4(2.*coord-1.,2.*texture(depth,coord).r-1.,1.);'+
          'vec3 s=(shadowVP*vec4(p.xyz/p.w,1.)).xyz;'+
          'vec2 a=(shadowVP*vec4(-modifier.x,modifier.yz,1.)).xy;'+
          's.xy=.5+max(modifier.w,1.)*(s.xy-.5-clamp(modifier.w,0.,1.)*(a-.5));'+
          'float n=0.;for(int i=0;i<4;i++){vec2 d=vec2(i&1,i>>1)*.004-.002;'+
          'n+=s.z<=0.||s.z>=1.?1.:texture(sun,vec3(s.xy+d,s.z));}'+
          'gl_FragColor=vec4(float(n>=1.&&n<=3.));}',
      })),
      // The compute dispatch writes in place. A second target avoids undefined framebuffer feedback.
      new FullScreenQuad(new ShaderMaterial({
        depthTest:false,depthWrite:false,toneMapped:false,vertexShader,uniforms:{mask:{value:this.targets[0].texture}},
        fragmentShader:'uniform highp sampler2D mask;void main(){ivec2 p=ivec2(gl_FragCoord.xy);'+
          'float s=texelFetch(mask,p,0).r;if(all(lessThan(p,textureSize(mask,0)-1))){'+
          's+=texelFetch(mask,p+ivec2(1,0),0).r+texelFetch(mask,p+ivec2(0,1),0).r+texelFetch(mask,p+ivec2(1),0).r;}'+
          'gl_FragColor=vec4(min(1.,s));}',
      })),
    ]
  }
  render(renderer:WebGLRenderer,w:number,h:number) {
    this.targets.forEach((target,i)=>{
      target.setSize(Math.max(180,Math.floor(w/6)),Math.max(180,Math.floor(h/6)))
      renderer.setRenderTarget(target)
      this.passes[i].render(renderer)
    })
    return this.targets[1].texture
  }
  dispose() {
    for(const target of this.targets) target.dispose()
    for(const pass of this.passes) pass.material.dispose()
  }
}
