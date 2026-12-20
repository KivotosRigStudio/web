import type { RecastScene } from './recastCatalog'

type Range = [number, number]
type MapSpec = [string, number, number, number, number]
export interface ParticleSampler { linear: boolean; clampU: boolean; clampV: boolean; point: boolean }
export interface ParticleShader {
  inputs: string[]
  vertex: string
  fragment: string
  src: 1 | 2 | 5
  dst: 0 | 1 | 10
  cull: 0 | 1 | 2
  depthWrite: boolean
  depthTest: boolean
  params: Record<string, number | number[]>
  textures: Record<string, string>
  sampling: Record<string, ParticleSampler>
}
interface Geometry {
  color?: Range
  position: Range
  uv: Range
  uv1?: Range
  index: Range
  groups: number[]
  bones?: number
  skinIndex?: Range
  skinWeight?: Range
}
interface Style {
  color: [number, number, number]
  opacity: number
  alphaTest: number
  blend: boolean
  double: boolean
  toon?: [number, number, number, number]
  display?: boolean
  map?: MapSpec
  light?: MapSpec
}
interface Header {
  version: 1
  fps: number
  frames: number
  sky: [string, string, string] | null
  sunDirection?: [number, number, number]
  panorama?: string
  distance?: string
  haze?: string
  iris?: Range[]
  lights?: { sun: boolean; active: Range[]; samples: Range; cone?: Range; shadow?: Range }[]
  particles?: { shader?: ParticleShader; custom?: Range; uvFrames?: Range; maskMap?: string; additive?: boolean; maskRed?: boolean
    file: string; camera?: boolean; role?: string; bone?: string; mesh?: number; basis?: Range; distort?: boolean; samples: Range }[]
  post?: { kind: string; active: Range[]; weight?: number; weightKeys?: number[][]
    params: import('../engine/ExLighting').PostFrame[string] }[]
  geometry: Geometry[]
  materials: Style[]
  items: { mesh: number; materials: number[]; active: Range[]; matrices: Range }[]
}

const textureFile = /^[a-f0-9]{2}\/[a-f0-9]{24}\.webp$/
export const backgroundFile = (value: unknown) => typeof value === 'string' &&
  /^[a-f0-9]{2}\/[a-f0-9]{24}\.bg\.gz$/.test(value)
const natural = (x: number) => Number.isSafeInteger(x) && x >= 0

function check(value: unknown): asserts value {
  if (!value) throw Error('invalid_recast_background')
}

