// Exercise the public playback and recast API against local assets. No WebGL or network.
// JP_EX_FIXTURE_DIR=<assets> node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast_calls.mjs
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { storyTime } from '../src/engine/RecastTrack.ts'
import { jpAssets } from '../src/services/jpAssets.ts'

const fixtures = process.env.JP_EX_FIXTURE_DIR ?? 'public'
const filter = process.env.RECAST_PATTERN && new RegExp(process.env.RECAST_PATTERN)
const list = process.env.RECAST_CALL_LIST
globalThis.self ??= globalThis
globalThis.document ??= { baseURI: 'https://fixtures.invalid/' }
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} })
const fetchData = globalThis.fetch
globalThis.fetch = async (input, options) => {
  const url = new URL(input, document.baseURI)
  if (url.protocol === 'blob:' || url.protocol === 'data:') return fetchData(input, options)
  options?.signal?.throwIfAborted()
  const joint = /^\/api\/joint\/([a-z0-9-]+)\.joint\.br$/.exec(url.pathname)
  if (url.origin === 'http://localhost' && joint)
    return new Response(readFileSync(join(fixtures, 'studio-joints', joint[1] + '.glb')))
  if (url.origin !== 'https://fixtures.invalid') throw Error('nonlocal_request:' + url.origin)
  const base = /^\/(jp-ex|ex-camera)\//.test(url.pathname) ? fixtures : 'public'
  return new Response(readFileSync(join(base, url.pathname)))
}

// Match the published site's catalog. Enable JP-only roster additions before
// jpActors and the store take their initial snapshots.
jpAssets.actors = '/jp-actors/'
const { recast } = await import('../src/services/recast.ts')
const { useStudioStore: store } = await import('../src/store/useStudioStore.ts')
const result = { passed: 0, seats: 0, exchanges: 0, kinds: {}, staged: 0, storySamples: 0, failed: [] }
const ids = new Map()
const single = ['main']
async function verify(id, roles, stage) {
  if (filter && !filter.test(id)) return
  try {
    assert.ok(!ids.has(id), 'duplicate id')
    const opened = await recast.play(id, { playing: false, effects: false, camera: !id.startsWith('ex/') })
    assert.deepEqual(opened.map(s => s.role), roles)
    assert.ok(opened.every(s => s.scene === id && s.actor && s.clip))
    const before = store.getState()
    if (stage) {
      const track = before.slots[0].recast
      assert.equal(track.camera?.shot.id, stage)
      assert.ok(before.slots.every(s => s.recast.background && s.recast.background === track.background &&
        s.recast.camera === track.camera && s.recast.worldSpace))
      if (stage !== id) {
        assert.equal(track.storyClip?.stage, stage)
        assert.ok(track.storyClip.follow)
        for (const phase of [0, .125, .375, .625, .875, 1, .25]) {
          const time = storyTime(track.storyClip, phase * before.timeline.duration)
          assert.ok(time >= 0 && time <= track.camera.shot.duration)
          assert.ok(track.storyClip.parts.some(p => time >= p.at - .00001 && time < p.at + p.span))
          assert.ok(Math.floor(time * track.background.data.fps) < track.background.data.frames)
          result.storySamples++
        }
      }
      result.staged++
    }
    const cast = Object.fromEntries(opened.map(s => [s.role, s.actor === 'Aru' ? 'Mika' : 'Aru']))
    const changed = recast.castMany(cast)
    for (const [index, s] of changed.entries()) {
      assert.equal(s.actor, cast[s.role])
      assert.notEqual(s.actor, opened[index].actor)
      assert.equal(s.clip, opened[index].clip)
      assert.deepEqual(s.position, opened[index].position)
      const slot = store.getState().slots[index], previous = before.slots[index]
      assert.equal(slot.motion, previous.motion)
      assert.equal(slot.externalClips, previous.externalClips)
      assert.equal(slot.recast, previous.recast)
    }
    if (roles.length > 1) {
      recast.cast(roles[1], 'Hina')
      const swapped = recast.swap(roles[0], roles[1])
      assert.equal(swapped[0].actor, 'Hina')
      assert.equal(swapped[1].actor, cast[roles[0]])
      result.exchanges++
    }
    const after = store.getState()
    assert.equal(after.timeline, before.timeline)
    assert.equal(after.props, before.props)
    assert.equal(after.camera, before.camera)
    ids.set(id, roles)
    const kind = id.split('/')[0]
    result.kinds[kind] = (result.kinds[kind] ?? 0) + 1
    result.seats += roles.length
    if (++result.passed % 1000 === 0) console.error('checked', result.passed)
  } catch (e) {
    result.failed.push([id, e.message])
    if (result.failed.length <= 5) console.error(id, e.stack)
  }
}

