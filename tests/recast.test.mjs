import { nativeFixtureRoot, nativeFixtureFile } from './recast-local-fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { AnimationClip, Bone, BufferGeometry, Float32BufferAttribute, Group, Mesh, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three'
import { activePart, activeWindow, mouthCue, applyMouthCue } from '../src/engine/RecastTrack.ts'
import { ExCamera } from '../src/engine/ExCamera.ts'
import { HeadSwap, headLayers, selectHeadAccessories } from '../src/engine/HeadSwap.ts'
import { actionScene } from '../src/services/recastActions.ts'
import { parseRecastCatalog, readRecastCamera, readRecastMotion } from '../src/services/recastCatalog.ts'
import { stagePerformance, roleSlot, recastRole, setHead, waitForCast } from '../src/services/recastStage.ts'
import { useStudioStore as store } from '../src/store/useStudioStore.ts'

const motion = (name = 'Dance_Start') => ({ id: 'game/' + name, name, kind: 'game',
  rig: 'student', duration: 1, matched: 7, paths: 8, file: 'ae/ae123456789abcdef1234567.glb.gz' })
const catalog = () => ({ version: 1, actions: [motion()], scenes: [{
  id: 'group/a', name: 'Dance', kind: 'joint', duration: 1,
  roles: [{ key: 'left', parts: [{ action: motion().id, at: 0, span: 1, offset: 0, speed: 1 }] }],
}] })

test('recast catalog rejects invalid assets, duplicate roles, unknown parts and bad clocks', async () => {
  assert.equal(parseRecastCatalog(catalog()).actions.length, 1)
  for (const change of [
    c => { c.actions[0].file = '../upload.glb.gz' },
    c => { c.actions[0].matched = 5 },
    c => { c.actions[0].mouth = [[0, NaN]] },
    c => { c.actions.push(motion()) },
    c => { c.scenes[0].roles.push(c.scenes[0].roles[0]) },
    c => { c.scenes[0].roles[0].parts[0].action = 'game/unlisted' },
    c => { c.scenes[0].roles[0].parts[0].speed = 0 },
    c => { c.scenes[0].roles[0].parts[0].hold = 1 },
    c => { c.scenes[0].background = '../invalid.bg.gz' },
    c => { c.scenes[0].camera = { file: 'ae/ae123456789abcdef1234567.bin', original: '../camera.bin', cuts: [], fps: 60 } },
    c => { c.scenes[0].roles[0].parts[0].span = 2 },
    c => { c.scenes[0].camera = { file: 'https://example.org/x', cuts: [], fps: 1 } },
  ]) {
    const c = catalog()
    change(c)
    assert.throws(() => parseRecastCatalog(c), /invalid_recast/)
  }
  await assert.rejects(readRecastMotion({ ...motion(), file: '../a' }, new AbortController().signal), /invalid_recast_path/)
})

test('director and partner windows are half open, preserve gaps and switch exactly at cuts on reverse seek', () => {
  const part = { clip: new AnimationClip('intro', 3, []), at: 0, span: 1, offset: .2, speed: 2 }
  const middle = { ...part, at: 1, span: 1, offset: 0, speed: 1 }
  const last = { ...middle, at: 2.5, span: .5 }
  const list = [part, middle, last]
  assert.equal(activePart(list, .5, 3).time, 1.2)
  assert.equal(activePart(list, 1, 3).part, middle)
  assert.equal(activePart(list, 2.1, 3), undefined)
  assert.equal(activePart(list, 3, 3).part, last)
  assert.equal(activePart(list, .999, 3).part, part)
  assert.equal(activeWindow([[2, 4]], 1.9, 10), false)
  assert.equal(activeWindow([[2, 4]], 2, 10), true)
  assert.equal(activeWindow([[2, 4]], 4, 10), false)
  assert.equal(activeWindow([[2, 4]], 4, 4), true)
})

test('the authored camera takes the incoming key only at a director cut', () => {
  const view = new ExCamera(), root = new Group()
  const shot = { id: 'local', duration: 1, stride: 10, fps: 1, near: .1, far: 10 }
  const record = x => [x, 0, 0, 0, 0, 0, 1, 34 + x, .1, 10 + x]
  const track = { values: new Float32Array([...record(0), ...record(4)]), cuts: new Set([1]) }
  const sample = t => view.sample(shot, t, root, { x: 0, y: 0, width: 960, height: 540 }, 960, 540, track)
  assert.equal(sample(.99).position.x, 0)
  assert.equal(sample(1).position.x, 4)
  assert.equal(sample(.5).fov, 34)
  track.cuts.clear()
  assert.equal(sample(.5).position.x, 2)
  assert.equal(sample(.5).far, 12)
})

