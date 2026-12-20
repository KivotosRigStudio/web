import { unzipSync, type Unzipped } from 'fflate'
import { getCachedBuffer, putCachedBuffer } from './modelCache'

export const runtimeBase = import.meta.env?.VITE_WEB_RUNTIME as string | undefined

/** The published build reuses the original logical paths from the local asset server. */
export function webAsset(path: string) {
  return (runtimeBase || import.meta.env?.BASE_URL || './') + path
}

export function audioAsset(file: string) {
  return runtimeBase ? runtimeBase + file : '/story-audio/' + file
}

let index: Promise<{ packs: Record<string, string> }> | undefined
const loading = new Map<string, Promise<Unzipped>>()

/** Recasting reloads the same versioned archives, including their cross-origin redirects.
 * Share the studio's 500 MiB quota and Clear cache control with the models. */
export async function fetchPublishedAsset(url: string, signal?: AbortSignal) {
  if (!runtimeBase) return fetch(url, { signal })
  const cached = await getCachedBuffer(url).catch(() => undefined)
  signal?.throwIfAborted()
  if (cached) return new Response(cached)
  const response = await fetch(url, { signal })
  if (!response.ok) return response
  const bytes = await response.arrayBuffer()
  signal?.throwIfAborted()
  await putCachedBuffer(url, bytes).catch(() => undefined)
  return new Response(bytes)
}

async function loadPack(name: string) {
  const response = await fetchPublishedAsset(runtimeBase + 'packs/' + name + '.zip')
  if (!response.ok) throw Error(name + ' HTTP ' + response.status)
  return unzipSync(new Uint8Array(await response.arrayBuffer()))
}

/** Meshes, shaders and individual texture levels are often requested together. */
export async function fetchRuntime(path: string, init?: RequestInit): Promise<Response> {
  if (!runtimeBase || !path.startsWith('/')) return fetch(path, init)
  const name = decodeURIComponent(path.slice(1)).replace(/^(?:r98|story-file)\//, '')
  index ??= fetch(runtimeBase + 'index.json').then(r => {
    if (!r.ok) throw Error('Runtime index HTTP ' + r.status)
    return r.json()
  }).catch(error => { index = undefined; throw error })
  const { packs } = await index
  const key = packs[name] ? name : name.replace(/^story-data\/r98\//, 'render-data/')
  const pack = packs[key]
  init?.signal?.throwIfAborted()
  if (!pack) return fetch(runtimeBase + path.slice(1), init)
  // A single caller may be cancelled while another still needs the same bundle.
  let request = loading.get(pack)
  if (!request) {
    request = loadPack(pack).finally(() => loading.delete(pack))
    loading.set(pack, request)
  }
  const bytes = (await request)[key]
  init?.signal?.throwIfAborted()
  if (!bytes) throw Error('Missing runtime file ' + name)
  return new Response(new Uint8Array(bytes), { headers: {
    'Content-Type': name.endsWith('.png') ? 'image/png' : name.endsWith('.json') ? 'application/json' : 'application/octet-stream',
  } })
}
