// Run against the Vite dev server with --mode published.
// PLAYWRIGHT_MODULE may point to an existing playwright-core entry point.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const url = new URL(process.env.STUDIO_URL || 'http://localhost:5217/')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use a local Vite dev server')
const out = resolve(process.argv[2] || 'ex-cutin-frames')
const donor = process.env.EX_DONOR || '10086'
const phase = Number(process.env.EX_PHASE || '1')
const fractions = [.08, .36, .49, .86]
const cacheDir = process.env.EX_CACHE_DIR && resolve(process.env.EX_CACHE_DIR)
const offline = process.env.EX_CACHE_ONLY === '1'
const warmOnly = process.env.EX_WARM_ONLY === '1'
assert.ok(!(offline || warmOnly) || cacheDir, 'Set EX_CACHE_DIR for a local asset run')
const evidenceVersion = 7
const start = Number(process.env.EX_START || 0)
const limit = Number(process.env.EX_LIMIT || Infinity)
assert.ok(Number.isInteger(phase) && phase > 0 && Number.isInteger(start) && start >= 0 && limit > 0)
const imported = process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : 'playwright-core'
const { chromium } = await import(imported)
const browser = await chromium.launch({
  ...(process.env.BROWSER_EXECUTABLE && { executablePath: process.env.BROWSER_EXECUTABLE }),
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : ['--enable-unsafe-swiftshader'],
})

async function writeJson(file, data) {
  const temp = file + '.' + process.pid + '.tmp'
  await writeFile(temp, JSON.stringify(data, null, 2) + '\n')
  await rename(temp, file)
}
async function isComplete(folder, actor, take) {
  try {
    const result = JSON.parse(await readFile(join(folder, 'result.json'), 'utf8'))
    if (result.evidenceVersion !== evidenceVersion || result.actor !== actor || result.take !== take || result.frames.length !== 4) return false
    return (await Promise.all(result.frames.map((frame) => stat(join(folder, frame.file))))).every((f) => f.size > 100)
  } catch {
    return false
  }
}

// Only send the optional token to the configured resolver.
const token = process.env.HF_TOKEN_PATH ? (await readFile(process.env.HF_TOKEN_PATH, 'utf8')).trim() : ''
const resolver = token ? new URL(process.env.STUDIO_RESOLVER_BASE) : null
if (resolver && (resolver.protocol !== 'https:' || !resolver.pathname.endsWith('/'))) {
  throw new Error('STUDIO_RESOLVER_BASE must be an HTTPS directory URL')
}
const isResolver = (target) => resolver && target.origin === resolver.origin && target.pathname.startsWith(resolver.pathname)
const donorAssets = new Map()
async function serveAsset(route) {
  const request = route.request()
  const href = request.url()
  const remote = new URL(href)
  if (remote.origin === url.origin || request.method() !== 'GET') return route.continue()
  const pathname = remote.pathname
  const hub = isResolver(remote)
  const shared = /\/(?:ex-camera|jp-ex)\//.test(pathname)
  const key = createHash('sha256').update(href).digest('hex')
  const dataFile = cacheDir && join(cacheDir, key + '.asset')
  try {
    if (dataFile) {
      const local = await readFile(dataFile).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
      if (local) {
        const newline = local.indexOf(10)
        const { contentType } = JSON.parse(local.subarray(0, newline))
        await route.fulfill({ status: 200, contentType, body: local.subarray(newline + 1),
          headers: { 'access-control-allow-origin': url.origin } })
        return
      }
      if (offline) {
        console.error('LOCAL MISS', href)
        await route.abort('failed')
        return
      }
    }
    let pending = shared && donorAssets.get(href)
    if (!pending) {
      pending = (async () => {
        const response = await fetch(href, {
          headers: token && hub ? { Authorization: 'Bearer ' + token } : {},
          signal: AbortSignal.timeout(40000),
        })
        const bytes = Buffer.from(await response.arrayBuffer())
        const contentType = response.headers.get('content-type') || 'application/octet-stream'
        if (dataFile && response.ok) {
          const temp = dataFile + '.' + process.pid + '.' + Math.random().toString(36).slice(2)
          await writeFile(temp, Buffer.concat([Buffer.from(JSON.stringify({ contentType, href }) + '\n'), bytes]))
          await rename(temp, dataFile)
        }
        return { status: response.status, contentType, bytes }
      })()
      if (shared) donorAssets.set(href, pending)
    }
    const { status, contentType, bytes } = await pending
    if (status >= 400) donorAssets.delete(href)
    await route.fulfill({
      status, contentType, body: bytes,
      headers: { 'access-control-allow-origin': url.origin },
    })
  } catch {
    donorAssets.delete(href)
    await route.abort('failed').catch(() => {})
  }
}