test('mouth shape follows clip time, parent names and rest weights when seeking backwards', () => {
  const a = { name: 'mesh_0', parent: { name: 'Mouth_201' }, morphTargetInfluences: [1] }
  const b = { name: 'mouth_301', morphTargetInfluences: [1] }
  const model = { mouthMeshes: [a, b], restMouthWeights: new Map([[a, [1]], [b, [1]]]) }
  const part = { mouth: [[.5, 201], [.8, 302]] }
  for (const [t, values] of [[.5, [0, 1]], [.9, [1, 0]], [.2, [1, 1]]]) {
    applyMouthCue(model, mouthCue(part, t))
    assert.deepEqual([a.morphTargetInfluences[0], b.morphTargetInfluences[0]], values)
  }
})

test('only detached head-weighted body islands move and outlines restore with the geometry', () => {
  const g = new BufferGeometry()
  // Vertices 3..6 make a connected neck with just one non-head vertex.
  // The last vertex is used only by a separate primitive in the same buffer.
  g.setIndex([0, 1, 2, 3, 4, 5, 4, 5, 6])
  g.setAttribute('skinIndex', new Uint16BufferAttribute([0, 1, 1, 0, 0, 0, 2, 0].flatMap(i => [i, 2, 0, 0]), 4))
  g.setAttribute('skinWeight', new Float32BufferAttribute(Array.from({ length: 8 }, () => [.97, .03, 0, 0]).flat(), 4))
  const head = new Bone(), glasses = new Bone(), spine = new Bone()
  head.add(glasses)
  const mesh = new SkinnedMesh(g), outline = new Mesh(g)
  mesh.skeleton = new Skeleton([head, glasses, spine])
  outline.userData.isOutline = true
  mesh.add(outline)
  for (const material of ['Student_Body', 'Student_Alpha']) for (const include of [true, false]) {
    const model = { bodyMeshes: [mesh], materialNames: () => [material] }
    const selection = selectHeadAccessories(model, head, include)
    assert.equal(selection.has(mesh), true)
    assert.equal(outline.geometry, mesh.geometry)
    assert.deepEqual([...mesh.geometry.index.array], include ? [0, 1, 2] : [3, 4, 5, 4, 5, 6])
    assert.equal(g.index.count, 9)
    selection.restore()
    assert.equal(mesh.geometry, g)
    assert.equal(outline.geometry, g)
  }
})

test('head swaps include the independent EyeMouth_Cutin layer on story actors', () => {
  const eye = { name: 'NP0206_EyeMouth_Cutin' }
  const model = {
    rest: new Map([[{ name: 'Bip001_Head' }, {}]]), mouthMeshes: [],
    bodyMeshes: [eye, { name: 'CH_Hair' }, { name: 'CH_Face' }, { name: 'CH_Body' }],
    materialNames: mesh => [mesh.name],
  }
  assert.ok(headLayers(model).layers.has(eye))
  eye.name = 'CH_EyeMouth_Cutin_Mouth_707'
  assert.equal(headLayers(model), undefined)
})

test('head swap refuses merged surfaces before mutating either actor', () => {
  const model = {
    rest: new Map([[{ name: 'Bip001_Head' }, {}]]), mouthMeshes: [], bodyMeshes: [{}],
    materialNames: () => ['C_Face', 'C_Hair', 'C_EyeMouth', 'C_Body'],
    setPartEnabled() { assert.fail('mutated a shared mesh') },
  }
  assert.equal(headLayers(model), undefined)
  assert.throws(() => new HeadSwap(model, model), /head_layers_unavailable/)
})

test('Start / Ing / End compose by source rig and use a single clock', () => {
  const list = [motion(), { ...motion('Dance_Ing'), rig: 'other', duration: 20 }, motion('Dance_Ing'), motion('Dance_End')]
  assert.deepEqual(actionScene(list[0], list, true).roles[0].parts.map(s => s.at), [0, 1, 2])
  assert.equal(actionScene(list[0], list, false).duration, 1)
})

