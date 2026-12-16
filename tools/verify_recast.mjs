// node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast.mjs <model.glb> [--all-actors]
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { Group, Vector3 } from 'three'
import { HeadSwap, headLayers } from '../src/engine/HeadSwap.ts'
import { ModelLoader } from '../src/engine/ModelLoader.ts'
import { RetargetEngine } from '../src/engine/RetargetEngine.ts'
import { activePart, applyMouthCue, mouthCue } from '../src/engine/RecastTrack.ts'
import { canonicalBoneName, defaultRig } from '../src/engine/RigDefinition.ts'
import { parseNativeCatalog, parseRecastCatalog } from '../src/services/recastCatalog.ts'

// Real mesh/skin buffers, no rasterization in the numerical pass.
globalThis.self ??= globalThis
globalThis.document ??= { baseURI: 'https://fixtures.invalid/' }
const nativeFetch = globalThis.fetch
globalThis.fetch = (url, options) => {
  const path = String(url)
  if (path.startsWith('https://fixtures.invalid/story-faces/'))
    return Promise.resolve(new Response(readFileSync(join('public', new URL(path).pathname))))
  return nativeFetch(url, options)
}
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} })
const folder = process.env.RECAST_FIXTURE_DIR || 'public/jp-recast'
const catalog = parseRecastCatalog(JSON.parse(readFileSync(join(folder, 'index.json'))))
const loader = new ModelLoader(1)
const rig = { ...defaultRig(), rootMode: 'prop-locked', gpuCloth: false }
const source = process.argv[2]
const buffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
const parts = ['head', 'pelvis', 'l_hand', 'r_hand', 'l_foot', 'r_foot']
const anchors = model => {
  const map = new Map()
  for (const node of model.rest.keys()) map.set(canonicalBoneName(node.name), node)
  return parts.map(key => map.get('bip001_' + key))
}
const actionById = new Map(catalog.actions.map(a => [a.id, a]))
const load = async action => {
  const packed = readFileSync(join(folder, action.file))
  if (!action.file.includes(createHash('sha256').update(packed).digest('hex').slice(0, 24))) throw Error('content hash')
  const driver = await loader.load(buffer(gunzipSync(packed)))
  if (!driver.animations[0]?.tracks.length || driver.animations[0]?.name !== action.name ||
    Math.abs(driver.animations[0].duration - action.duration) > .001) throw Error('wrong motion')
  if (anchors(driver).some(v => !v)) throw Error('incomplete source')
  return driver
}
function verifyFrame(engine, target, frame, part, override) {
  engine.reset()
  engine.sample(frame, 0, rig, false, null, false, override, override ? frame : undefined)
  if (part?.mouth) applyMouthCue(engine.actorModel, mouthCue(part, frame) ?? null)
  const actor = engine.actorModel
  actor.root.updateMatrixWorld(true)
  for (const bone of actor.rest.keys()) {
    if (!bone.matrixWorld.elements.every(Number.isFinite)) throw Error('nonfinite:' + bone.name)
  }
  for (const mouth of actor.mouthMeshes)
    if (mouth.morphTargetInfluences && !mouth.morphTargetInfluences.every(Number.isFinite)) throw Error('mouth')
  for (const node of target) {
    if (!node) continue
    const e = node.matrixWorld.elements, mid = target[1].matrixWorld.elements
    if (Math.hypot(e[12] - mid[12], e[13] - mid[13], e[14] - mid[14]) > 2.5) throw Error('elongated:' + node.name)
  }
}