async function openWithRetry() {
  for (let attempt = 0; ; attempt++) {
    try {
      return await openStudio()
    } catch (error) {
      if (attempt === 2) throw error
      console.error('Restarting capture page', String(error).split('\n')[0])
      await new Promise((done) => setTimeout(done, 2000 * (attempt + 1)))
    }
  }
}

async function openStudio() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  page.on('pageerror', (error) => console.error('PAGE ERROR', error.message))
  try {
    if (cacheDir) await page.route(/^https?:\/\//, serveAsset)
    else if (token) await page.route(isResolver, serveAsset)
    await page.route('**/src/store/exportSession.ts*', async (route) => {
      const response = await route.fetch()
      const source = await response.text()
      assert.ok(source.includes('scene = value;'), 'Could not attach the local capture bridge')
      await route.fulfill({ response, body: source.replace('scene = value;', 'scene = value; window.exQA = value;') })
    })
    await page.goto(url.href)
    await page.evaluate(async ({ donor, phase }) => {
      const { useStudioStore } = await import('/src/store/useStudioStore.ts')
      const { jpActorURL, jpCastActorURL } = await import('/src/services/jpActors.ts')
      window.exQAActorURL = (name, source, library) => source ? jpCastActorURL(name, source, library) : jpActorURL(name)
      const { jpStudent } = await import('/src/engine/jpRoster.ts')
      const { selectJpEx } = await import('/src/services/jpEx.ts')
      window.exQAStore = useStudioStore
      const source = jpStudent(donor)
      const clip = source?.cutins.filter((p) => p.shot)[phase - 1]
      if (!clip) throw Error('Unknown EX donor or cut-in phase')
      window.exQATake = { donor: source.studio, clip: clip.name, duration: clip.shot.duration, shot: clip.shot.id }
      window.exQAStart = async () => {
        const s = useStudioStore.getState()
        await selectJpEx(s.activeId, source, clip, AbortSignal.timeout(90000))
        s.setTimeline({ playing: false })
      }
    }, { donor, phase })
    try {
      await page.waitForFunction(() => window.exQA && window.exQAStore.getState().wiki !== 'connecting')
    } catch (error) {
      const status = await page.evaluate(() => ({ scene: !!window.exQA, store: !!window.exQAStore,
        wiki: window.exQAStore?.getState().wiki, canvas: !!document.querySelector('canvas') }))
      throw new Error(JSON.stringify(status), { cause: error })
    }
    await page.evaluate(() => window.exQAStart())
    await page.waitForFunction(() => {
      const s = window.exQAStore.getState()
      const slot = s.slots.find((item) => item.id === s.activeId)
      return slot.exCamera === window.exQATake.shot && s.runtime[s.activeId]?.status === 'ready'
    }, null, { timeout: 90000 })
    return page
  } catch (error) {
    await page.close()
    throw error
  }
}