const setup = () => ({
  slots: ['left', 'right'].map((key, i) => roleSlot(i + 1, 'group/a', key, i ? 'Hina' : 'Aru', {})),
  duration: 4,
})
test('an early furniture update cannot clamp a requested time to zero before the actors load', async () => {
  const { newProp } = await import('../src/engine/PropTypes.ts')
  const prop = newProp('local:stage')
  const testStage = { ...setup(), props: [prop] }
  for (const s of testStage.slots) s.clip = 'Dance'
  await stagePerformance({ playing: false }, () => testStage)
  const actions = store.getState()
  actions.seek(3.4)
  actions.upsertProp({ ...prop, status: 'ready', clips: [] })
  assert.equal(store.getState().timeline.time, 3.4)
  actions.updateRuntime(1, { status: 'ready', clips: [{ name: 'Dance', duration: 2 }] })
  assert.equal(store.getState().timeline.time, 3.4)
  actions.updateRuntime(2, { status: 'ready', clips: [{ name: 'Dance', duration: 4 }] })
  assert.equal(store.getState().timeline.time, 3.4)
  assert.equal(store.getState().timeline.duration, 4)
})

test('camera inspection jumps to a live window without discarding the authored shot', async () => {
  const { frameRole } = await import('../src/services/recastStage.ts')
  const stage = setup()
  const original = { shot: { id: 'actor-camera' } }
  stage.slots[1].recast.camera = original
  stage.slots[1].recast.windows = [[2.5, 3.5]]
  await stagePerformance({ playing: false }, () => stage)
  assert.throws(() => frameRole('missing'), /unknown_recast_role/)
  assert.throws(() => frameRole(1, 'unknown'), /invalid_recast_frame/)
  frameRole('right', 'face')
  const { camera, timeline, slots } = store.getState()
  assert.deepEqual(camera.recastFocus, { slot: 2, face: true })
  assert.equal(timeline.time, 2.5)
  assert.equal(slots[1].recast.camera, original)
  recastRole(2, 'Mika')
  assert.equal(store.getState().camera, camera)
  frameRole()
  assert.equal(store.getState().camera.recastFocus, undefined)
  assert.equal(store.getState().timeline, timeline)
  assert.equal(store.getState().slots[1].recast.camera, original)
  frameRole(1)
  await stagePerformance({}, setup)
  assert.equal(store.getState().camera.recastFocus, undefined)
})

test('casting changes one actor, retaining the original motion, timeline, position and other seat', async () => {
  await stagePerformance({ playing: false }, setup)
  store.getState().seek(1.25)
  const { slots, timeline, joint } = store.getState()
  recastRole('right', 'Mika')
  const current = store.getState()
  assert.equal(current.slots[0], slots[0])
  assert.equal(current.slots[1].motion, slots[1].motion)
  assert.equal(current.slots[1].position, slots[1].position)
  assert.equal(current.slots[1].actor, 'Mika')
  assert.equal(current.timeline, timeline)
  assert.equal(current.joint, joint)
  assert.throws(() => recastRole('right', 'local:motion:bad'), /unknown_recast_actor/)
  assert.throws(() => recastRole('absent', 'Hina'), /unknown_recast_role/)
  const pending = waitForCast()
  setHead(2, 'Aru')
  await assert.rejects(pending, /superseded/)
  store.getState().updateRuntime(2, { headStatus: 'error' })
  await assert.rejects(waitForCast(), /head_unavailable/)
  setHead('right')
  assert.equal(store.getState().slots[1].headActor, undefined)
})

test('a superseded cast or invalid role cannot overwrite the active stage', async () => {
  let unlock
  const gate = new Promise(resolve => { unlock = resolve })
  const slow = stagePerformance({}, async () => { await gate; return setup() })
  await stagePerformance({}, setup)
  const current = store.getState().slots
  unlock()
  await assert.rejects(slow, { name: 'AbortError' })
  await assert.rejects(stagePerformance({ actors: { extra: 'Aru' } }, setup), /unknown_recast_role/)
  assert.equal(store.getState().slots, current)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(stagePerformance({ signal: controller.signal }, setup), { name: 'AbortError' })
})

