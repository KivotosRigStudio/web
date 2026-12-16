// node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast_sessions.mjs <directory-of-models>
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { ClipPlayer } from '../src/engine/ClipPlayer.ts'
import { ModelLoader } from '../src/engine/ModelLoader.ts'
import { RetargetEngine } from '../src/engine/RetargetEngine.ts'
import { activePart, activeWindow } from '../src/engine/RecastTrack.ts'
import { cafeWindowFor } from '../src/engine/CafeMotionWindow.ts'
import { canonicalBoneName } from '../src/engine/RigDefinition.ts'
import { jpAssets } from '../src/services/jpAssets.ts'

const directory = process.argv[2]
if (!directory) throw Error('provide the folder of actor GLBs')
globalThis.self ??= globalThis
globalThis.document ??= { baseURI: 'https://fixtures.invalid/' }
const native = globalThis.fetch
globalThis.fetch = (url, options) => {
  const loc = new URL(url)
  if (loc.protocol === 'blob:') return native(url, options)
  if (loc.origin !== 'https://fixtures.invalid') throw Error('nonlocal request')
  return Promise.resolve(new Response(readFileSync(join('public', loc.pathname))))
}
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} })
jpAssets.actors = '/jp-actors/'
const { recast } = await import('../src/services/recast.ts')
const { resumePickup } = await import('../src/services/recastActions.ts')
const { useStudioStore: store } = await import('../src/store/useStudioStore.ts')
const loader = new ModelLoader(1)
const buffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
const load = name => loader.load(buffer(readFileSync(join(directory, name.replaceAll('/', '_') + '.glb'))))
const actor = await load('Aru')
const stats = { furniture: 0, variants: 0, partners: 0, pickups: 0, releases: 0, scenes: 0, seats: 0, frames: 0, failed: [] }
const only = process.env.RECAST_MODE
const propStats = { models: 0, animatedVariants: 0, frames: 0 }
function sampleFurniture(model, prop) {
  const clip = model.animations.find(candidate => candidate.name === prop.clip)
  if (prop.clip) {
    assert.ok(clip?.duration > 0, 'missing/empty furniture clip: ' + prop.clip)
    propStats.animatedVariants++
  }
  const player = new ClipPlayer(model.root)
  try {
    for (const fraction of clip ? [0, .33, .66, .97] : [0]) {
      player.sample(clip, (clip?.duration ?? 0) * fraction)
      model.syncSwitchVisibility(clip)
      let visibleGeometry = 0
      model.root.traverseVisible(node => {
        if (!node.isMesh || !node.geometry?.getAttribute('position')?.count) return
        assert.ok(node.matrixWorld.elements.every(Number.isFinite), 'invalid furniture mesh: ' + node.name)
        visibleGeometry++
      })
      assert.ok(visibleGeometry, 'furniture has no visible geometry')
      propStats.frames++
    }
  } finally { player.dispose() }
}
async function sample(slot) {
  assert.equal(slot.actor, 'Aru')
  const source = slot.recast.file
  const driver = source ? await loader.load(await source.arrayBuffer()) : await load(slot.motion)
  const window = cafeWindowFor(source, driver.animations)
  const engine = new RetargetEngine(actor, driver, [...(window ? [window] : []), ...slot.externalClips])
  try {
    assert.ok(engine.animations.some(c => c.name === slot.clip), 'missing ' + slot.clip)
    engine.setClip(slot.clip)
    engine.colliders.floorEnabled = !slot.recast.worldSpace
    const duration = engine.duration
    assert.ok(duration > 0, 'empty duration')
    let sampled = 0
    const ranges = slot.recast.parts?.map(p => [p.at, p.at + p.span]) ?? slot.recast.windows ?? [[0, duration]]
    for (const [start, end] of ranges) {
      for (const t of [0, .33, .66, .97]) {
        const time = start + (end - start) * t
        if (!activeWindow(slot.recast.windows, time, duration)) continue
        const part = slot.recast.parts && activePart(slot.recast.parts, time, duration)
        if (slot.recast.parts && !part) continue
        engine.reset()
        engine.sample(time, 0, slot.rig, false, null, false, part?.part.clip, part?.time)
        actor.root.updateMatrixWorld(true)
        for (const bone of actor.rest.keys())
          if (!bone.matrixWorld.elements.every(Number.isFinite)) throw Error('nonfinite:' + bone.name)
        sampled++
        stats.frames++
      }
    }
    assert.ok(sampled > 0, 'no active frame')
    stats.seats++
  } finally { engine.dispose(); driver.dispose() }
}
async function check(id, execute) {
  try { await execute() } catch (e) {
    if (stats.failed.length < 4) console.error(id, e.stack)
    stats.failed.push([id, e.message])
  }
}
if (!only || only === 'cafe') {
  for (const item of await recast.furniture()) {
    if (!item.model || !item.motions.length) continue
    stats.furniture++
    let model
    try {
      for (const variant of item.motions.keys()) {
        const id = 'furniture/' + item.id + '/' + variant
        await check(id, async () => {
          const roles = recast.cafeRoles(item, variant)
          const actors = Object.fromEntries(roles.map(r => [r.key, 'Aru']))
          await recast.play(id, { actors, playing: false })
          const { slots, props } = store.getState()
          assert.equal(slots.length, roles.length)
          assert.equal(props.length, 1)
          assert.ok(props[0].file.size > 0)
          if (!model) {
            model = await loader.load(props[0].file)
            propStats.models++
          }
          sampleFurniture(model, props[0])
          for (const slot of slots) await sample(slot)
          stats.partners += slots.length - 1
          stats.variants++
        })
      }
    } finally { model?.dispose() }
  }
  stats.props = propStats
}
const catalog = await recast.catalog()
if (!only || only === 'pickup') {
  for (const a of catalog.actions.filter(a => a.kind === 'formation' && /pickup$/i.test(a.name))) {
    await check(a.id, async () => {
      await recast.pickup(a.id, 'Aru', { playing: false })
      recast.movePickup([.1, .35, -.2])
      assert.deepEqual(recast.status()[0].position, [.1, .35, -.2])
      await sample(store.getState().slots[0])
      stats.pickups++
      recast.releasePickup()
      const state = recast.status()[0]
      assert.deepEqual(state.position, [.1, 0, -.2])
      assert.match(state.clip, /idle$/i)
      await sample(store.getState().slots[0])
      stats.releases++
      const idle = store.getState().slots[0]
      assert.equal(resumePickup(), true)
      if (idle.externalClips.length > 1) assert.ok(store.getState().slots[0].externalClips === idle.externalClips)
      assert.deepEqual(recast.status()[0].position, [.1, 0, -.2])
      recast.releasePickup()
      assert.equal(recast.status()[0].clip, state.clip)
    })
  }
}
if (!only || only === 'scene') {
  for (const scene of catalog.scenes) await check(scene.id, async () => {
    const actors = Object.fromEntries(scene.roles.map(r => [r.key, 'Aru']))
    await recast.play(scene.id, { actors, playing: false })
    const { slots } = store.getState()
    if (scene.kind === 'story') {
      const stage = slots[0].recast.background
      assert.ok(stage?.data.items.length && stage.files.size)
      assert.ok(slots.every(s => s.recast.background === stage))
      assert.equal(stage.data.frames, Math.round(stage.data.fps * scene.duration) + 1)
    }
    for (const slot of slots) await sample(slot)
    stats.scenes++
  })
}
// The action roots own their lateral motion. Checking the role's static
// position alone misses reversed actors and overlapping animated models.
if (only === 'placements') {
  const models = readdirSync(directory).filter(f => f.endsWith('.glb')).sort()
  assert.ok(models.length)
  stats.placements = []
  for (const [group, right, left] of [['racing', 'ch0379', 'ch0380'], ['swimsuit', 'ch0346', 'ch0347']]) {
    await recast.play('group/' + group, { playing: false })
    const { slots } = store.getState()
    assert.deepEqual(slots.map(s => s.recast.role), [right, left])
    const record = { group, models: models.length, originalSamples: 0, swappedSamples: 0, closestRight: Infinity, closestLeft: -Infinity }
    for (const slot of slots) {
      const source = slot.recast.file
      const driver = source ? await loader.load(await source.arrayBuffer()) : await load(slot.motion)
      const isRight = slot.recast.role === right
      for (const file of models) await check(group + '/' + slot.recast.role + '/' + file, async () => {
        const name = file.slice(0, -4)
        const target = await load(name)
        const engine = new RetargetEngine(target, driver, slot.externalClips)
        try {
          const head = [...target.rest.keys()].find(b => canonicalBoneName(b.name) === 'bip001_head')
          assert.ok(head, 'missing head')
          engine.setClip(slot.clip)
          const original = slot.actor === name
          const times = original ? Array.from({ length: Math.ceil(engine.duration * 60) }, (_, i) => i / 60)
            : slot.recast.parts.flatMap(p => [0, .33, .66, .97].map(f => p.at + p.span * f))
          for (const t of times) {
            const pose = activePart(slot.recast.parts, t, engine.duration)
            assert.ok(pose, 'gap at ' + t)
            engine.reset()
            engine.sample(t, 0, slot.rig, false, null, false, pose.part.clip, pose.time)
            head.updateWorldMatrix(true, false)
            const x = head.matrixWorld.elements[12] + slot.position[0]
            if (isRight) record.closestRight = Math.min(record.closestRight, x)
            else record.closestLeft = Math.max(record.closestLeft, x)
            assert.ok(isRight ? x > 0 : x < 0, 'reversed x=' + x + ' at ' + t)
            if (original) record.originalSamples++
            else record.swappedSamples++
          }
        } finally {
          engine.dispose()
          target.dispose()
        }
      })
      driver.dispose()
    }
    stats.placements.push(record)
    console.error('verified', JSON.stringify(record))
  }
}
actor.dispose()
console.log(JSON.stringify(stats))
if (stats.failed.length) process.exitCode = 1