async function capture(page, actor, folder, take) {
  await page.evaluate((actor) => {
    const s = window.exQAStore.getState()
    s.castActor(s.activeId, actor)
    s.setTimeline({ playing: false })
  }, actor)
  await page.waitForFunction((actor) => {
    const s = window.exQAStore.getState()
    const entry = window.exQA.slots.get(s.activeId)
    if (s.runtime[s.activeId]?.status === 'error') throw Error('Actor failed to load: ' + actor)
    const slot = s.slots.find((v) => v.id === s.activeId)
    const libraryURL = s.models.find((model) => model.id === actor)?.url
    const source = window.exQAActorURL(actor, slot?.jpEx, libraryURL) ?? libraryURL
    return s.runtime[s.activeId]?.status === 'ready' && entry?.actor && !entry.pendingCast &&
      slot?.actor === actor && entry.actorSource === source
  }, actor, { timeout: 60000 })
  await page.evaluate(() => {
    const scene = window.exQA
    window.exQARestore = scene.beginCapture(window.exQAStore.getState().stage.background)
  })
  const frames = []
  try {
    for (const [index, fraction] of fractions.entries()) {
      const time = Number((take.duration * fraction).toFixed(4))
      await page.evaluate(async (time) => {
        const scene = window.exQA
        await scene.sampleDeterministicAsync(time, 0)
        if (Math.abs(scene.poseTime - time) >= .025) throw Error('Rendered a different EX timestamp')
      }, time)
      if (warmOnly) continue
      const data = await page.evaluate(() => {
        const scene = window.exQA
        const { activeId } = window.exQAStore.getState()
        const entry = scene.slots.get(activeId)
        const actor = entry.actor
        const bones = new Set()
        const face = []
        const visible = (node) => {
          for (let n = node; n; n = n.parent) if (!n.visible) return false
          return true
        }
        actor.root.traverse((node) => {
          for (const bone of node.skeleton?.bones ?? []) bones.add(bone)
          if (!node.isMesh) return
          const group = actor.meshGroups.get(node) || node.name
          const source = actor.originals.get(node) ?? node.material
          const materials = Array.isArray(source) ? source : [source]
          const active = Array.isArray(node.material) ? node.material : [node.material]
          const names = [group, node.name, ...materials.map((m) => m.name)].join(' ')
          if (actor.mouthMeshes.includes(node) || /eye|mouth|face|brow/i.test(names)) {
            face.push({
              name: node.name,
              group,
              visible: visible(node),
              textures: materials.map((m) => ({ material: m.name, base: !!m.map, alpha: !!m.alphaMap })),
              atlas: active.map((m) => m.uniforms?._MouthTileTex_ST?.value?.toArray?.() ?? null),
              morphs: Array.from(node.morphTargetInfluences ?? []),
            })
          }
        })
        const invalidBones = [...bones].filter((b) => !b.matrixWorld.elements.every(Number.isFinite)).map((b) => b.name)
        const collapsedBones = [...bones].filter((b) => Math.abs(b.matrixWorld.determinant()) < 1e-12).map((b) => b.name)
        const actorYaw = actor.facingYaw()
        const donorYaw = entry.engine.driverModel.facingYaw()
        const yawDifference = Math.atan2(Math.sin(actorYaw - donorYaw), Math.cos(actorYaw - donorYaw))
        return {
          clip: entry.engine.sampled.clip.name, bones: bones.size, invalidBones, collapsedBones, face,
          headYawDegrees: { actor: actorYaw * 180 / Math.PI, donor: donorYaw * 180 / Math.PI,
            difference: yawDifference * 180 / Math.PI },
        }
      })
      assert.equal(data.clip, take.clip)
      const file = String(index + 1).padStart(2, '0') + '.jpg'
      const pixels = await page.evaluate(() => window.exQA.canvas.toDataURL('image/jpeg', .94))
      assert.ok(pixels.startsWith('data:image/jpeg;base64,'), 'Could not read the rendered canvas')
      const bytes = Buffer.from(pixels.split(',')[1], 'base64')
      assert.ok(bytes.length > 100, 'Empty frame')
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      await writeFile(join(folder, file), bytes)
      frames.push({ file, time, sha256, ...data })
    }
  } finally {
    await page.evaluate(() => window.exQARestore?.())
  }
  if (warmOnly) return frames
  assert.ok(new Set(frames.map((frame) => frame.sha256)).size > 1, 'All four rendered frames are identical')
  return frames
}

try {
  await mkdir(out, { recursive: true })
  if (cacheDir) await mkdir(cacheDir, { recursive: true })
  let page = await openWithRetry()
  const { roster, take, wiki } = await page.evaluate(() => ({
    roster: window.exQAStore.getState().models.map((model) => model.id),
    take: window.exQATake,
    wiki: window.exQAStore.getState().wiki,
  }))
  assert.ok(roster.length > 0)
  const batch = join(out, donor + '-' + phase)
  await mkdir(batch, { recursive: true })
  await writeJson(join(batch, 'roster.json'), { wiki, take, count: roster.length, roster })
  console.log('Roster', roster.length, wiki, take)
  let failures = 0
  for (let index = start; index < Math.min(roster.length, start + limit); index++) {
    const actor = roster[index]
    const folder = join(batch, String(index + 1).padStart(4, '0') + '-' + actor.replace(/[^\p{L}\p{N}(). -]+/gu, '_'))
    if (warmOnly && await stat(join(folder, 'local-ready')).catch(() => undefined)) continue
    if (!warmOnly && await isComplete(folder, actor, take.clip)) continue
    await mkdir(folder, { recursive: true })
    try {
      const frames = await capture(page, actor, folder, take)
      if (warmOnly) await writeFile(join(folder, 'local-ready'), actor + '\n')
      else await writeJson(join(folder, 'result.json'), { evidenceVersion, actor, take: take.clip, frames })
      await rm(join(folder, 'error.json'), { force: true })
      console.log('OK', index + 1, actor, frames.map((f) => [f.bones, f.invalidBones.length, f.face.length]))
    } catch (error) {
      failures++
      await writeJson(join(folder, 'error.json'), { actor, error: String(error) })
      console.error('FAIL', index + 1, actor, String(error))
      await page.close()
      page = await openWithRetry()
    }
    if ((index - start + 1) % 30 === 0) {
      await page.close()
      page = await openWithRetry()
    }
  }
  process.exitCode = failures ? 1 : 0
} finally {
  await browser.close()
}