test('a missing clip cannot silently fall back to an unrelated café motion', async () => {
  const stage = setup()
  stage.slots[0].clip = 'Scene'
  await stagePerformance({}, () => stage)
  store.getState().updateRuntime(1, { status: 'ready', clips: [{ name: 'Cafe_Reaction', duration: 2 }] })
  await assert.rejects(waitForCast(), /recast_load_failed/)
  assert.equal(store.getState().slots[0].clip, 'Scene')
})

test('furniture viewpoints avoid overlapping stage actors and a hidden throne actor', async () => {
  const { cafeCamera } = await import('../src/services/cafeCatalog.ts')
  assert.equal(cafeCamera('CH0139_my_event072_throne_02_01'), 'side')
  assert.equal(cafeCamera('CH0139_my_event072_throne_01_01'), 'cafeTable')
  assert.equal(cafeCamera('CH0273_Cafe_my_event073_idolstage_02'), 'front')
  assert.equal(cafeCamera('Cafe_Reaction'), 'cafeTable')
})

test('overlapping alternate furniture tracks never stack models on the same chair or bed', async () => {
  const { cafeRoles } = await import('../src/services/recastExisting.ts')
  const make = (student, branch, start = 0) => ({ student, role: student + '_' + branch, start,
    track: 'RequiredTrack_10094_10095', duration: branch ? 4 : 8, clipIn: 0 })
  const bed = { motions: [make(10094, 0), make(10094, 1), make(10095, 0), make(10095, 1), make(10095, 1, 4)] }
  for (const i of [0, 1]) {
    const result = cafeRoles(bed, i)
    assert.deepEqual(result.map(r => r.student), [10094, 10095])
    assert.deepEqual(result[1].windows, [[0, i ? 4 : 8]])
  }
  const throne = { motions: [make(20039, 0), make(20039, 1)] }
  assert.equal(cafeRoles(throne, 0).length, 1)
  assert.equal(cafeRoles(throne, 1).length, 1)
})

test('the joint index is local, searchable by original actor and can filter seat counts', async t => {
  const { listRecasts } = await import('../src/services/recastIndex.ts')
  t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected network request') })
  const rows = await listRecasts({ source: 'combo', search: '日奈', minSeats: 2 })
  assert.ok(rows.some(row => row.actors.includes('Hina (Dress)')))
  assert.ok(rows.every(row => row.roles.length >= 2))
  assert.equal((await listRecasts({ source: 'combo', kind: 'ride' })).length, 13)
  await assert.rejects(listRecasts({ minSeats: 0 }), /invalid_min_seats/)
})

test('EX seat discovery reads only the cast manifest and can recover from a network failure', async t => {
  const { exRoles } = await import('../src/services/recastExisting.ts')
  let count = 0
  t.mock.method(globalThis, 'fetch', async path => {
    assert.match(String(path), /jp-26012-0-cast-.*\.json$/)
    if (++count === 1) return new Response(null, { status: 503 })
    return Response.json({ fps: 60, frames: 601, role: 'copy', file: 'lazy.bin',
      actors: [{ first: 320, end: 600, tracks: [] }] })
  })
  await assert.rejects(exRoles('jp-26012-0'), /effectLoadFailed/)
  const roles = await exRoles('jp-26012-0')
  assert.equal(roles[1].key, 'copy1')
  assert.equal(roles[1].start, 320 / 60)
  assert.equal(roles[1].end, 10)
  await exRoles('jp-26012-0')
  assert.equal(count, 2)
})

const dir = nativeFixtureRoot
test('installed motion pack resolves each scene, performer and lens from local files', {
  skip: !existsSync(dir + 'index.json') && 'supply a local jp-recast bake',
}, async t => {
  globalThis.document ??= { baseURI: 'https://fixtures.test/' }
  const data = parseRecastCatalog(JSON.parse(readFileSync(dir + 'index.json')))
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(nativeFixtureFile(url))))
  const signal = new AbortController().signal
  const index = new Map(data.actions.map(a => [a.id, a]))
  for (const action of index.values()) assert.ok(existsSync(dir + action.file), action.file)
  for (const scene of data.scenes) {
    if (scene.camera) {
      const camera = await readRecastCamera(scene, signal)
      if (scene.camera.original) {
        const source = await readRecastCamera(scene, signal, true)
        assert.deepEqual(camera.cuts, source.cuts)
        assert.equal(camera.values.length, source.values.length)
        // Reframing can dolly or move the near plane, never change rotation, FOV or far.
        for (let i = 0; i < camera.values.length; i += 10) {
          for (const j of [3, 4, 5, 6, 7, 9]) assert.equal(camera.values[i + j], source.values[i + j])
        }
      }
    }
    for (const role of scene.roles) {
      const first = index.get(role.parts[0].action)
      const loaded = await readRecastMotion(first, signal)
      assert.equal(loaded.clip.name, first.name)
      assert.ok(loaded.file.size > 0)
    }
  }
})


