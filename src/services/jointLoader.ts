import type { AnimationClip } from 'three'
import type { JointCombo } from '../data/jointCombos'
import { studioDataBase, studioDataURL } from './studioMirror.js'
import { fetchModelBuffer } from './modelCache'
import { useStudioStore } from '../store/useStudioStore'

export const jointSlug = (file: string) =>
  file
    .replace(/(?:\.joint\.br|\.glb)$/i, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

export async function readJointFile(file: File) {
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength >= 4 && new DataView(bytes).getUint32(0, true) === 0x46546c67) return bytes
  let decoder: DecompressionStream
  try {
    decoder = new DecompressionStream('brotli' as CompressionFormat)
  } catch {
    // Chromium versions without Compression Streams Brotli still work offline.
    const { BrotliDecode } = await import('../vendor/brotli/decode.js')
    return BrotliDecode(new Int8Array(bytes)).buffer
  }
  return new Response(new Blob([bytes]).stream().pipeThrough(decoder)).arrayBuffer()
}
async function jointClips(data: ArrayBuffer, start: string, end: string) {
  // Joint assets contain tracks and a named hierarchy. Skip material/texture
  // acquisition when a user supplies a complete animated character as a fallback.
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const loader = new GLTFLoader()
  loader.register((parser) => ({
    name: 'joint_tracks',
    beforeRoot: () => {
      for (const node of parser.json.nodes ?? []) {
        // Keep morph targets on full local GLBs for GLTFLoader's weight bindings.
        if (node.mesh !== undefined)
          for (const prim of parser.json.meshes[node.mesh].primitives) delete prim.material
      }
      return null
    },
  }))
  const gltf = await loader.parseAsync(data, '')
  try {
    const clips = [start, end].map((name) => gltf.animations.find((c) => c.name === name))
    if (!clips.every((c): c is AnimationClip => !!c && c.tracks.length > 0))
      throw new Error('missing_joint_clip')
    return clips
  } finally {
    gltf.scene.traverse((node) => {
      if ('geometry' in node) (node as import('three').Mesh).geometry.dispose()
      if ('skeleton' in node) (node as import('three').SkinnedMesh).skeleton.dispose()
      if ('material' in node) {
        const mat = (node as import('three').Mesh).material
        for (const m of Array.isArray(mat) ? mat : [mat]) m.dispose()
      }
    })
  }
}

export function jointErrorMessage(error: unknown) {
  return error instanceof Error && error.message === 'joint_proxy_unavailable'
    ? 'proxyUnavailable'
    : 'jointFailed'
}

let pending: AbortController | undefined
export async function loadJoint(combo: JointCombo, local: ReadonlyMap<string, File> = new Map()) {
  pending?.abort()
  const controller = new AbortController()
  pending = controller
  // A formation replaces every slot and mounted prop. Discard it if the user
  // starts editing another scene while its member clips are still loading.
  const stopWatching = useStudioStore.subscribe((s, prev) => {
    // Runtime readiness can assign a provisional clip or finish a prop load.
    // Neither is an explicit scene edit.
    const slotEdit = s.slots !== prev.slots && (
      s.runtime === prev.runtime || s.slots.length !== prev.slots.length ||
      s.slots.some((slot, i) => {
        const old = prev.slots[i]
        return slot.id !== old.id || slot.actor !== old.actor || slot.motion !== old.motion ||
          slot.clipSelectionRevision !== old.clipSelectionRevision || slot.rig !== old.rig ||
          slot.halo !== old.halo || slot.weapon !== old.weapon || slot.jpEx !== old.jpEx
      })
    )
    const propEdit = s.props !== prev.props && (
      s.props.length !== prev.props.length || s.props.some((prop, i) => {
        const old = prev.props[i]
        const loaded = old.status === 'loading' && prop.status !== 'loading'
        return prop.id !== old.id || (prop !== old && !loaded)
      })
    )
    if (slotEdit || propEdit || s.activeId !== prev.activeId || s.ui.left !== prev.ui.left ||
      s.joint !== prev.joint || s.localFiles !== prev.localFiles) controller.abort()
  })
  let clips: AnimationClip[][]
  try {
    clips = await readJointMembers(combo, local, controller.signal)
    controller.signal.throwIfAborted()
  } catch (error) {
    if (controller.signal.aborted) return false
    controller.abort()
    throw error
  } finally {
    stopWatching()
    if (pending === controller) pending = undefined
  }
  useStudioStore.getState().loadFormation(combo, clips)
  return true
}

export async function readJointMembers(combo: JointCombo, local: ReadonlyMap<string, File>, signal: AbortSignal) {
  const { proxyBase } = useStudioStore.getState()
  return Promise.all(
    combo.members.map(async (member) => {
      if (combo.native) return []
      const slug = jointSlug(member.model)
      const file = local.get(slug)
      if (file) {
        const data = await readJointFile(file)
        signal.throwIfAborted()
        return jointClips(data, member.start, member.end)
      }
      if (studioDataBase && !proxyBase.trim()) {
        const data = await fetchModelBuffer(studioDataURL('studio-joints/' + slug + '.glb'), undefined, signal)
        return jointClips(data, member.start, member.end)
      }
      const base = new URL(
        proxyBase.trim() || '/api/joint/',
        globalThis.location?.href ?? 'http://localhost/',
      )
      if (!/^https?:$/.test(base.protocol)) throw new Error('invalid_proxy')
      if (base.pathname === '/') base.pathname = '/api/joint/'
      const url = new URL(slug + '.joint.br', base.href.replace(/\/?$/, '/')).href
      const data = await fetchModelBuffer(url, undefined, signal).catch((error: unknown) => {
        if (
          error instanceof Error &&
          ['model_http_404', 'model_http_405', 'invalid_glb'].includes(error.message)
        )
          throw new Error('joint_proxy_unavailable', { cause: error })
        throw error
      })
      return jointClips(data, member.start, member.end)
    }),
  )
}
