import {ShaderChunk} from 'three'

export interface Variant {
  blob: number
  keywords: string[]
  source: string
  gles: number[]
  vulkan: number[][]
  discard: boolean
}
export interface Pass {
  sub: number
  index: number
  name: string
  mode: string
  queue: number
}
export interface Shader {
  id: number
  name: string
  defaults: Record<string,{kind: number; flags: number; value: number | number[] | string}>
  passes: (Pass & {variants: Variant[]})[]
}
export interface State extends Pass {
  kind: string
  state: Record<string,number>
  bindings: string | Record<string,string[]>
}
export interface Profile {
  id: number
  name: string
  shader: number
  values: Record<string,number | number[]>
  maps: Record<string,number>
  keywords: string[]
  invalid: string[]
  passes: State[]
}

export function variant(shader: Shader, pass: Pass, keywords: readonly string[]) {
  const variants = shader.passes.find(p=>p.sub===pass.sub && p.index===pass.index)?.variants ?? []
  const available = new Set(variants.flatMap(v=>v.keywords))
  const wanted = new Set(keywords.filter(k=>available.has(k)))
  return variants.find(v=>v.keywords.length===wanted.size && v.keywords.every(k=>wanted.has(k)))
}

export interface Inputs {
  skinned?: boolean
  native?:boolean
  glb?: boolean
  morph?: {count: number; stride: number; normal: boolean}
  particles?: boolean
  baked?: boolean
  encodedTint?: boolean
  debug?: boolean
}