test('miniatures and inverted reflections preserve placement without scaling twice', async () => {
  const { isolateCastScale, scaleAt, scaleAroundRoot } = await import('../src/engine/RecastScale.ts')
  const { Vector3, VectorKeyframeTrack } = await import('three')
  const signed = new VectorKeyframeTrack('Bip001.scale', [0, 1], [-1, -1, -1, .125, .125, .125])
  const original = new AnimationClip('copy', 1, [signed])
  const { clip, scale } = isolateCastScale(original)
  assert.notEqual(clip, original)
  assert.equal(original.tracks[0], signed)
  assert.deepEqual([...clip.tracks[0].values], [1, 1, 1])
  const parent = new Group(), holder = new Group(), root = new Group(), head = new Group()
  parent.add(holder)
  holder.add(root)
  root.add(head)
  parent.position.set(.1, -.2, 0)
  holder.rotation.y = .4
  holder.position.set(-2, -1, .5)
  holder.scale.set(2, 2, 2)
  const placement = { position: holder.position.toArray(), scale: holder.scale.toArray() }
  root.position.set(.2, -.7, 4)
  head.position.set(0, .35, 0)
  const point = root.getWorldPosition(new Vector3())
  for (const time of [0, 1, .5, .15, 0]) {
    const k = scaleAt(scale, time)
    scaleAroundRoot(holder, root, placement, k)
    assert.ok(root.getWorldPosition(new Vector3()).distanceTo(point) < 1e-6)
    assert.ok(Math.abs(head.getWorldPosition(new Vector3()).y - point.y - .7 * k) < 1e-6)
  }
})

test('a cast request waits for the next successful draw, including after a failed effects frame', async () => {
  const { notifyRecastDraw } = await import('../src/engine/RecastTrack.ts')
  await stagePerformance({}, setup)
  for (const id of [1, 2]) store.getState().updateRuntime(id, { status: 'ready' })
  globalThis.window = {}
  try {
    let done = false
    const pending = waitForCast().then(() => { done = true })
    await Promise.resolve()
    assert.equal(done, false)
    notifyRecastDraw()
    await pending
    assert.equal(done, true)
    const controller = new AbortController()
    const aborted = waitForCast(controller.signal)
    controller.abort()
    await assert.rejects(aborted, { name: 'AbortError' })
    notifyRecastDraw()
  } finally { delete globalThis.window }
})

test('swapping two seats moves head and body once and leaves the stage clock untouched', async () => {
  const { recastMany, exchangeRoles } = await import('../src/services/recastStage.ts')
  await stagePerformance({ playing: false }, setup)
  setHead('right', 'Mika')
  store.getState().seek(1.4)
  const { timeline, slots, props } = store.getState()
  assert.throws(() => recastMany({ left: 'Mika', right: 'unknown' }), /unknown_recast_actor/)
  assert.equal(store.getState().slots, slots)
  let edits = 0
  const stop = store.subscribe(() => { edits++ })
  exchangeRoles('left', 'right')
  stop()
  assert.equal(edits, 1)
  const state = store.getState()
  assert.equal(state.timeline, timeline)
  assert.equal(state.props, props)
  assert.equal(state.slots[0].headActor, 'Mika')
  assert.equal(state.slots[0].actor, 'Hina')
  assert.equal(state.slots[1].actor, 'Aru')
  assert.equal(state.slots[0].motion, slots[0].motion)
  assert.equal(state.slots[1].motion, slots[1].motion)
  assert.equal(state.slots[1].headActor, undefined)
})