/** Offsets and lengths are 32-bit words from the end of the padded JSON header. */
export function parseBackground(buffer: ArrayBuffer, duration: number) {
  check(buffer.byteLength >= 8 && buffer.byteLength % 4 === 0)
  const start = new DataView(buffer).getUint32(0, true) + 4
  check(start % 4 === 0 && start <= buffer.byteLength)
  const data: Header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4)))
  check(data?.version === 1 && natural(data.fps) && data.fps > 0 && data.fps <= 240 &&
    data.frames === Math.round(duration * data.fps) + 1 &&
    (data.sky === null || Array.isArray(data.sky) && data.sky.length === 3 && data.sky.every(c => /^#[a-f0-9]{6}$/i.test(c))) &&
    Array.isArray(data.geometry) && Array.isArray(data.materials) &&
    Array.isArray(data.items) && (data.items.length > 0 || !!data.lights?.length ||
      !!data.particles?.length || !!data.post?.length))
  if (data.sunDirection) check(data.sunDirection.length === 3 && data.sunDirection.every(Number.isFinite))
  const range = (v: Range, stride: number) => {
    check(Array.isArray(v) && v.length === 2 && v.every(natural) && v[1] > 0 && v[1] % stride === 0 &&
      start + (v[0] + v[1]) * 4 <= buffer.byteLength)
  }
  const floats = ([offset, count]: Range) => new Float32Array(buffer, start + offset * 4, count)
  const indices = ([offset, count]: Range) => new Uint32Array(buffer, start + offset * 4, count)
  const files = new Set<string>()
  const windows = (ranges: Range[]) => Array.isArray(ranges) && ranges.length > 0 &&
    ranges.every((v, i) => Array.isArray(v) && v.length === 2 && v.every(natural) &&
      v[1] > v[0] && v[1] <= data.frames && (i === 0 || v[0] >= ranges[i - 1][1]))
  for (const file of [data.panorama, data.distance, data.haze]) {
    if (file === undefined) continue
    check(typeof file === 'string' && textureFile.test(file))
    files.add(file)
  }
  for (const light of data.lights ?? []) {
    range(light.samples, 8)
    if (light.shadow) {
      range(light.shadow, 3)
      check(light.sun && [3, data.frames * 3].includes(light.shadow[1]) && floats(light.shadow).every(Number.isFinite))
    }
    if (light.cone) {
      range(light.cone, 5)
      check(!light.sun && [5, data.frames * 5].includes(light.cone[1]) && floats(light.cone).every(Number.isFinite))
    }
    check(typeof light.sun === 'boolean' && windows(light.active) &&
      [8, data.frames * 8].includes(light.samples[1]) && floats(light.samples).every(Number.isFinite))
  }
  for (const clip of data.post ?? []) {
    check(['mxBlur','motion','dof','chromatic','color','grain','bloom','vignette'].includes(clip.kind) &&
      windows(clip.active) && !!clip.params && typeof clip.params === 'object')
    if (clip.weight !== undefined) check(Number.isFinite(clip.weight))
    if (clip.weightKeys !== undefined) {
      const keys = clip.weightKeys
      check(Array.isArray(keys) && keys.length > 0 && keys.every((key, i) => Array.isArray(key) &&
        key.length === 2 && natural(key[0]) && key[0] < data.frames && Number.isFinite(key[1]) &&
        (!i || key[0] > keys[i - 1][0])))
    }
    const mask = clip.params.maskTexture
    if (mask !== undefined) {
      check(typeof mask === 'string' && textureFile.test(mask))
      files.add(mask)
    }
  }
  for (const layer of data.particles ?? []) {
    check(layer.camera === undefined || typeof layer.camera === 'boolean')
    if (layer.mesh !== undefined) check(natural(layer.mesh) && !!data.geometry[layer.mesh])
    if (layer.role !== undefined || layer.bone !== undefined)
      check(!layer.camera && typeof layer.role === 'string' && typeof layer.bone === 'string')
    check(layer.distort === undefined || typeof layer.distort === 'boolean')
    range(layer.samples, 10)
    if (layer.uvFrames) {
      range(layer.uvFrames, 4)
      check(layer.basis && layer.uvFrames[1] === layer.samples[1] / 10 * 4 && floats(layer.uvFrames).every(Number.isFinite))
      if (layer.maskMap) {
        check(textureFile.test(layer.maskMap))
        files.add(layer.maskMap)
      }
    }
    if (layer.shader) {
      const shader = layer.shader
      check(layer.uvFrames && layer.basis && typeof shader.vertex === 'string' &&
        typeof shader.fragment === 'string' && Array.isArray(shader.inputs) &&
        [1, 2, 5].includes(shader.src) && [0, 1, 10].includes(shader.dst))
      for (const [name, file] of Object.entries(shader.textures)) {
        check(shader.sampling?.[name] && textureFile.test(file))
        files.add(file)
      }
      if (layer.custom) {
        range(layer.custom, 8)
        check(layer.custom[1] === layer.samples[1] / 10 * 8 && floats(layer.custom).every(Number.isFinite))
      }
    }
    if (layer.basis) {
      range(layer.basis, 9)
      check(layer.mesh !== undefined && layer.basis[1] === layer.samples[1] / 10 * 9 &&
        floats(layer.basis).every(Number.isFinite))
    }
    check(typeof layer.file === 'string' && (layer.file === 'soft' || textureFile.test(layer.file)))
    if (layer.file !== 'soft') files.add(layer.file)
    const samples = floats(layer.samples)
    check(samples.every(Number.isFinite))
    for (let i = 0; i < samples.length; i += 10) {
      check(natural(samples[i]) && samples[i] < data.frames && (!i || samples[i - 10] <= samples[i]))
    }
  }
  if (data.iris !== undefined) check(data.haze && windows(data.iris))
  for (const mat of data.materials) {
    check(mat && Array.isArray(mat.color) && mat.color.length === 3 && mat.color.every(Number.isFinite) &&
      Number.isFinite(mat.opacity) && Number.isFinite(mat.alphaTest) &&
      typeof mat.blend === 'boolean' && typeof mat.double === 'boolean' &&
      (mat.display === undefined || (mat.display === true && !!mat.map)))
    if (mat.toon) check(data.sunDirection && mat.toon.length === 4 && mat.toon.every(Number.isFinite))
    for (const ref of [mat.map, mat.light]) {
      if (ref === undefined) continue
      check(Array.isArray(ref) && ref.length === 5 && typeof ref[0] === 'string' &&
        textureFile.test(ref[0]) && ref.slice(1).every(Number.isFinite))
      files.add(ref[0])
    }
  }
  for (const geo of data.geometry) {
    check(geo)
    range(geo.position, 3)
    range(geo.index, 3)
    const count = geo.position[1] / 3
    check(floats(geo.position).every(Number.isFinite) && indices(geo.index).every(i => i < count))
    for (const uv of [geo.uv, ...(geo.uv1 ? [geo.uv1] : [])]) {
      range(uv, 2)
      check(uv[1] === count * 2 && floats(uv).every(Number.isFinite))
    }
    if (geo.color) {
      range(geo.color, 4)
      check(geo.color[1] === count * 4 && floats(geo.color).every(Number.isFinite))
    }
    if (geo.bones !== undefined || geo.skinIndex || geo.skinWeight) {
      const bones = geo.bones
      check(bones && natural(bones) && bones <= 256 && geo.skinIndex && geo.skinWeight)
      range(geo.skinIndex, 4)
      range(geo.skinWeight, 4)
      check(geo.skinIndex[1] === count * 4 && geo.skinWeight[1] === count * 4 &&
        indices(geo.skinIndex).every(i => i < bones))
      const weights = floats(geo.skinWeight)
      for (let i = 0; i < weights.length; i += 4) {
        const sum = weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3]
        check(Math.abs(sum - 1) < 1e-4 &&
          Math.min(weights[i], weights[i + 1], weights[i + 2], weights[i + 3]) >= -1e-6)
      }
    }
    check(Array.isArray(geo.groups) && geo.groups.every(n => natural(n) && n % 3 === 0) &&
      geo.groups.reduce((n, size) => n + size, 0) === geo.index[1])
  }
  for (const item of data.items) {
    check(item && natural(item.mesh) && data.geometry[item.mesh] &&
      Array.isArray(item.materials) && item.materials.length === data.geometry[item.mesh].groups.length &&
      item.materials.every(n => natural(n) && data.materials[n]) &&
      windows(item.active))
    const stride = (data.geometry[item.mesh].bones ?? 1) * 16
    range(item.matrices, stride)
    check((item.matrices[1] === stride || item.matrices[1] === stride * data.frames) &&
      floats(item.matrices).every(Number.isFinite))
  }
  return { data, floats, indices, files }
}

