import { type AnimationClip, type Object3D } from 'three'
import { studioDataBase, studioDataURL } from './studioMirror.js'
import { fetchModelBuffer } from './modelCache'

export const jointSlug = (file: string) =>
  file.replace(/(?:\.joint\.br|\.glb)$/i, '').normalize('NFKC').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export async function readJointFile(file: File) {
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength >= 4 && new DataView(bytes).getUint32(0, true) === 0x46546c67) return bytes
  let decoder: DecompressionStream
  try {
    decoder = new DecompressionStream('brotli' as CompressionFormat)
  } catch {
    const { BrotliDecode } = await import('../vendor/brotli/decode.js')
    return BrotliDecode(new Int8Array(bytes)).buffer
  }
  return new Response(new Blob([bytes]).stream().pipeThrough(decoder)).arrayBuffer()
}

export type JointTake = { clips: readonly [AnimationClip,AnimationClip]; root: Object3D }
export async function decodeJointPair(data: ArrayBuffer, start: string, end: string): Promise<JointTake> {
  // Local imports may be full GLBs. Preserve morph weights but skip textures.
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const loader = new GLTFLoader()
  loader.register(parser => ({
    name: 'joint_tracks',
    beforeRoot: () => {
      for (const node of parser.json.nodes ?? []) {
        if (node.mesh !== undefined)
          for (const prim of parser.json.meshes[node.mesh].primitives) delete prim.material
      }
      return null
    },
  }))
  const gltf = await loader.parseAsync(data, '')
  try {
    const a = gltf.animations.find(c => c.name === start)
    const b = gltf.animations.find(c => c.name === end)
    if (!a?.tracks.length || !b?.tracks.length || a === b ||
        ![a,b].every(clip => clip.duration>0 && Number.isFinite(clip.duration) &&
          clip.tracks.every(t => t.times.every(Number.isFinite) && t.values.every(Number.isFinite))))
      throw Error('missing_joint_clip')
    return {clips:[a,b],root:gltf.scene}
  } finally {
    gltf.scene.traverse(node => {
      if ('geometry' in node) (node as import('three').Mesh).geometry.dispose()
      if ('skeleton' in node) (node as import('three').SkinnedMesh).skeleton.dispose()
      if ('material' in node) {
        const mat = (node as import('three').Mesh).material
        for (const m of Array.isArray(mat) ? mat : [mat]) m.dispose()
      }
    })
  }
}

export async function loadJointPair(path: string, start: string, end: string,
  signal: AbortSignal, proxyBase: string, local: ReadonlyMap<string,File>) {
  const slug = jointSlug(path), file = local.get(slug)
  if (file) {
    const data = await readJointFile(file)
    signal.throwIfAborted()
    return decodeJointPair(data,start,end)
  }
  if (studioDataBase && !proxyBase.trim()) {
    const data = await fetchModelBuffer(studioDataURL('studio-joints/' + slug + '.glb'), undefined, signal)
    return decodeJointPair(data,start,end)
  }
  const base = new URL(proxyBase.trim() || '/api/joint/', globalThis.location?.href ?? 'http://localhost/')
  if (!/^https?:$/.test(base.protocol)) throw Error('invalid_proxy')
  if (base.pathname === '/') base.pathname = '/api/joint/'
  const url = new URL(slug + '.joint.br', base.href.replace(/\/?$/, '/')).href
  const data = await fetchModelBuffer(url, undefined, signal).catch((error: unknown) => {
    if (error instanceof Error && ['model_http_404','model_http_405','invalid_glb'].includes(error.message))
      throw Error('joint_proxy_unavailable', {cause:error})
    throw error
  })
  signal.throwIfAborted()
  return decodeJointPair(data,start,end)
}
