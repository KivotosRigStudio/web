// Scoped development/preview routes serve the sibling archives in place; only explicitly packaged public assets enter a static build.
import { createReadStream, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * @param {{root: string, publicDir?: string | false, base?: string, builtDir?: string}} config
 * @returns {import('vite').Connect.NextHandleFunction}
 */
export function localRecastAssets({root, publicDir, base = '/', builtDir}) {
  const data = resolve(root, '../kivotos-studio-data')
  const assets = resolve(root, '../kivotos-studio-data-studio-assets')
  const stage = resolve(root, '../Highlander-Camera/recast')
  const basePath = new URL(base || '/', 'http://localhost/').pathname.replace(/\/+$/, '')
  const publicRoots = [builtDir, publicDir].filter(v => typeof v === 'string' && v)
  const specs = new Map([
    ['story-actors', {name: /^[\w-]+\.glb$/i, roots: [resolve(root, '../kivotos-studio-data-story-actors/story-actors')]}],
    ['studio-models', {name: /^(?:catalog\.json|[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*\.glb)$/i, roots: [join(assets, 'studio-models')]}],
    ['studio-joints', {name: /^[\w-]+\.glb$/i, roots: [join(assets, 'studio-joints')]}],
    ['jp-ex', {name: /^[\w-]+\.glb\.gz$/i, roots: [join(data, 'jp-ex')]}],
    ['ex-audio', {name: /^(?:(?:clips|media_patch_archives)\/[ab]\d+|media_patch)\/[\w.-]+\.(?:wav|ogg)$/i,
      roots: [resolve(root, '../jp-extracted/audio')]}],
    ['jp-cafe', {name: /^(?:index\.json|(?:motion|models)\/[\d-]+\.glb)$/i, roots: [join(data, 'jp-cafe/r98-7213edc')]}],
    ['jp-recast', {name: /^(?:index\.json|models\.json|[\da-f]{2}\/[\da-f]{24}\.(?:webp|bin|bg\.gz|glb\.gz))$/i,
      roots: [stage, join(data, 'jp-recast/r98-e36ce345b2')]}],
  ])
  return (req, res, next) => {
    let path = (req.url || '').split('?')[0]
    if (basePath && path.startsWith(basePath + '/')) path = path.slice(basePath.length)
    const parts = /^\/([^/]+)\/(.*)$/.exec(path)
    const spec = parts && specs.get(parts[1])
    if (!spec || !parts) return next()
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, {Allow: 'GET, HEAD'}).end()
      return
    }
    let name
    try { name = decodeURIComponent(parts[2]) } catch { res.writeHead(400).end(); return }
    // No arbitrary roots: only the asset namespace and filename forms that the catalog emits.
    if (!spec.name.test(name)) { res.writeHead(404).end(); return }
    const roots = [...publicRoots.map(dir => join(dir, parts[1])), ...spec.roots]
    for (const folder of roots) {
      const file = join(folder, name)
      const info = statSync(file, {throwIfNoEntry: false})
      if (!info?.isFile()) continue
      const mime = name.endsWith('.glb') ? 'model/gltf-binary' : name.endsWith('.json') ? 'application/json'
        : name.endsWith('.wav') ? 'audio/wav' : name.endsWith('.ogg') ? 'audio/ogg'
        : name.endsWith('.webp') ? 'image/webp' : name.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream'
      res.writeHead(200, {'Content-Type': mime, 'Content-Length': info.size, 'Cache-Control': 'no-cache'})
      if (req.method === 'HEAD') res.end()
      else createReadStream(file).on('error', () => res.destroy()).pipe(res)
      return
    }
    // An absent catalog asset must never become Vite's successful HTML SPA fallback.
    res.writeHead(404).end()
  }
}