test('a complete joint phase uses the paired marks regardless of lineup order, keeping explicit overrides', async () => {
  const { lineupScene } = await import('../src/services/recastActions.ts')
  const actions = ['rs', 're', 'ls', 'le'].map(id => ({ ...motion(id), id, kind: 'joint' }))
  const library = new Map(actions.map(a => [a.id, a]))
  const scenes = [{ kind: 'joint', roles: [
    { position: [.15, 0, -.05], parts: [{ action: 'rs' }, { action: 're' }] },
    { position: [0, 0, 0], parts: [{ action: 'ls' }, { action: 'le' }] },
  ] }]
  const pair = (first, second, opts) => lineupScene([
    { key: 'one', action: first, ...opts }, { key: 'two', action: second },
  ], library, scenes).roles.map(r => r.position)
  assert.deepEqual(pair('ls', 'rs'), [[0, 0, 0], [.15, 0, -.05]])
  assert.deepEqual(pair('re', 'le'), [[.15, 0, -.05], [0, 0, 0]])
  assert.deepEqual(pair('ls', 'rs', { position: [-1, 2, 3] }), [[-1, 2, 3], [.15, 0, -.05]])
  assert.deepEqual(pair('ls', 're'), [[-.475, 0, 0], [.475, 0, 0]])
  assert.deepEqual(pair('ls', 'ls'), [[-.475, 0, 0], [.475, 0, 0]])
})

test('free lineups hold shorter takes, bound seat count, and refuse invalid coordinates', async () => {
  const { lineupScene } = await import('../src/services/recastActions.ts')
  const a = motion(), b = { ...motion('Dance_End'), duration: 5 }
  const library = new Map([[a.id, a], [b.id, b]])
  const members = [{ key: 'a', action: a.id }, { key: 'b', action: b.id, yaw: 15 }]
  const scene = lineupScene(members, library)
  assert.equal(scene.duration, 5)
  assert.equal(scene.roles[1].yaw, 15)
  const first = { ...scene.roles[0].parts[0], clip: a }
  assert.equal(activePart([first], 3, 5).time, 1)
  assert.throws(() => lineupScene([...members, ...members], library), /invalid_lineup/)
  assert.throws(() => lineupScene([{ ...members[0], position: [0, NaN, 0] }], library), /invalid_lineup/)
  assert.throws(() => lineupScene([], library), /invalid_lineup/)
})

test('native model takes can have duplicate names but must keep distinct indices', async () => {
  const { parseNativeCatalog } = await import('../src/services/recastCatalog.ts')
  const clips = [0, 1].map(index => ({ index, name: 'duplicate', duration: 3 }))
  const catalog = { version: 1, models: [{ actor: 'Aru', clips }] }
  assert.equal(parseNativeCatalog(catalog)[0].clips[1].index, 1)
  clips[1].index = 0
  assert.throws(() => parseNativeCatalog(catalog), /invalid_model_clip/)
})

test('formation release matches legacy spellings and favors the same source rig', async () => {
  const { pickupPair } = await import('../src/services/recastActions.ts')
  const picked = { ...motion('A_Fomation Pickup'), kind: 'formation' }
  const idle = { ...motion('A_Formation_Idle'), kind: 'formation' }
  assert.equal(pickupPair(picked, [{ ...idle, rig: 'other' }, idle]), idle)
})

test('a transient motion file follows a clip change but cannot become a cast member', async () => {
  const { recast } = await import('../src/services/recast.ts')
  const scene = setup()
  const slot = scene.slots[0]
  slot.motion = 'local:motion:recast:test'
  slot.recast.file = new File(['test'], 'motion.glb')
  slot.recast.parts = []
  await stagePerformance({}, () => scene)
  store.getState().setClip('another take')
  assert.equal(store.getState().slots[0].recast.file, slot.recast.file)
  assert.equal(store.getState().slots[0].recast.parts, undefined)
  assert.throws(() => recast.cast('left', slot.motion), /unknown_recast_actor/)
  store.getState().assign('motion', 'Hina')
  assert.equal(store.getState().slots[0].recast, undefined)
  assert.throws(() => recast.play('combo/1/9'), /invalid_recast_id/)
})

test('role seeks skip empty intervals and respect the exclusive end of an EX copy', async () => {
  const { seekRole } = await import('../src/services/recastStage.ts')
  const stage = setup()
  stage.slots[1].recast.windows = [[.5, 1], [2, 4]]
  stage.slots[1].recast.exCopyOf = 1
  await stagePerformance({ playing: false }, () => stage)
  assert.equal(seekRole('right', 1)[1].active, true)
  assert.equal(store.getState().timeline.time, 2)
  seekRole('right', 4)
  assert.equal(store.getState().timeline.time, .5)
  assert.throws(() => seekRole('right', NaN), /invalid_recast_time/)
})