export type BackgroundData = ReturnType<typeof parseBackground> & {
  images: Map<string, HTMLImageElement>
}

type ReadAsset = (file: string, signal: AbortSignal) => Promise<Response>

export async function readBackground(scene: RecastScene, signal: AbortSignal, read: ReadAsset): Promise<BackgroundData | undefined> {
  if (scene.background === undefined) return
  if (!backgroundFile(scene.background)) throw Error('invalid_recast_background')
  const bytes = await (await read(scene.background, signal)).arrayBuffer()
  const gzip = bytes.byteLength > 1 && new DataView(bytes).getUint16(0) === 0x1f8b
  const buffer = gzip
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : bytes
  signal.throwIfAborted()
  const pack = parseBackground(buffer, scene.duration)
  const images = new Map<string, HTMLImageElement>()
  await Promise.all([...pack.files].map(async file => {
    const blob = await (await read(file, signal)).blob()
    signal.throwIfAborted()
    const signature = new TextDecoder().decode(await blob.slice(0, 12).arrayBuffer())
    check(signature.startsWith('RIFF') && signature.endsWith('WEBP'))
    // Offline catalog verification runs in Node without a DOM or renderer.
    if (typeof Image === 'undefined') return
    const image = new Image()
    const url = URL.createObjectURL(blob)
    try {
      image.src = url
      await image.decode()
      signal.throwIfAborted()
      images.set(file, image)
    } finally {
      URL.revokeObjectURL(url)
    }
  }))
  signal.throwIfAborted()
  return { ...pack, images }
}