// The extracted texts start at the first #version, after Unity's VERTEX guard.
function unpack(stage: string) {
  return stage.trim().replace(/^(?:#ifdef VERTEX\s*)?#version \d+ es/, '')
    .replace(/#endif\s*$/, '')
    .replace('#define HLSLCC_ENABLE_UNIFORM_BUFFERS 1','#define HLSLCC_ENABLE_UNIFORM_BUFFERS 0')
    .replace('#define UNITY_SUPPORTS_UNIFORM_LOCATION 1','#define UNITY_SUPPORTS_UNIFORM_LOCATION 0')
    .replace(/#ifdef GL_EXT_shader_texture_lod\s*#extension GL_EXT_shader_texture_lod : enable\s*#endif/g,'')
    .replace(/layout\(location\s*=\s*\d+\)\s*(?=(?:flat\s+)?(?:in|out)\s+\w+\s+\w+\s+vs_)/g,'')
    .replace(/^\s*UNITY_UNIFORM [^;]*Xhlslcc_UnusedX[^;]*;\s*$/gm,'')
}

function attribute(name: string, type: string, {glb,particles,baked}:Inputs) {
  const uv = name.slice(-1)
  let value: string
  if (name === 'in_POSITION0') value = 'vec4(r98Position,1.)'
  else if (name === 'in_NORMAL0') value = 'vec4(r98Normal,0.)'
  else if (name === 'in_TANGENT0') value = 'r98Tangent'
  else if (name === 'in_TEXCOORD4') value = 'vec4(uv4,1.)'
  else if (name === 'in_COLOR0') value = particles ? 'instanceTint * particleColor' : 'color'
  else if (/^in_TEXCOORD\d$/.test(name)) {
    const stream = uv === '0' ? 'uv' : 'uv'+uv
    if (particles) value = uv === '0' ? 'vec4(uv * atlasRect.xy + atlasRect.zw,0.,0.)' : 'custom'+(Number(uv)-1)
    else value = baked ? stream : glb ? 'vec4('+stream+'.x,1.-'+stream+'.y,0.,1.)' : 'vec4('+stream+',0.,1.)'
  } else throw Error('No vertex stream for '+name)
  return type+' '+name+' = '+type+'('+value+');'
}

export function adaptGLES(code: string, input: Inputs = {}) {
  const stages = code.split('#ifdef FRAGMENT')
  let vertex = unpack(stages[0]), fragment = unpack(stages[1])
  const extension=vertex.match(/^\s*#extension \w+ : require\s*/)?.[0]??''
  vertex=vertex.slice(extension.length)
  // The GLES soft particle fragment uses the same linearization for both inputs.
  // WebGL clip.z/w spans -1..1, whereas sampled depth is already in 0..1.
  if(fragment.includes('_SoftParticlesInvFN') && fragment.includes('_CameraDepthTexture')){
    vertex=vertex.replace(/(vs_TEXCOORD3\.zw = \w+\.zw;)/,'$1\n    vs_TEXCOORD3.z=0.5*(vs_TEXCOORD3.z+vs_TEXCOORD3.w);')
  }
  const precision = 'precision highp float;\nprecision highp int;\nprecision highp sampler2DArray;\n'
  if(input.native) return {vertexShader:extension+precision+vertex,fragmentShader:precision+fragment}
  const streams: string[] = []
  vertex = vertex.replace(/^\s*in\s+(?:(?:highp|mediump|lowp)\s+)?(vec[234])\s+(in_\w+);/gm,
    (_,type,name)=>{streams.push(attribute(name,type,input));return ''})
  // ES 3.1 procedural particles store 14 uints per instance. One row of R32UI
  // carries the same object transform, packed colour and texture sheet frame.
  vertex = vertex.replace(/struct unity_ParticleInstanceData_type\s*{[^}]*};\s*layout\([^)]*\) readonly buffer unity_ParticleInstanceData\s*{[^}]*};/,
    'uniform highp usampler2D r98ParticleWords;')
    .replace(/unity_ParticleInstanceData_buf\[(\w+)\]\.value\[([^\]]+)\]/g,
      'texelFetch(r98ParticleWords,ivec2($2,$1),0).r')
  let attributes = 'in vec3 position, normal;\nin vec4 tangent, color;\n' +
    (input.baked?'in vec4 uv, uv1, uv2, uv3;\n':'in vec2 uv, uv1;\n'+(input.particles?'':'in vec2 uv2, uv3;\n'))+'in vec3 uv4;\n' +
    'uniform mat4 r98MeshToObject;\nuniform mat3 r98NormalToObject;\n'
  let body = 'vec3 transformed=position, objectNormal=normal, objectTangent=tangent.xyz;\n'
  if (input.morph) {
    const {count,stride,normal} = input.morph
    attributes += '#define USE_MORPHTARGETS\n#define MORPHTARGETS_COUNT '+count+
      '\n#define MORPHTARGETS_TEXTURE_STRIDE '+stride+'\n'+(normal?'#define USE_MORPHNORMALS\n':'')+
      ShaderChunk.morphtarget_pars_vertex+'\n'
    body += ShaderChunk.morphtarget_vertex+'\n'+ShaderChunk.morphnormal_vertex+'\n'
  }
  if (input.skinned) {
    attributes += '#define USE_SKINNING\n#define USE_TANGENT\nin vec4 skinIndex,skinWeight;\n'+ShaderChunk.skinning_pars_vertex+'\n'
    body += ShaderChunk.skinbase_vertex+'\n'+ShaderChunk.skinnormal_vertex+'\n'+ShaderChunk.skinning_vertex+'\n'
  }
  if (input.particles) {
    attributes += 'in vec3 offset,axis0,axis1,axis2;\nin vec4 atlasRect,tint,particleColor,custom0,custom1;\n'
    body += 'transformed = mat3(axis0,axis1,axis2)*transformed + offset;\n'
    body += input.encodedTint?'vec4 instanceTint=vec4(pow(tint.rgb,vec3(2.2)),tint.a);\n':'vec4 instanceTint=tint;\n'
  }
  body += 'const vec3 r98Flip = vec3(-1.,1.,1.);\n' +
    'vec3 r98Position = (r98MeshToObject * vec4(transformed,1.)).xyz * r98Flip;\n' +
    'vec3 r98Normal = (r98NormalToObject * objectNormal) * r98Flip;\n' +
    'vec4 r98Tangent = vec4(mat3(r98MeshToObject) * objectTangent * r98Flip,-tangent.w);\n' + streams.join('\n')
  if (input.debug) {
    const target = fragment.match(/\bout (?:\w+ )?vec4 (SV_\w+);/)?.[1]
    if (!target) throw Error('No color output for material view')
    attributes += 'out vec4 rrUV,rrColor;\nout vec3 rrNormal;\nuniform mat3 rrWorldNormal;\n'
    body += '\nrrUV=vec4('+(input.particles?'uv*atlasRect.xy+atlasRect.zw':input.glb?'uv.x,1.-uv.y':'uv.xy')+','+
      (input.glb?'uv1.x,1.-uv1.y':'uv1.xy')+');rrColor='+(input.particles?'instanceTint*particleColor':'color')+
      ';rrNormal=rrWorldNormal*r98Normal;\n'
    if(fragment.includes('hlslcc_zcmp_MainLightShadowmapTexture')){
      fragment=fragment.replace(/(\b(u_xlat\w+(?:\.[xyzw])?) = \(\w+\) \? 1\.0 : \2;)/g,'$1\n    rrShadow=$2;')
    }
    fragment = 'in highp vec4 rrUV,rrColor;\nin highp vec3 rrNormal;\nuniform int rrView;\nfloat rrShadow=1.;\n'+
      'uniform sampler2D rrTexture,rrLightmap;\nuniform vec4 rrTexST,rrLightST;\nuniform vec3 rrMaterial;\n'+
      fragment.replace(/void main\(\)/,'void r98Fragment()')+
      '\nvoid main(){r98Fragment();if(rrView==0)return;\n'+
      'vec3 albedo=texture(rrTexture,rrUV.xy*rrTexST.xy+rrTexST.zw).rgb;\n'+
      'vec3 value=rrView==1?albedo:rrView==2?rrColor.rgb:rrView==3?normalize(rrNormal)*.5+.5:'+
      'rrView==4?vec3(fract(rrUV.xy),0.):rrView==5?vec3(fract(rrUV.zw),0.):'+
      'rrView==6?texture(rrLightmap,rrUV.zw*rrLightST.xy+rrLightST.zw).rgb:'+
      'rrView==7?'+target+'.rgb/max(albedo,vec3(1./255.)):rrView==8?rrMaterial:rrView==11?vec3(rrShadow):vec3(rrColor.a);\n'+
      target+'=vec4(value,1.);}\n'
  }
  vertex = extension+precision+attributes+vertex.replace(/void main\(\)\s*{/, 'void main(){\n'+body+'\n')
  return {vertexShader:vertex,fragmentShader:precision+fragment}
}