for (const combo of recast.combos) await verify('combo/' + combo.id, combo.members.map((_, i) => 'seat' + (i + 1)))
for (const ride of recast.rides) await verify('combo/' + ride, ['seat1', 'seat2'])
for (const s of recast.ex) for (const c of s.cutins) {
  const id = 'ex/' + c.shot.id
  if (filter && !filter.test(id)) continue
  await verify(id, (await recast.exRoles(c.shot.id)).map(r => r.key))
}
for (const s of recast.battles) for (const i of s.battles.keys()) await verify('battle/' + s.id + '/' + i, single)
for (const item of await recast.furniture()) for (const i of item.motions.keys())
  await verify('furniture/' + item.id + '/' + i, recast.cafeRoles(item, i).map(r => r.key))
const { scenes, actions } = await recast.catalog()
const storySets = new Map(actions.filter(a => a.kind === 'story').map(a => [a.id, a.stage]))
for (const [id, stage] of storySets) assert.ok(stage, 'no scenery for ' + id)
for (const scene of scenes)
  await verify(scene.id, scene.roles.map(r => r.key), scene.kind === 'story' ? scene.id : undefined)
for (const m of await recast.native()) for (const c of m.clips) {
  if (c.story) assert.ok(storySets.has(c.story), c.name)
  await verify('model/' + encodeURIComponent(m.actor) + '/' + c.index, single, storySets.get(c.story))
}
for (const action of actions) await verify(action.id, single, action.stage)
if (!ids.size) throw Error('no_valid_calls')
if (!filter && !result.failed.length) {
  const rows = await recast.list()
  assert.equal(rows.length, ids.size)
  assert.equal(new Set(rows.map(r => r.id)).size, ids.size)
  for (const item of rows) {
    assert.deepEqual(item.roles, ids.get(item.id), item.id)
    assert.equal(item.actors.length, item.roles.length)
  }
  assert.equal((await recast.list({ minSeats: 2 })).length, result.exchanges)
  assert.equal((await recast.list({ candidatesOnly: true })).length, actions.filter(a => a.candidate).length)
  result.listed = rows.length
  // Both the public URLs and the browser must reach every action exactly once.
  // Loading the UI catalog after configuring jpAssets keeps its roster identical.
  const { sections, loadEntries, cardsFor, categoryFor } = await import('../src/components/recast/library.ts')
  const menu = new Set()
  result.categories = {}
  for (const category of Object.values(sections).flat()) {
    const items = await loadEntries(category)
    result.categories[category] = items.length
    for (const item of items) {
      assert.ok(!menu.has(item.id), 'repeated menu entry ' + item.id)
      assert.equal(categoryFor({ recast: { scene: item.id, nativeClip: item } }), category, item.id)
      assert.deepEqual(item.roles, ids.get(item.id), item.id)
      menu.add(item.id)
    }
    for (const lang of ['zh', 'ja', 'ko', 'en']) {
      const cards = cardsFor(items, category, store.getState().models, lang)
      const names = new Set()
      for (const card of cards) {
        const key = JSON.stringify([card.title, card.subtitle, card.duration?.toFixed(1)])
        assert.ok(card.title && card.subtitle && !names.has(key), lang + ' ' + category + ' ' + key)
        assert.equal(card.roles.length, card.names.length)
        names.add(key)
      }
    }
  }
  assert.equal(menu.size, ids.size)
  result.menu = menu.size
  const story = await recast.list({ kind: 'story' })
  assert.equal(story.length, storySets.size + scenes.filter(s => s.kind === 'story').length)
  assert.ok(story.every(row => row.source === 'scene' || row.stage === storySets.get(row.id)))
  // Independently enumerate matching solo edits. Reverse the member order
  // and compare the installed placements with the source performer marks.
  const pairs = new Set()
  for (const scene of scenes.filter(s => s.kind === 'story' && s.roles.length === 2)) {
    const [a, b] = scene.roles
    for (const left of a.parts) {
      if (left.hold || storySets.get(left.action) !== scene.id) continue
      const right = b.parts.find(p => !p.hold && storySets.get(p.action) === scene.id &&
        ['at', 'span', 'offset', 'speed'].every(k => Math.abs(p[k] - left[k]) < 1e-5))
      if (!right) continue
      const key = left.action + '+' + right.action
      if (pairs.has(key)) continue
      const same = (r, id) => r.parts.filter(p => p.action === id && !p.hold)
        .map(p => ['at', 'span', 'offset', 'speed'].map(k => Math.round(p[k] * 1e5)))
      if (JSON.stringify(same(a, left.action)) !== JSON.stringify(same(b, right.action))) continue
      await recast.lineup([{ key: 'second', action: right.action }, { key: 'first', action: left.action }],
        { actors: { first: 'Mika', second: 'Aru' }, playing: false })
      const slots = store.getState().slots
      assert.deepEqual(slots.map(s => s.position), [b, a].map(r => r.position ?? [0, 0, 0]))
      assert.ok(slots.every(s => s.recast.background && s.recast.camera?.shot.id === scene.id &&
        s.recast.storyClip?.follow === false && s.recast.worldSpace), key)
      pairs.add(key)
    }
  }
  result.storyPairs = pairs.size
}
if (list) writeFileSync(list, JSON.stringify(Object.fromEntries(ids)))
console.log(JSON.stringify(result))
if (result.failed.length) process.exitCode = 1