test('a mounted face follows native morph changes even without baked mouth cues', async () => {
  const { bindMouthTransfer } = await import('../src/engine/RetargetEngine.ts')
  const make = () => {
    const mouthMeshes = [201, 301, 401].map(id => ({ name: 'mouth_' + id, morphTargetInfluences: [1] }))
    return { mouthMeshes, restMorphWeights: new Map(mouthMeshes.map(m => [m, [1]])) }
  }
  const body = make(), head = make()
  const update = bindMouthTransfer(body, head)
  for (const index of [1, 2, 0]) {
    body.mouthMeshes.forEach((m, i) => { m.morphTargetInfluences[0] = i === index ? 0 : 1 })
    update()
    assert.deepEqual(head.mouthMeshes.map(m => m.morphTargetInfluences), body.mouthMeshes.map(m => m.morphTargetInfluences))
  }
})

test('head donors follow their role and reset independently through the public API', async () => {
  const { recast } = await import('../src/services/recast.ts')
  await assert.rejects(stagePerformance({ heads: { unknown: 'Hina' } }, setup), /unknown_recast_role/)
  const options = { playing: false, heads: { left: 'Mika' } }
  await stagePerformance(options, () => ({
    ...setup(), slots: [roleSlot(1, 'group/a', 'left', 'Aru', options)],
  }))
  assert.equal(store.getState().slots[0].headActor, 'Mika')
  recast.head('left', 'Hina')
  assert.equal(store.getState().slots[0].actor, 'Aru')
  assert.equal(store.getState().slots[0].headActor, 'Hina')
  recast.head('left')
  assert.ok(store.getState().slots.every(slot => !slot.headActor))
})

test('static motion grades work in both directions and seeded cross-casts stay in A/B', async () => {
  const m = await import('../src/services/recastCompatibility.ts')
  const id = 'model/Sakurako%20(Idol)/21'
  const actor = 'Asuna (School Uniform)'
  const row = m.compatibility(id, actor)
  assert.deepEqual([row.clip, row.model, row.grade, row.reason], [439953, 2570977, 'D', 'body_prop'])
  assert.deepEqual(m.compatibleActors(id, { grades: 'D', family: row.family }).find(x => x.actor === actor), row)
  assert.deepEqual(m.compatibleActions(actor).find(x => x.id === id), row)
  assert.equal(m.compatibility('model/missing/1', actor), undefined)
  const models = m.compatibleActors(id).map(x => x.actor)
  const pair = m.randomPair(98, models)
  assert.deepEqual(m.randomPair(98, models.toReversed()), pair)
  const scope = { actors: new Set([pair.actor]), motions: new Set([pair.id]) }
  assert.deepEqual(m.randomPair(17, models, undefined, undefined, 'AB', scope), pair)
  assert.throws(() => m.randomPair(17, models, undefined, undefined, 'AB', { ...scope, actors: new Set() }), /no_compatible_pair/)
  assert.throws(() => m.randomPair(17, models, undefined, undefined, 'AB', { ...scope, motions: new Set() }), /no_compatible_pair/)
  assert.notEqual(pair.actor, pair.source)
  assert.match(pair.grade, /^[AB]$/)
  assert.equal(m.partCompatibility('head', 'Mika', actor).reason, 'head_cut')
  assert.equal(m.partCompatibility('weapon', 'Mika', actor).grade, 'C')
  assert.equal(m.pickerFit('weapon', 'Mika', actor).risk, true)
  assert.equal(m.pickerFit('weapon', 'Material Development Club Member', 'Yoshimi (Band)').blocked, true)
  assert.equal(m.pickerFit('actor', actor, 'Hina', id).risk, true)
  assert.equal(m.pickerFit('actor', actor, 'Hina', id, actor), undefined)
  assert.equal(m.pickerFit('head', actor, actor), undefined)
  assert.throws(() => m.randomPart(98, 'weapon', 'Yoshimi (Band)', ['Material Development Club Member'], 'ABCD'), /no_compatible_pair/)
  assert.match(m.randomPart(98, 'halo', actor, models).grade, /^[AB]$/)
  assert.throws(() => m.randomPart(98, 'head', actor, models), /no_compatible_pair/)
  assert.throws(() => m.randomPair(98, models, actor, id), /no_compatible_pair/)
})
