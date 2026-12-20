import { jpAssets } from '../services/jpAssets'
import {
  GLSL3,
  Matrix3,
  Matrix4,
  MeshBasicMaterial,
  SRGBColorSpace,
  ShaderMaterial,
  TextureLoader,
  Vector4,
  type BufferGeometry,
  type Object3D,
  type Texture,
  type IUniform,
} from 'three'
import { applyUnitySampler, type UnityTextureSampler } from './ExUnityTexture'
import groups from '../data/jpExCharacterMaterials.json' with { type: 'json' }
import { unityPassState, type UnityRenderState } from './ExPassState'
import { bindExShadows, characterLights, exAdditionalLightColors, selectExRendererLights, type ActorMaterialValue } from './ExLighting'

interface MapInfo extends UnityTextureSampler {
  file: string
}
export interface ExMaterialProfile {
  bindings?: Record<string, ExMaterialProfile>
  castsShadow?: false
  state: UnityRenderState
  outline?: ExMaterialProfile
  mouthGrid?: [number, number]
  shader: string
  family: string
  values: Record<string, number | number[]>
  mainSampler?: UnityTextureSampler
  maps: Record<string, MapInfo>
}
type Stages = [string, string]
const base = jpAssets.camera
const known = new Set(groups)
const makotoMouthTiles = new Set([100, 101, 200, 201, 202, 203, 300, 301, 302, 303])
const profiles = new Map<string, Promise<Record<string, ExMaterialProfile>>>()
const programs = new Map<string, Promise<Stages>>()
const read = async <T>(path: string): Promise<T> => {
  const r = await fetch(base + 'characters/' + path + '.json')
  if (!r.ok) throw Error('effectLoadFailed')
  return r.json()
}
function cached<T>(map: Map<string, Promise<T>>, id: string, build: () => Promise<T>) {
  if (!map.has(id))
    map.set(
      id,
      build().catch((error) => {
        map.delete(id)
        throw error
      }),
    )
  return map.get(id)!
}

const reflectedDirections = new Set(['_ShadowLightDir', '_FakeLightDir'])

const rendererRoots = new WeakMap<Object3D, Object3D>()
export function bindExSkinRoot(mesh: Object3D, root: Object3D) {
  rendererRoots.set(mesh, root)
}

export function copyExSkinRoot(source: Object3D, target: Object3D, nodes: Map<Object3D,Object3D>) {
  const original = rendererRoots.get(source)
  const root = original && nodes.get(original)
  if (root) bindExSkinRoot(target, root)
}

function objectMatrices(source: string, nativeFragment = false) {
  // Skin attributes are already in glTF space. Fragment texture data keeps Unity's object axes.
  // For that data the forward transform is M*S and its inverse is S*inverse(M), S=diag(-1,1,1,1).
  return source
    .replace(/^.*(?:uniform|UNITY_UNIFORM)\s+vec4\s+hlslcc_mtx4x4unity_(?:ObjectToWorld|WorldToObject)\[4\];.*$/gm, '')
    .replace(/\bhlslcc_mtx4x4unity_ObjectToWorld\[(\d)\]/g, (_, column: string) =>
      nativeFragment && column === '0' ? '(-exObjectToWorld[0])' : `exObjectToWorld[${column}]`)
    .replace(/\bhlslcc_mtx4x4unity_WorldToObject\[(\d)\]/g, (_, column: string) =>
      nativeFragment ? `(vec4(-1.,1.,1.,1.)*exWorldToObject[${column}])` : `exWorldToObject[${column}]`)
}