const results = { passed: 0, frames: 0, partial: [], failed: [] }
const dense = process.argv.includes('--dense')
if (dense) results.motion = { maxFrameStep: 0, worst: '', maxStretch: 0 }
const verifyHeads = process.argv.includes('--heads')
if (verifyHeads) results.heads = { compatible: [], unsupported: [], frames: 0, maxPivotError: 0 }
async function run(actor, action, label, reusable, headFile) {
  let driver, engine, swap
  try {
    const target = anchors(actor)
    if (!target[0] || !target[1]) throw Error('missing head or pelvis')
    if (target.some(v => !v)) results.partial.push([label, parts.filter((_, i) => !target[i])])
    driver = reusable ?? await load(action)
    engine = new RetargetEngine(actor, driver)
    engine.setClip(action.name)
    if (verifyHeads) {
      const donor = await loader.load(buffer(readFileSync(headFile ?? source)))
      if (!headLayers(actor) || !headLayers(donor)) {
        donor.dispose()
        results.heads.unsupported.push(label)
      } else {
        const group = new Group()
        group.add(actor.root, donor.root)
        group.position.set(.2, -.3, .55)
        group.rotation.y = .32
        group.updateMatrixWorld(true)
        swap = new HeadSwap(actor, donor)
        results.heads.compatible.push(label)
      }
    }
    const times = dense ? Array.from({ length: Math.ceil(action.duration * 60) + 1 },
      (_, i) => Math.min(1, i / 60 / action.duration)) : [0, .33, .66, .97]
    let previous
    for (const t of times) {
      verifyFrame(engine, target, action.duration * t, action)
      if (dense) {
        const positions = target.map(n => n?.getWorldPosition(new Vector3()))
        if (previous) for (const [i, position] of positions.entries()) {
          if (!position) continue
          const step = position.distanceTo(previous[i])
          if (step > results.motion.maxFrameStep) {
            results.motion.maxFrameStep = step
            results.motion.worst = [label, action.duration * t, parts[i]]
          }
        }
        for (const node of target.slice(2)) {
          if (!node?.parent || !actor.rest.has(node)) continue
          const len = actor.rest.get(node).restLocalPos.length()
          if (len > 1e-4) results.motion.maxStretch = Math.max(results.motion.maxStretch, node.position.length() / len)
        }
        previous = positions
      }
      if (swap) {
        swap.sample(mouthCue(action, action.duration * t) ?? null)
        const src = headLayers(swap.donor), dst = headLayers(actor)
        const error = src.head.getWorldPosition(new Vector3()).distanceTo(dst.head.getWorldPosition(new Vector3()))
        if (!Number.isFinite(error) || error > .0001 || [...dst.layers].some(m => m.visible) ||
          ![...src.layers].some(m => m.visible)) throw Error('head_pivot_or_visibility:' + error)
        results.heads.frames++
        results.heads.maxPivotError = Math.max(error, results.heads.maxPivotError)
      }
      results.frames++
    }
    results.passed++
  } catch (e) {
    results.failed.push([label, e.message])
    if (results.failed.length <= 5) console.error(label, e.stack)
  } finally {
    swap?.dispose()
    engine?.dispose()
    if (!reusable) driver?.dispose()
  }
}
if (!source) throw Error('provide a local model.glb')
if (process.argv.includes('--native') || process.argv.includes('--jp')) {
  const jp = process.argv.includes('--jp')
  const actor = await loader.load(buffer(readFileSync(source)))
  const target = anchors(actor)
  const entries = jp ? JSON.parse(readFileSync('src/data/jpEx.json')).map(student => ({
    actor: student.studio, file: student.file,
    clips: [...student.cutins, ...student.battles],
  })) : parseNativeCatalog(JSON.parse(readFileSync(join(folder, 'models.json'))))
  for (const item of entries) {
    const data = jp ? readFileSync(join(process.env.JP_EX_FIXTURE_DIR || 'public', 'jp-ex', item.file))
      : readFileSync(join(dirname(source), item.actor.replaceAll('/', '_') + '.glb'))
    const driver = await loader.load(buffer(data[0] === 31 ? gunzipSync(data) : data))
    const engine = new RetargetEngine(actor, driver)
    engine.colliders.floorEnabled = !jp
    for (const entry of item.clips) {
      const tag = [item.actor, entry.index, entry.name].join('/')
      try {
        const clip = jp ? driver.animations.find(c => c.name === entry.name) : driver.animations[entry.index]
        if (!clip || clip.name !== entry.name || !clip.tracks.length ||
          Math.abs(clip.duration - entry.duration) > .002) throw Error('mismatched_clip')
        engine.setClip(clip.name)
        for (const t of [0, .33, .66, .97]) {
          verifyFrame(engine, target, t * clip.duration, undefined, clip)
          results.frames++
        }
        results.passed++
      } catch (e) {
        results.failed.push([tag, e.message])
        if (results.failed.length <= 5) console.error(tag, e.message)
      }
    }
    engine.dispose()
    driver.dispose()
  }
  actor.dispose()
} else if (process.argv.includes('--all-actors')) {
  const action = actionById.get(process.env.RECAST_ACTION || 'story/hina-original-hina-vs-hoshino-2cutscene-01')
  const driver = await load(action)
  for (const path of readdirSync(dirname(source)).filter(path => path.endsWith('.glb')).sort()) {
    const reverse = process.argv.includes('--donors')
    const file = join(dirname(source), path)
    const actor = await loader.load(buffer(readFileSync(reverse ? source : file)))
    await run(actor, action, path, driver, reverse ? file : undefined)
    actor.dispose()
  }
  driver.dispose()
} else {
  const actor = await loader.load(buffer(readFileSync(source)))
  const selected = catalog.actions.filter(a => !process.env.RECAST_PATTERN || new RegExp(process.env.RECAST_PATTERN).test(a.id))
  for (const [i, action] of selected.entries()) {
    await run(actor, action, action.id)
    if (i % 250 === 0) console.error(i, '/', selected.length, 'errors', results.failed.length)
  }
  for (const scene of catalog.scenes) {
    for (const role of scene.roles) {
      const parts = role.parts.map(p => ({...p, clip: actionById.get(p.action)}))
      for (const p of parts) {
        if (!activePart(parts, p.at + p.span / 2, scene.duration)) throw Error('inactive ' + scene.id)
      }
    }
  }
  actor.dispose()
}
console.log(JSON.stringify(results))
if (results.failed.length) process.exitCode = 1
