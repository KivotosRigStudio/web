import { existsSync, createReadStream, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'
import { defineConfig, type Connect, type Plugin } from 'vite'
import tailwind from '@tailwindcss/vite'

const joint: Connect.NextHandleFunction = async (req, res, next) => {
  const path = req.url?.split('?')[0] ?? ''
  if (!path.startsWith('/api/joint/')) return next()
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  const fail = (status: number, error: string) => {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }))
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end()
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'method_not_allowed')
  const file = path.slice('/api/joint/'.length)
  if (!/^[a-z0-9][a-z0-9_-]*\.(?:joint\.br|json(?:\.br)?)$/i.test(file))
    return fail(400, 'invalid_joint_filename')
  const timeout = AbortSignal.timeout(45_000)
  try {
    const upstream = await fetch(
      'https://github.com/dxsworks/SD_archive/releases/download/students/' + file,
      {
        redirect: 'follow',
        signal: timeout,
        method: req.method,
      },
    )
    if (!upstream.ok) return fail(upstream.status === 404 ? 404 : 502, 'upstream_unavailable')
    res.setHeader('Content-Type', /\.json(?:\.br)?$/i.test(file) ? 'application/json' : 'model/gltf-binary')
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const bytes = Buffer.from(await upstream.arrayBuffer())
    const payload = file.toLowerCase().endsWith('.br') ? brotliDecompressSync(bytes) : bytes
    res.setHeader('Content-Length', payload.byteLength)
    res.end(payload)
  } catch {
    fail(timeout.aborted ? 504 : 502, timeout.aborted ? 'upstream_timeout' : 'invalid_upstream_response')
  }
}

const jointProxy: Plugin = {
  name: 'joint-release-proxy',
  configureServer(server) {
    server.middlewares.use(joint)
  },
  configurePreviewServer(server) {
    server.middlewares.use(joint)
  },
}

const actorDirectory = resolve(process.env.BA_JP_ACTOR_DIR ?? 'public/jp-actors')
const actorFiles: Connect.NextHandleFunction = (req, res, next) => {
  const match = /(?:^|\/)jp-actors\/(\d{5}\.glb)$/.exec(req.url?.split('?')[0] ?? '')
  if (!match || !['GET', 'HEAD'].includes(req.method ?? '')) return next()
  const file = resolve(actorDirectory, match[1])
  if (!existsSync(file)) { res.writeHead(404).end(); return }
  res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Content-Length': statSync(file).size })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).on('error', () => res.destroy()).pipe(res)
}
const actorsPlugin: Plugin = {
  name: 'jp-source-actors',
  configureServer(server) { server.middlewares.use(actorFiles) },
  configurePreviewServer(server) { server.middlewares.use(actorFiles) },
}
// Development bakes atomically publish new hashed files after Vite has indexed public/.
const effectMime: Record<string, string> = {
  png: 'image/png', json: 'application/json', gz: 'application/gzip',
  bin: 'application/octet-stream', frag: 'text/plain', vert: 'text/plain',
}
const bakedEffects: Plugin = {
  name: 'jp-ex-baked-assets',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const match = /(?:^|\/)ex-camera\/((?:[\w-]+\/)*[\w.-]+\.(png|json|gz|bin|frag|vert))$/.exec(req.url?.split('?')[0] ?? '')
      if (!match || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
      const file = resolve(server.config.publicDir, 'ex-camera', match[1])
      const info = statSync(file, { throwIfNoEntry: false })
      if (!info?.isFile()) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'Content-Type': effectMime[match[2]], 'Content-Length': info.size, 'Cache-Control': 'no-cache' })
      if (req.method === 'HEAD') res.end()
      else createReadStream(file).on('error', () => res.destroy()).pipe(res)
    })
  },
}
export default defineConfig(({ command }) => ({
  define: {
    'import.meta.env.JP_LOCAL_ACTORS': JSON.stringify(
      (command === 'serve' || process.env.BA_LOCAL_JP_ACTORS === '1') && existsSync(actorDirectory),
    ),
  },
  base: process.env.BASE_PATH || './',
  plugins: [tailwind(), jointProxy, actorsPlugin, bakedEffects, {
    name: 'preload-stage',
    transformIndexHtml(_html, { bundle }) {
      if (!bundle) return
      return Object.values(bundle)
        .filter(file => file.type === 'chunk' && ['SceneManager', 'ModelLoader'].includes(file.name))
        .map(file => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: '', href: './' + file.fileName } }))
    },
  }],
  // Worker entry points load after the export dialog opens. Discovering their
  // dependencies at that point can cause Vite to reload an active capture.
  optimizeDeps: { include: ['gifenc/dist/gifenc.esm.js', 'fflate'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/three/build/three.core.js')) return 'three-core'
          if (id.includes('/three/build/three.module.js')) return 'three-renderer'
          if (id.includes('/three/examples/')) return 'three-addons'
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react'
        },
      },
    },
  },
}))