export function skinExVertex(vertex: string) {
  // Feed the decoded GLES program the current GLB pose, including blend shapes and cloth.
  const chunks = ['common', 'morphtarget_pars_vertex', 'skinning_pars_vertex']
    .map((c) => '#include <' + c + '>')
    .join('\n')
  const body = [
    'beginnormal_vertex',
    'morphnormal_vertex',
    'skinbase_vertex',
    'skinnormal_vertex',
    'begin_vertex',
    'morphtarget_vertex',
    'skinning_vertex',
  ]
    .map((c) => '#include <' + c + '>')
    .join('\n')
  // Mesh attributes not authored by Unity repeat the previous UV stream.
  // The GLB holds its UV sets with the opposite vertical origin.
  const uvInputs = [...vertex.matchAll(/^\s*in\s+(?:highp|mediump)\s+(vec[234])\s+in_TEXCOORD([012]);/gm)]
  const uvDeclarations = uvInputs.filter(m => m[2] !== '0').map(m => `attribute vec2 exUv${m[2]};`).join('\n')
  const uvLocals = uvInputs.map(([, type, index]) => {
    const attr = index === '0' ? 'uv' : 'exUv' + index
    const extra = type === 'vec4' ? ',0.,1.' : type === 'vec3' ? ',0.' : ''
    return `${type} in_TEXCOORD${index} = ${type}(${attr}.x,1.-${attr}.y${extra});`
  }).join('\n')
  return (
    uvDeclarations + '\n' +
    'uniform mat4 exObjectToWorld, exWorldToObject, exMeshToObject;\nuniform mat3 exMeshNormalToObject;\n' +
    chunks +
    '\n' +
    objectMatrices(vertex)
      .replace(/^\s*in\s+(?:highp|mediump)\s+vec[234]\s+in_\w+;\s*$/gm, '')
      .replace(
        /void main\(\)\s*\{/,
        'void main(){\n' +
          body +
          `
      vec4 in_POSITION0 = exMeshToObject * vec4(transformed,1.);
      vec3 in_NORMAL0 = exMeshNormalToObject * objectNormal;
      #ifdef USE_TANGENT
        vec4 in_TANGENT0 = vec4(mat3(exMeshToObject) * objectTangent,tangent.w);
      #endif
      ${uvLocals}
      vec4 in_COLOR0 = vec4(1.);
      #ifdef USE_COLOR_ALPHA
        in_COLOR0 = color;
      #elif defined(USE_COLOR)
        in_COLOR0.rgb = color;
      #endif
    `,
      )
      .replace(
        /^.*(?:uniform|UNITY_UNIFORM)\s+vec4\s+hlslcc_mtx4x4unity_MatrixVP\[4\];.*$/gm,
        '',
      )
      .replace(/\bhlslcc_mtx4x4unity_MatrixVP\[(\d)\]/g, '(projectionMatrix*viewMatrix)[$1]')
      .replace(/^.*(?:uniform|UNITY_UNIFORM)\s+vec4\s+hlslcc_mtx4x4unity_MatrixV\[4\];.*$/gm, '')
      .replace(/\bhlslcc_mtx4x4unity_MatrixV\[(\d)\]/g, 'viewMatrix[$1]')
      .replace(/\b_WorldSpaceCameraPos\./g, 'cameraPosition.')
  )
}

type UniformValue = number | Vector4
type EyeRegions = [Vector4, Vector4]

function irisRegion(geometry: BufferGeometry, start: number, end: number, side: number, unityUV: boolean) {
  const { uv, position } = geometry.attributes
  const index = geometry.index
  const vertices = new Map<number, { parent: number; u: number; v: number }>()
  const triangles: { root: number; area: number; alignment: number }[] = []
  const find = (id: number): number => {
    const vertex = vertices.get(id)!
    if (vertex.parent !== id) vertex.parent = find(vertex.parent)
    return vertex.parent
  }
  const weld = (u: number, v: number) => {
    const id = Math.round(u * 10000) + 65536 * Math.round(v * 10000)
    if (!vertices.has(id)) vertices.set(id, { parent: id, u, v })
    return id
  }
  for (let i = start; i + 2 < end; i += 3) {
    const a = index?.getX(i) ?? i, b = index?.getX(i + 1) ?? i + 1, c = index?.getX(i + 2) ?? i + 2
    const ax = position.getX(a), bx = position.getX(b), cx = position.getX(c)
    if ((ax + bx + cx) * side <= 0) continue
    const au = uv.getX(a), bu = uv.getX(b), cu = uv.getX(c)
    const av = uv.getY(a), bv = uv.getY(b), cv = uv.getY(c)
    // The bottom-left quarter of the atlas belongs to the animated mouth.
    if (Math.max(au, bu, cu) <= 0.25 && Math.min(av, bv, cv) >= 0.75) continue
    const area = Math.abs((bu - au) * (cv - av) - (cu - au) * (bv - av)) / 2
    if (area < 1e-8) continue
    const root = find(weld(au, av))
    vertices.get(find(weld(bu, bv)))!.parent = root
    vertices.get(find(weld(cu, cv)))!.parent = root
    const alignment = (au - bu) * (ax - bx) + (bu - cu) * (bx - cx) + (cu - au) * (cx - ax)
    triangles.push({ root, area, alignment })
  }
  const islands = new Map<number, { area: number; alignment: number; box: Vector4 }>()
  for (const { root, area, alignment } of triangles) {
    const id = find(root)
    const island = islands.get(id) ?? { area: 0, alignment: 0, box: new Vector4(1, 1, 0, 0) }
    island.area += area
    island.alignment += alignment
    islands.set(id, island)
  }
  for (const [id, { u, v }] of vertices) {
    const { box } = islands.get(find(id))!
    box.set(Math.min(box.x, u), Math.min(box.y, v), Math.max(box.z, u), Math.max(box.w, v))
  }
  const iris = [...islands.values()].sort((a, b) => b.area - a.area)[0]
  // Sclera and glints generally sample small swatches. The iris uses a large UV island.
  if (!iris || iris.area < 0.06) return undefined
  const { box, alignment } = iris
  if (alignment < 0) [box.x, box.z] = [box.z, box.x]
  if (unityUV) [box.y, box.w] = [1 - box.y, 1 - box.w]
  return box
}

function splitIris(regions: EyeRegions) {
  const [left, right] = regions
  return Math.abs(left.x + left.z - right.x - right.z) > 0.4 ||
    Math.abs(left.y + left.w - right.y - right.w) > 0.4
}

interface MouthAtlas {
  original: MeshBasicMaterial
  uv: Vector4
  bind: Vector4
  sampler: IUniform<Texture>
  texture: Texture
  eyes?: {
    sampler: IUniform<Texture>; texture: Texture; borrowed: IUniform<boolean>
    liftSclera: IUniform<boolean>; grayPadding: boolean; unityUV: boolean
    iris?: EyeRegions; actorIris: IUniform<EyeRegions>; donorIris: IUniform<EyeRegions>; remapIris: IUniform<boolean>
  }
  columns: number
  rows: number
  tiles?: ReadonlySet<number>
}

function hasEyeTexture(atlas: MouthAtlas) {
  return !!atlas.eyes && atlas.eyes.texture.width > 1
}

function hasMouthTexture(atlas: MouthAtlas) {
  return !!atlas.eyes && atlas.texture.width > 1
}

export interface FaceTextureSupport {
  receive: boolean
  eyes: boolean
  mouth: boolean
}
export const borrowedScleraShader = `
uniform sampler2D exActorEyes;
uniform bool exBorrowedEyes;
uniform bool exLiftBorrowedSclera;
uniform bool exRemapIris;
uniform vec4 exActorIris[2];
uniform vec4 exDonorIris[2];
varying highp float exEyeX;
vec4 exSampleEye(sampler2D atlas, vec2 uv, float bias) {
  if (exBorrowedEyes) {
    vec4 own = texture(exActorEyes, uv, bias);
    vec2 donorUV = uv;
    if (exRemapIris) {
      int side = exEyeX < 0.0 ? 0 : 1;
      vec4 source = exActorIris[side];
      vec2 irisUV = (uv - source.xy) / (source.zw - source.xy);
      if (any(lessThan(irisUV, vec2(-0.001))) || any(greaterThan(irisUV, vec2(1.001)))) return own;
      vec4 target = exDonorIris[side];
      donorUV = mix(target.xy, target.zw, irisUV);
    }
    vec4 color = texture(atlas, donorUV, bias);
    float low = min(color.r, min(color.g, color.b));
    float high = max(color.r, max(color.g, color.b));
    float neutral = 1.0 - smoothstep(0.012, 0.045, high - low);
    // The actor's white swatches can land on dark padding in the donor's atlas.
    float white = smoothstep(0.76, 0.9, min(own.r, min(own.g, own.b)));
    color.rgb = mix(color.rgb, own.rgb, white * neutral);
    if (exLiftBorrowedSclera) {
      float padding = smoothstep(0.015, 0.145, low) * neutral;
      color.rgb = mix(color.rgb, vec3(1.0), padding);
    }
    return color;
  }
  return texture(atlas, uv, bias);
}
vec4 exSampleEye(sampler2D atlas, vec2 uv) { return exSampleEye(atlas, uv, 0.0); }
`

function saveUniform(uniform: IUniform): UniformValue {
  return typeof uniform.value === 'number' ? uniform.value : uniform.value.clone()
}
function restoreUniform(uniform: IUniform, value: UniformValue) {
  if (typeof value === 'number') uniform.value = value
  else uniform.value.copy(value)
}
function applyProperty(uniform: IUniform, row: ActorMaterialValue) {
  if (typeof uniform.value === 'number') uniform.value = row.value[0]
  else if (row.channel !== undefined) {
    const sign = row.channel === 0 && reflectedDirections.has(row.property) ? -1 : 1
    uniform.value.setComponent(row.channel, sign * row.value[0])
  } else {
    uniform.value.fromArray(row.value)
    if (reflectedDirections.has(row.property)) uniform.value.x *= -1
  }
}
function drawsRenderer(mesh: Object3D, path: string[]) {
  for (let part: Object3D | null = mesh; part; part = part.parent) {
    let node: Object3D | null = part, i = path.length - 1
    while (i >= 0 && node && (node.userData.name ?? node.name) === path[i]) {
      i--
      node = node.parent
    }
    if (i < 0) return true
  }
  return false
}

function actorPartSelector(name: string, family: string) {
  if (/(?:^|_)hair(?:_|\d|$)/.test(name) || /^MX\/C-Hair(?:\b|-|\/)/.test(family)) return '_hair'
  if (/(?:^|_)eyebrow(?:_|\d|$)/.test(name) || /^MX\/C-Eyebrow(?:\b|-|\/)/.test(family)) return '_eyebrow'
  if (/(?:^|_)face(?:_|\d|$)/.test(name) || /^MX\/C-Face(?:\b|-|\/)/.test(family)) return '_face'
  if (/(?:^|_)body(?:_|\d|$)/.test(name)) return '_body'
  if (/^MX\/C-(?:General|Simple)(?:\b|-|\/)/.test(family) &&
    /(?:^|_)(?:frill|alpha|cloth|dress|skirt|coat|jacket|cloak|cape|wing|wings|tail|ribbon|hat|cap|glass|glasses|acc|armor|arms|sleeve|collar|shoe|shoes|sock|socks|stocking)(?:_|\d|$)/.test(name))
    return '_body'
  return undefined
}

// The EX post stack normally encodes the final image. With scenery off, these
// materials draw directly to the canvas. Three chooses sRGB for that surface
// and an identity transform for linear render targets (including the EX pass).
export function exOutputColor(fragment: string) {
  const output = fragment.match(/\bout\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(SV_Target0)\b/i)?.[1]
  if (!output) return fragment
  return fragment.replace(/void\s+main\s*\(\s*\)/, 'void exCharacterLinear()') +
    `\nvoid main(){ exCharacterLinear(); ${output} = linearToOutputTexel(${output}); }`
}

export class ExCharacterMaterials {
  constructor(private readonly rig?: string) {}
  recastShot?: string
  readonly depthReaders: ShaderMaterial[] = []
  readonly time = new Vector4()
  private textures = new Map<string, Promise<Texture>>()
  private materials = new Map<MeshBasicMaterial, ShaderMaterial>()
  private outlines = new Map<MeshBasicMaterial, ShaderMaterial>()
  private mouthAtlases: MouthAtlas[] = []
  private restored = new Map<IUniform, number | Vector4>()
  private names = new Map<string, ShaderMaterial[]>()
  private disposed = false
  private scoped = new Map<ShaderMaterial, {
    rest: Map<IUniform, UniformValue>
    rows: { path: string[]; uniform: IUniform; row: ActorMaterialValue }[]
  }>()
  setActorProperties(values: ActorMaterialValue[]) {
    for (const [uniform, rest] of this.restored) restoreUniform(uniform, rest)
    this.scoped.clear()
    for (const row of values) {
      const materials =
        this.names.get(row.target) ?? (row.exact ? undefined : this.names.get(row.target.slice(row.target.lastIndexOf('_'))))
      if (!materials) continue
      const path = row.renderer?.split('/')
      for (const mat of materials) {
        const uniform = mat.uniforms[row.property]
        if (!uniform || (typeof uniform.value !== 'number' && !(uniform.value instanceof Vector4))) continue
        if (!this.restored.has(uniform)) this.restored.set(uniform, saveUniform(uniform))
        if (path && path[0] === this.rig) {
          let pending = this.scoped.get(mat)
          if (!pending) this.scoped.set(mat, pending = { rest: new Map(), rows: [] })
          pending.rows.push({ path, uniform, row })
        } else applyProperty(uniform, row)
      }
    }
    for (const pending of this.scoped.values()) {
      for (const { uniform } of pending.rows) {
        if (!pending.rest.has(uniform)) pending.rest.set(uniform, saveUniform(uniform))
      }
    }
  }
  private findFaceAtlas(matches: (atlas: MouthAtlas) => boolean) {
    // Face-shaded props can have their own atlas, even when the real face is missing a texture.
    const hasIris = this.mouthAtlases.some(atlas => atlas.eyes?.iris)
    return this.mouthAtlases.find(atlas => (!hasIris || atlas.eyes?.iris) && matches(atlas))
  }
  get faceTextureSupport(): FaceTextureSupport {
    return {
      receive: this.mouthAtlases.some(atlas => !!atlas.eyes),
      eyes: !!this.findFaceAtlas(hasEyeTexture),
      mouth: !!this.findFaceAtlas(hasMouthTexture),
    }
  }
  setMouthTile(tile: number | null, cueSource?: ExCharacterMaterials, eyes?: ExCharacterMaterials, mouth?: ExCharacterMaterials) {
    const index = Math.abs(tile ?? 0)
    const column = index % 100, row = Math.floor(index / 100)
    const flipped = tile !== null && (tile < 0 || Object.is(tile, -0))
    const containsTile = (atlas: MouthAtlas) => column < atlas.columns && row < atlas.rows && (!atlas.tiles || atlas.tiles.has(index))
    const cueAtlas = tile === null ? undefined
      : cueSource?.findFaceAtlas(atlas => hasMouthTexture(atlas) && containsTile(atlas))
    const eyeAtlas = eyes?.findFaceAtlas(hasEyeTexture)
    const mouthAtlas = mouth?.findFaceAtlas(hasMouthTexture)
    const hasActorIris = !!(cueAtlas || eyeAtlas || mouthAtlas) && this.mouthAtlases.some(atlas => atlas.eyes?.iris)
    for (const atlas of this.mouthAtlases) {
      const isProp = hasActorIris && atlas.eyes && !atlas.eyes.iris
      const faceEyes = atlas.eyes && !isProp ? eyeAtlas?.eyes : undefined
      const faceMouth = atlas.eyes && !isProp ? mouthAtlas : undefined
      if (atlas.eyes) {
        atlas.eyes.sampler.value = faceEyes?.texture ?? atlas.eyes.texture
        atlas.eyes.borrowed.value = !!faceEyes
        atlas.eyes.liftSclera.value = !!faceEyes?.grayPadding
        const actorIris = atlas.eyes.iris, donorIris = faceEyes?.iris
        atlas.eyes.remapIris.value = !!(actorIris && donorIris && (splitIris(actorIris) || splitIris(donorIris)))
        if (donorIris) atlas.eyes.donorIris.value = donorIris
      }
      const preferred = faceMouth ?? atlas
      // A borrowed cue can address a larger atlas. Use the donor's tile and
      // scale together when that cell does not exist in the actor's atlas.
      const source = tile === null ? undefined : containsTile(preferred) ? preferred : faceMouth || isProp ? undefined : cueAtlas
      if (!source) {
        atlas.sampler.value = preferred.texture
        atlas.uv.copy(preferred.bind)
        continue
      }
      atlas.sampler.value = source.texture
      atlas.uv.set(
        (flipped ? -1 : 1) * Math.abs(source.bind.x),
        source.bind.y,
        (column + Number(flipped)) / source.columns,
        row / source.rows,
      )
    }
  }
  get(material: MeshBasicMaterial) {
    return this.materials.get(material)
  }
  bindEyeGeometry(material: MeshBasicMaterial, geometry: BufferGeometry, materialIndex?: number) {
    const eyes = this.mouthAtlases.find(atlas => atlas.original === material)?.eyes
    if (!eyes || eyes.iris || !geometry.attributes.uv || !geometry.attributes.position) return
    const group = materialIndex === undefined ? undefined : geometry.groups.find(group => group.materialIndex === materialIndex)
    if (materialIndex !== undefined && !group) return
    const start = group?.start ?? 0
    const end = group ? start + group.count : geometry.index?.count ?? geometry.attributes.position.count
    const left = irisRegion(geometry, start, end, -1, eyes.unityUV)
    const right = irisRegion(geometry, start, end, 1, eyes.unityUV)
    if (left && right) eyes.actorIris.value = eyes.iris = [left, right]
  }
  outline(original: MeshBasicMaterial) {
    return this.outlines.get(original)
  }
  async prepare(original: MeshBasicMaterial) {
    const name = original.name.toLowerCase(),
      group = name.split('_')[0]
    if (!known.has(group) || this.materials.has(original)) return
    const base = (await cached(profiles, group, () => read<Record<string, ExMaterialProfile>>(group)))[name]
    if (!base || this.disposed) return
    const binding = original.userData.jpMaterial
    const profile = Array.isArray(binding) ? base.bindings?.[binding.join(':').toLowerCase()] ?? base : base
    const part = actorPartSelector(name, profile.family)
    await Promise.all([
      this.preparePass(original, profile, this.materials, false, part),
      profile.outline && this.preparePass(original, profile.outline, this.outlines, false, part),
    ])
  }
  async prepareVariant(profile: ExMaterialProfile & { name: string }) {
    const token = new MeshBasicMaterial()
    token.name = profile.name
    const part = actorPartSelector(profile.name.toLowerCase(), profile.family)
    await Promise.all([
      this.preparePass(token, profile, this.materials, true, part),
      profile.outline && this.preparePass(token, profile.outline, this.outlines, true, part),
    ])
    return token
  }
  private async preparePass(
    original: MeshBasicMaterial,
    profile: ExMaterialProfile,
    bindings: Map<MeshBasicMaterial, ShaderMaterial>,
    nativeDiffuse = false,
    part?: string,
  ) {
    const [vs, fs] = await cached(programs, profile.shader, () => read<Stages>(profile.shader))
    const uniforms: Record<string, IUniform> = { ...characterLights }
    for (const [k, v] of Object.entries(profile.values))
      uniforms[k] = { value: typeof v === 'number' ? v : new Vector4().fromArray(v) }
    // CharacterLight writes these globals after the material defaults.
    Object.assign(uniforms, characterLights)
    await Promise.all(
      Object.entries(profile.maps).map(async ([k, info]) => {
        uniforms[k] = {
          value: await cached(this.textures, JSON.stringify(info), async () => {
            const texture = await new TextureLoader().loadAsync(base + info.file)
            texture.flipY = true
            await applyUnitySampler(texture, info, base)
            if (this.disposed) texture.dispose()
            return texture
          }),
        }
      }),
    )
    if (this.disposed || bindings.has(original)) return
    if (original.map) {
      const map = original.map
      const diffuse = await cached(this.textures, map.uuid + JSON.stringify(profile.mainSampler), async () => {
        const texture = map.clone()
        if (profile.mainSampler) await applyUnitySampler(texture, profile.mainSampler, base)
        else {
          texture.colorSpace = SRGBColorSpace
          texture.needsUpdate = true
        }
        return texture
      })
      if (this.disposed) return
      uniforms._MainTex = { value: diffuse }
    }
    uniforms._GlobalMipBias = { value: [0, 1] }
    if (/\b_Time\b/.test(vs + fs)) uniforms._Time = { value: this.time }
    // Local light directions follow the same X reflection as the GLB positions and normals.
    for (const name of reflectedDirections) {
      const direction = uniforms[name]?.value
      if (direction instanceof Vector4) direction.x *= -1
    }
    // The original fragment math uses Unity UVs. Only the GLB diffuse sampler uses glTF's top-left origin.
    // Hair gloss and the cut-in face distance field also use the object basis in the fragment stage.
    const nativeFragment = exOutputColor(objectMatrices(fs, true).replace(/\b_WorldSpaceCameraPos\./g, 'cameraPosition.'))
    const fragment = nativeDiffuse ? nativeFragment : nativeFragment.replace(/texture\(_MainTex,\s*(\w+\.xy)(?=[,)])/g, 'texture(_MainTex, vec2($1.x,1.-$1.y)')
    const eyeSampler = profile.family === 'MX/C-EyesMouth' ? uniforms._MainTex : undefined
    const borrowed = { value: false }
    const liftSclera = { value: false }
    const remapIris = { value: false }
    const actorIris = { value: [new Vector4(), new Vector4()] as EyeRegions }
    const donorIris = { value: [new Vector4(), new Vector4()] as EyeRegions }
    if (eyeSampler) {
      uniforms.exEyeUnityUV = { value: nativeDiffuse }
      uniforms.exActorEyes = { value: eyeSampler.value }
      uniforms.exBorrowedEyes = borrowed
      uniforms.exLiftBorrowedSclera = liftSclera
      uniforms.exRemapIris = remapIris
      uniforms.exActorIris = actorIris
      uniforms.exDonorIris = donorIris
    }
    const vertex = nativeDiffuse ? skinExVertex(vs) : skinExVertex(vs).replace(
      /textureLod\(_MainTex,\s*(\w+\.xy),/g,
      'textureLod(_MainTex, vec2($1.x,1.-$1.y),',
    )
    const material = new ShaderMaterial({
      defines: vs.includes('in_TANGENT0') ? { USE_TANGENT: 1 } : {},
      name: profile.family + '/' + original.name,
      glslVersion: GLSL3,
      uniforms,
      vertexShader: eyeSampler ? 'varying highp float exEyeX;\n' + vertex.replace('void main(){', 'void main(){\nexEyeX = position.x;') : vertex,
      fragmentShader: 'uniform highp mat4 exObjectToWorld, exWorldToObject;\n' + (eyeSampler
        ? borrowedScleraShader + fragment.replace(/\btexture\(_MainTex,/g, 'exSampleEye(_MainTex,')
        : fragment),
      ...unityPassState(profile.state),
      vertexColors: true,
      toneMapped: false,
    })
    if (/\b_CameraDepthTexture\b/.test(fs)) {
      uniforms._CameraDepthTexture = { value: null }
      uniforms._CameraDepthTexture_TexelSize = { value: new Vector4() }
      uniforms._RTHandleScale = { value: new Vector4(1, 1, 1, 1) }
      uniforms._ZBufferParams = { value: new Vector4() }
      this.depthReaders.push(material)
    }
    material.userData.exCastsShadow = profile.castsShadow !== false
    material.shadowSide = material.side
    material.userData.exExtraUvs = /\bin_TEXCOORD[12]\b/.test(vs)
    material.userData.unityQueue = profile.state.renderQueue
    if (fs.includes('sampler2DShadow hlslcc_zcmp_MainLightShadowmapTexture')) bindExShadows(material)
    if (/\bhlslcc_mtx4x4unity_MatrixInvV\b|\b_ProjectionParams\b|\b_ScreenParams\b/.test(vs + fs)) {
      uniforms.hlslcc_mtx4x4unity_MatrixInvV = { value: new Float32Array(16) }
      uniforms.hlslcc_mtx4x4glstate_matrix_projection = { value: new Float32Array(16) }
      uniforms._ScreenParams = { value: new Vector4() }
      uniforms._ProjectionParams = { value: new Vector4() }
      const viewport = new Vector4()
      const prior = material.onBeforeRender.bind(material)
      material.onBeforeRender = (...args) => {
        prior(...args)
        const [renderer, , camera] = args
        renderer.getCurrentViewport(viewport)
        const { z: w, w: h } = viewport
        uniforms._ScreenParams.value.set(w, h, 1 + 1 / w, 1 + 1 / h)
        if ('near' in camera && 'far' in camera) {
          const near = Number(camera.near),
            far = Number(camera.far)
          uniforms._ProjectionParams.value.set(1, near, far, 1 / far)
        }
        uniforms.hlslcc_mtx4x4unity_MatrixInvV.value.set(camera.matrixWorld.elements)
        uniforms.hlslcc_mtx4x4glstate_matrix_projection.value.set(camera.projectionMatrix.elements)
      }
    }
    const objectToWorld = new Matrix4(), worldToObject = new Matrix4()
    const meshToObject = new Matrix4(), meshNormalToObject = new Matrix3()
    Object.assign(uniforms, {
      exObjectToWorld: { value: objectToWorld }, exWorldToObject: { value: worldToObject },
      exMeshToObject: { value: meshToObject }, exMeshNormalToObject: { value: meshNormalToObject },
    })
    const hasLightList = fs.includes('unity_LightIndices')
    const lightColors = { value: characterLights._AdditionalLightsColor.value }
    uniforms._AdditionalLightsColor = lightColors
    if (hasLightList) {
      uniforms.unity_LightData = { value: new Vector4() }
      uniforms.unity_LightIndices = { value: new Float32Array(8) }
    }
    const updatePass = material.onBeforeRender.bind(material)
    material.onBeforeRender = (...args) => {
      updatePass(...args)
      const object = args[4]
      const pending = this.scoped.get(material)
      if (pending) {
        for (const [uniform, value] of pending.rest) restoreUniform(uniform, value)
        for (const { path, uniform, row } of pending.rows) {
          if (drawsRenderer(object, path)) applyProperty(uniform, row)
        }
      }
      // Native skinned draws use the renderer's animated root bone. Three has
      // already skinned the VBO in mesh space, so change basis without moving the mesh.
      const root = rendererRoots.get(object)
      if (root && root.matrixWorld.determinantAffine() !== 0) {
        objectToWorld.copy(root.matrixWorld)
        worldToObject.copy(objectToWorld).invert()
        meshToObject.multiplyMatrices(worldToObject, object.matrixWorld)
        meshNormalToObject.getNormalMatrix(meshToObject)
      } else {
        objectToWorld.copy(object.matrixWorld)
        worldToObject.copy(objectToWorld).invert()
        meshToObject.identity()
        meshNormalToObject.identity()
      }
      if (hasLightList) selectExRendererLights(this.rig, object.userData.name ?? object.name,
        uniforms.unity_LightData.value, uniforms.unity_LightIndices.value,
        objectToWorld.elements[12], objectToWorld.elements[13], objectToWorld.elements[14])
      lightColors.value = exAdditionalLightColors(this.recastShot)
      material.uniformsNeedUpdate = true
    }
    const name = original.name.toLowerCase()
    const uv = uniforms._MouthTileTex_ST?.value, sampler = uniforms._MouthTileTex
    if (uv instanceof Vector4 && sampler && profile.mouthGrid) {
      const [columns, rows] = profile.mouthGrid
      const tiles = name === 'ch0079_eyemouth' ? makotoMouthTiles : undefined
      // Tsurugi's iris cards are smaller than the other actors' eye surfaces.
      // Her gray atlas padding shows over their sclera when using their UVs.
      const eyes = eyeSampler && { sampler: eyeSampler, texture: eyeSampler.value, borrowed, liftSclera,
        grayPadding: name === 'tsurugi_original_eyemouth', unityUV: nativeDiffuse, actorIris, donorIris, remapIris }
      if (columns > 0 && rows > 0)
        this.mouthAtlases.push({ original, uv, bind: uv.clone(), sampler, texture: sampler.value, eyes, columns, rows, tiles })
    }
    bindings.set(original, material)
    const selectors = new Set([name, name.slice(name.lastIndexOf('_'))])
    if (part) selectors.add(part)
    if (bindings === this.materials) selectors.add(profile.family)
    for (const key of selectors) {
      const list = this.names.get(key)
      if (list) list.push(material)
      else this.names.set(key, [material])
    }
  }
  dispose() {
    this.disposed = true
    this.depthReaders.length = 0
    this.mouthAtlases.length = 0
    for (const mat of this.materials.values()) mat.dispose()
    for (const mat of this.outlines.values()) mat.dispose()
    for (const tex of this.textures.values())
      void tex.then(
        (t) => t.dispose(),
        () => {},
      )
  }
}
