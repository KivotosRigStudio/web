import * as T from 'three'
export function uniforms() {
  const U = { clipRange: { value: new T.Vector2() }, inkColor: { value: new T.Color() } }
  for (const key of [
    'bangs',
    'lit',
    'width',
    'rim',
    'shade',
    'shine',
    'sdf',
    'through',
    'eye',
    'gt',
    'line',
    'exposure',
    'pixel',
  ])
    U[key] = { value: 0 }
  for (const key of ['sun', 'warm', 'cold', 'faceLight', 'faceView']) U[key] = { value: new T.Vector3() }
  for (const key of ['screen', 'origin']) U[key] = { value: new T.Vector2() }
  U.hairMap = { value: null }
  U.lightSpace = { value: new T.Matrix4() }
  for (const key of ['profile', 'eyeA', 'eyeB', 'openness']) U[key] = { value: null }
  U.depth = { value: null }
  U.regions = { value: null }
  return U
}
const vertexShader = `
#ifdef USE_CLOTH_OFFSET
attribute vec3 clothOffset;
#endif
#include <skinning_pars_vertex>
#include <morphtarget_pars_vertex>
varying vec3 N,V,bindPos;
varying vec2 tex;
#ifdef IRIS
varying float iris;
#endif
#ifdef FACE
varying vec4 lightUV;
#endif
uniform float width;
#ifdef IRIS
attribute float irisWeight;
#endif
#ifdef FACE
uniform mat4 lightSpace;
#endif
#ifdef HULL
attribute vec3 smoothNormal;
#endif
void main(){
 #include <beginnormal_vertex>
 #ifdef HULL
 objectNormal=smoothNormal;
 #endif
 #include <skinbase_vertex>
 #include <skinnormal_vertex>
 #include <defaultnormal_vertex>
 #include <begin_vertex>
 #include <morphtarget_vertex>
 #include <skinning_vertex>
 #ifdef USE_CLOTH_OFFSET
 transformed += clothOffset;
 #endif
 #include <project_vertex>
 #ifdef IRIS
 iris=irisWeight;
 #endif
 #ifdef FACE
 lightUV=lightSpace*modelMatrix*vec4(transformed,1.);
 #endif
 tex=uv; N=normalize(transformedNormal); V=-mvPosition.xyz;bindPos=position;
 #ifdef HULL
 gl_Position.xy-=N.xy*vec2(projectionMatrix[0][0]/projectionMatrix[1][1],1.)*width*gl_Position.w;
 #endif
}`
const fragmentShader = `
varying vec3 N,V,bindPos;
varying vec2 tex;
#ifdef IRIS
varying float iris;
#endif
#ifdef FACE
varying vec4 lightUV;
#endif
uniform sampler2D albedo,depth,regions;
uniform vec2 screen,origin;
uniform vec3 sun,cold,warm,faceLight,faceView;
uniform vec4 profile,eyeA,eyeB;
uniform vec2 openness;
uniform sampler2D hairMap;
uniform float bangs,cut,lit,rim,shade,shine,sdf,through,eye,gt,exposure,pixel;
uniform vec2 clipRange;
uniform vec3 inkColor;
float linearZ(float z){return clipRange.x*clipRange.y/mix(clipRange.y,clipRange.x,z);}
// Uchimura curve: toe, linear midtones and exponential shoulder.
vec3 film(vec3 x){
 const float m=.22, l=.56, a=1.;
 float span=(1.-m)*l/a, end=m+span, top=m+a*span;
 vec3 toe=m*pow(max(x/m,vec3(0.)),vec3(1.25));
 vec3 mid=m+a*(x-m);
 vec3 shoulder=1.-(1.-top)*exp(-a*max(x-end,vec3(0.))/(1.-top));
 return mix(mix(toe,mid,smoothstep(vec3(0.),vec3(m),x)),shoulder,step(vec3(end),x));
}
float segment(vec2 p,vec2 a,vec2 b){
 vec2 d=b-a;
 return length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.,1.));
}
// Signed distance to a moving cheek/nose terminator in the model's bind plane.
float faceShade(){
 vec2 p=(bindPos.xz-profile.xy)/profile.zw-vec2(0.,.085);
 vec3 L=normalize(faceLight);
 p.x*=L.x<0.?-1.:1.;
 float sweep=acos(clamp(L.z,-1.,1.))/3.14159265;
 float x=mix(-1.43,1.43,sweep)-.24*L.y;
 p.x-=x+.16*p.y;
 float nose=.124*(1.-smoothstep(.05,.63,abs(x)));
 vec2 a=vec2(.23,-1.6),b=vec2(-.055,-.43),c=vec2(nose,-.20),d=vec2(-.07,.03),e=vec2(.13,1.6);
 float dist=min(min(segment(p,a,b),segment(p,b,c)),min(segment(p,c,d),segment(p,d,e)));
 vec2 u=p.y<b.y?a:p.y<c.y?b:p.y<d.y?c:d;
 vec2 v=p.y<b.y?b:p.y<c.y?c:p.y<d.y?d:e;
 float side=p.x-mix(u.x,v.x,(p.y-u.y)/(v.y-u.y));
 return 1.-smoothstep(-.055,.055,dist*sign(side));
}
#ifdef FACE
float fringe(){
 if(bangs<=0.||faceLight.z<-.18)return 0.;
 vec3 q=lightUV.xyz/lightUV.w*.5+.5;
 if(any(lessThan(q,vec3(.01)))||any(greaterThan(q,vec3(.99))))return 0.;
 float amount=0.;
 for(int x=-2;x<=2;x++)for(int y=-2;y<=2;y++){
   float dz=q.z-texture2D(hairMap,q.xy+vec2(float(x),float(y))*(1.6/512.)).r;
   amount+=smoothstep(.001,.004,dz)*(1.-smoothstep(.04,.095,dz));
 }
 float upper=smoothstep(-.22,.3,(bindPos.z-profile.y)/profile.w);
 return amount*.04*upper*smoothstep(-.18,.48,faceLight.z);
}
#endif
float gap(vec2 uv,vec2 shift){
 vec2 q=uv+shift;
 if(any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.))))return 0.;
 return smoothstep(.014,.07,linearZ(texture2D(depth,q).x)-V.z);
}
void main(){
 vec4 src=texture2D(albedo,tex);if(src.a<cut)discard;
 vec3 c=src.rgb;
 vec2 uv=(gl_FragCoord.xy-origin)/screen;
 vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.),v=normalize(V);
 float d=dot(n,sun);
 float alpha=1.;
 #ifdef BLEND_PART
 alpha=src.a;
 #endif
 #ifdef OVERLAY
 float dz=V.z-linearZ(texture2D(depth,uv).x);
 float hair=texture2D(regions,uv).r;
 if(hair<.95||dz<.0001||dz>.16||faceView.z<.32)discard;
 alpha=through*smoothstep(.32,.84,faceView.z)*(1.-smoothstep(.08,.16,dz))*.68;
 #ifdef IRIS
 alpha*=.55;
 #endif
 #endif
 #ifdef HULL
 vec3 ink=mix(inkColor,c*vec3(.095,.055,.125),.48-.28*d);
 c=lit>.5?ink:vec3(.017,.009,.027);
 #else
 if(lit>.5){
 #ifdef IRIS
 bool right=bindPos.x>profile.x;
 vec4 anchor=right?eyeB:eyeA;
 vec2 p=(bindPos.xz-anchor.xy)/anchor.zw;
 float openEye=right?openness.y:openness.x;
 vec2 q=p-vec2(.09*sun.x,-.01+.12*sun.y);
 float mask=smoothstep(.025,.135,max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)))*smoothstep(.07,.26,max(c.r,max(c.g,c.b)));
 float sparkle=1.-smoothstep(.07,.125,length(q-vec2(.14,.09)));
 sparkle+=.75*(1.-smoothstep(.026,.066,length(q+vec2(.10,.13))));
 float weight=eye*mask*openEye*smoothstep(.24,.83,iris);
 c+=weight*(1.25*sparkle+.135*exp(-5.*dot(q,q))*mix(c,vec3(1.),.32));
 #endif
 #ifdef FACE
 c*=mix(vec3(1.),vec3(.78,.61,.69),sdf*faceShade());
 c*=mix(vec3(1.),vec3(.72,.54,.60),bangs*fringe());
 #endif
 #if defined(HAIR) || defined(BODY)
 float key=.80*smoothstep(-.08,.14,d)+.2*smoothstep(.38,.68,d);
 float lum=dot(c,vec3(.2126,.7152,.0722));
 vec3 dark=cold;
 #ifdef HAIR
 // Use the local base color, including dyed tips, to preserve the hue.
 float pink=smoothstep(.045,.24,c.r-c.g)*smoothstep(.08,.52,c.b);
 float neutral=dot(cold,vec3(.2126,.7152,.0722));
 dark=mix(cold,neutral*vec3(1.21,1.,1.035)+.075,pink*.89);
 #endif
 #ifdef BODY
 float clothDark=1.-smoothstep(.012,.095,lum);
 dark=mix(cold,vec3(.72,.72,.8),clothDark*.82);
 key=mix(key,.5,smoothstep(.62,.95,lum)*.28);
 #endif
 c*=mix(vec3(1.),mix(dark,warm,key),shade);
 #ifdef HAIR
 float y=dot(n,viewMatrix[1].xyz);
 float wave=.32+.085*sun.y+.06*dot(n,v)-.045*sin(46.*tex.x);
 float band=1.-smoothstep(.03,.145,abs(y-wave));
 float glint=1.-smoothstep(.006,.037,abs(y-wave+.035));
 c+=shine*warm*(band*.24+glint*.13)*smoothstep(-.28,.85,d)*(.58+.42*sin(117.*tex.x));
 #endif
 if(rim>0.){
 vec2 dir=normalize(n.xy*.45+sun.xy+vec2(.0001));
 vec2 stepUV=dir*pixel/screen;
 float edge=.5*gap(uv,stepUV)+.32*gap(uv,stepUV*.62)+.18*gap(uv,stepUV*.3);
 c+=rim*edge*warm*smoothstep(-.18,.65,d)*(.22+.29*c);
 }
 #endif
 #if defined(HAIR) || defined(BODY)
 #ifdef BODY
 float peak=max(c.r,max(c.g,c.b))*exposure;
 vec3 mapped=film(c*exposure);
 // Black cloth keeps local contrast. Roll bright folds off together.
 vec3 lifted=c*exposure*(1.+.19*clothDark);
 mapped=mix(mapped,lifted,clothDark*.82);
 float extra=max(peak-.68,0.);
 vec3 shoulder=c*exposure*((.68+.32*extra/(extra+.32))/max(.68,peak));
 mapped=mix(mapped,shoulder,smoothstep(.59,.95,peak));
 c=mix(c,mapped,gt);
 #else
 c=mix(c,film(c*exposure),gt);
 #endif
 #endif
 }
 #endif
 gl_FragColor=vec4(c,alpha);
 #include <colorspace_fragment>
}`
export function material(m, U, pass = '') {
  const name = m.name
  const kind = /_Hair$/i.test(name)
    ? 'HAIR'
    : /_Face$/i.test(name)
      ? 'FACE'
      : /body|frill/i.test(name)
        ? 'BODY'
        : /_EyeMouth$/i.test(name)
          ? 'IRIS'
          : 'FLAT'
  const defs = { [kind]: 1 }
  if (pass) defs[pass] = 1
  if (m.transparent) defs.BLEND_PART = 1
  return new T.ShaderMaterial({
    defines: defs,
    uniforms: { ...U, albedo: { value: m.map }, cut: { value: m.alphaTest } },
    vertexShader,
    fragmentShader,
    side: pass === 'HULL' ? T.BackSide : m.side,
    transparent: m.transparent || pass === 'OVERLAY',
    depthTest: pass !== 'OVERLAY',
    depthWrite: !m.transparent && pass !== 'OVERLAY',
  })
}
