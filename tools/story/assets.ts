import { createReadStream, readFileSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import type { Connect } from 'vite'

const root = resolve('../story-runtime-data')
const extracted = resolve('../jp-extracted')
const rendering = resolve('../rendering-runtime-data')
let ranges: Record<string, [string, number, number]> | undefined
const types: Record<string, string> = {
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.ttf': 'font/otf',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gz': 'application/gzip', '.glsl': 'text/plain', '.bin': 'application/octet-stream',
}

export const storyAssets: Connect.NextHandleFunction = (req, res, next) => {
  const url = req.url?.split('?')[0] || '/'
  const stageAsset=/^\/(?:native-fx\/[\da-f]{20}\.png|native-sfx\/[\da-f]{20}\.wav|story-faces\/[\da-f]{16}\.webp|halo\.svg)$/.test(url)
  if (!stageAsset && !/^\/(story-data|story-file|story-media|story-audio|jp-actors|render-data|r98)\//.test(url)) return next()
  let path: string
  try { path = decodeURIComponent(url.slice(1)) } catch { res.writeHead(400).end(); return }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return }
  let file = '', offset = 0, length = 0
  const skel = /^story-data\/spine\/(\d+)\.skel$/.exec(path)
  if (skel) {
    ranges ??= JSON.parse(readFileSync(resolve(root, 'spine-ranges.json'), 'utf8')) as NonNullable<typeof ranges>
    if (!ranges[skel[1]]) { res.writeHead(404).end(); return }
    const [name, start, size] = ranges[skel[1]]
    file = resolve(name.startsWith('spine/') ? root : extracted, name)
    offset = start
    length = size
  } else if (/^render-data\/(?:[\w-]+\/)*[\w.-]+\.(json|bin|png|glsl|gz)$/.test(path)) {
    file = resolve(rendering, path.slice(12))
  } else if (/^story-data\/(?:fixed|field|effects|r98\/(?:programs|mips|meshes))\/[\w-]+\.(json|bin|png|gz)$/.test(path)) {
    const name = path.slice(11)
    const files = [resolve(rendering, 'story', name), resolve(root, name)]
    if (name.startsWith('r98/')) files.push(resolve(rendering, name.slice(4)))
    file = files.find(f => statSync(f, {throwIfNoEntry: false})?.isFile()) ?? ''
  } else if (/^story-data\/(?:(?:groups|timelines|spine)\/\d+|[a-z-]+)\.json$/.test(path) ||
             /^story-data\/(?:spine\/\d+\.png|video\/\d+\.(?:wav|mp4))$/.test(path)) {
    file = resolve(root, path.slice(11))
  } else if (/^(?:story-file|story-media|story-audio|r98)\/(?:image|audio|video|textures)\/[^:\\]*\.(?:jpe?g|png|webp|ogg|wav|mp3|mp4|webm)$/i.test(path)) {
    const target = resolve(extracted, path.slice(path.indexOf('/')+1))
    if (target.startsWith(extracted + sep)) file = target
  } else if (/^story-file\/fonts\/(?:d000129\/p3_U-OTF-ShinMGoUpr-Medium|d000516\/p3_U-OTF-ShinMGoUpr-DeBold)\.ttf$/.test(path)) {
    file = resolve(extracted, path.slice(11))
  } else if (/^jp-actors\/\d{5}\.glb$/.test(path)) {
    file = resolve('../kivotos-studio-data', path)
  } else if (stageAsset) {
    file = resolve('public', path)
  }
  const stat = file && statSync(file, { throwIfNoEntry: false })
  if (!stat || !stat.isFile()) { res.writeHead(404).end(); return }
  length ||= stat.size
  // HTMLMediaElement seeks by byte range, including after a pause or a backward scrub.
  const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
  const start = !range ? 0 : range[1] ? +range[1] : Math.max(0, length - +range[2])
  const end = range && range[1] && range[2] ? Math.min(length - 1, +range[2]) : length - 1
  if (start > end || start >= length) {
    res.writeHead(416, { 'Content-Range': 'bytes */' + length }).end()
    return
  }
  if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + length)
  res.writeHead(range ? 206 : 200, {
    'Content-Type': types[extname(path).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-cache',
  })
  if (req.method === 'HEAD') { res.end(); return }
  const stream = createReadStream(file, { start: offset + start, end: offset + end })
  res.on('close', () => stream.destroy())
  stream.on('error', () => res.destroy()).pipe(res)
}
