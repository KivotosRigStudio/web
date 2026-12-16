import test from 'node:test'
import assert from 'node:assert/strict'
import { jpAssetTest, readJpFixture } from './jp-asset-fixtures.mjs'
import { Group, Vector3 } from 'three'
import manifest from '../src/data/exCamera.json' with { type: 'json' }
import { ExCamera, exShot, loadExShot } from '../src/engine/ExCamera.ts'

const pack = (id) => readJpFixture('ex-camera/' + id + '.bin')

test('the studio floor is hidden during the native camera shot and returns for the battle phase', async (t) => {
  const { SceneManager } = await import('../src/engine/SceneManager.ts')
  const { useStudioStore: store } = await import('../src/store/useStudioStore.ts')
  const previous = store.getState()
  const slot = { ...previous.slots[0], actor: 'Fuuka', motion: 'Aru', clip: 'Exs_Cutin', exCamera: '10000' }
  store.setState({ slots: [slot], activeId: slot.id })
  t.after(() => store.setState(previous, true))
  const scene = Object.create(SceneManager.prototype)
  const sampled = { clip: { name: slot.clip, duration: 95 / 30 }, time: 1 }
  const visibility = []
  Object.assign(scene, {
    capturing: true,
    slots: new Map([[slot.id, { group: new Group(), engine: { sampled } }]]),
    cutin: { sample: () => ({}) },
    studioFloor: new Group(),
    renderer: { render: () => visibility.push(scene.studioFloor.visible) },
  })
  scene.renderStage()
  sampled.clip.name = 'Aru_Original_Exs'
  scene.renderStage()
  assert.deepEqual(visibility, [false, true])
})

jpAssetTest('JP EX camera files match the indexed duration, lens and quaternion layout', async () => {
  for (const clips of Object.values(manifest)) {
    for (const shot of Object.values(clips)) {
      const bytes = await pack(shot.id)
      assert.equal(bytes.length, 32 * (Math.round(shot.duration * shot.fps) + 1), shot.id)
      for (let i = 0; i < bytes.length; i += 32) {
        const q = Array.from({ length: 8 }, (_, k) => bytes.readFloatLE(i + 4 * k))
        assert.ok(q.every(Number.isFinite))
        assert.ok(Math.abs(Math.hypot(...q.slice(3, 7)) - 1) < 1e-5)
        assert.ok(q[7] > 0 && q[7] < 180)
      }
    }
  }
})

jpAssetTest('Aru uses the same framed camera on recast, seeking and capture with a shifted crop', async (t) => {
  const driver = { actor: 'Aru', motion: 'Aru', clip: 'Exs_Cutin', externalClips: [] }
  const shot = exShot(driver, 95 / 30)
  assert.ok(shot)
  assert.equal(exShot({ ...driver, actor: 'Fuuka' }, 95 / 30), shot)
  assert.equal(exShot({ ...driver, externalClips: [{ name: driver.clip }] }, 95 / 30), undefined)
  assert.equal(exShot(driver, 4), undefined)
  const bytes = await pack(shot.id)
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(bytes))
  await Promise.all([loadExShot(shot), loadExShot(shot)])
  assert.equal(fetch.mock.callCount(), 1)
  const rig = new ExCamera(),
    origin = new Group()
  const crop = { x: 230, y: 90, width: 640, height: 360 }
  const sample = (time) => rig.sample(shot, time, origin, crop, 1024, 600)
  const camera = sample(0)
  assert.ok(camera.position.distanceTo(new Vector3(-1.567, 0.38, -1.487)) < 0.002)
  assert.ok(Math.abs(camera.fov - 10) < 0.001)
  // The lens is centered in the output crop even when the inspector encroaches on the viewport.
  camera.updateMatrixWorld()
  const axis = new Vector3(0, 0, -1).applyMatrix4(camera.matrixWorld).project(camera)
  assert.ok(Math.abs((1 + axis.x) * 512 - (crop.x + 320)) < 1e-5)
  assert.ok(Math.abs((1 - axis.y) * 300 - (crop.y + 180)) < 1e-5)
  const rotation = sample(34 / 30).quaternion.clone()
  const position = camera.position.clone()
  sample(3)
  origin.position.set(1, 2, 3)
  sample(34 / 30)
  assert.ok(camera.position.distanceTo(position.add(origin.position)) < 1e-6)
  assert.ok(camera.quaternion.angleTo(rotation) < 1e-3)
})

jpAssetTest('JP camera hard cuts keep the authored side between samples when seeking or recasting', async (t) => {
  const catalog = (await import('../src/data/jpEx.json', { with: { type: 'json' } })).default
  const shots = catalog.flatMap((actor) => actor.cutins.map((c) => c.shot).filter(Boolean))
  t.mock.method(globalThis, 'fetch', async (url) => new Response(await pack(String(url).split('/').pop().slice(0, -4))))
  const rig = new ExCamera(), group = new Group()
  group.position.set(2, 1, -3)
  group.rotation.y = 0.8
  const crop = { x: 0, y: 0, width: 640, height: 360 }
  const snapshot = (shot, frame) => {
    const camera = rig.sample(shot, frame / shot.fps, group, crop, 640, 360)
    return { position: camera.position.clone(), rotation: camera.quaternion.clone().normalize(), fov: camera.fov }
  }
  const eri = shots.find(s => s.id === 'jp-10125-0')
  await loadExShot(eri)
  const before = snapshot(eri, 415), after = snapshot(eri, 416)
  assert.ok(before.rotation.angleTo(after.rotation) > 3)
  for (const frame of [415.875, 415.25, 415.999]) {
    const v = snapshot(eri, frame)
    assert.ok(v.rotation.angleTo(before.rotation) < 1e-6)
    assert.ok(v.position.distanceTo(before.position) < 1e-6)
    assert.equal(v.fov, before.fov)
  }
  // (988 / 120) * 120 lands just below 988 in double precision.
  const rounded = shots.find(s => s.id === 'jp-10120-0')
  await loadExShot(rounded)
  const roundedBytes = await pack(rounded.id)
  const offset = 4 * ((rounded.stride ?? 8) * 988 + 3)
  const expected = before.rotation.clone().fromArray([0, 1, 2, 3].map(i => roundedBytes.readFloatLE(offset + i * 4)))
  expected.premultiply(group.quaternion).normalize()
  assert.ok(snapshot(rounded, 988).rotation.angleTo(expected) < 1e-6)
  const rightCut = shots.find(s => s.id === 'jp-10082-0')
  await loadExShot(rightCut)
  const left = snapshot(rightCut, 520), right = snapshot(rightCut, 521)
  assert.ok(left.position.distanceTo(right.position) > 9)
  const inside = snapshot(rightCut, 520.125)
  assert.ok(inside.position.distanceTo(right.position) < 1e-6)
  assert.equal(inside.fov, right.fov)
  // At this other cut the departing camera keeps rotating before the jump.
  const moving = shots.find(s => s.id === '10035')
  await loadExShot(moving)
  const start = snapshot(moving, 199), nearEnd = snapshot(moving, 199.875), end = snapshot(moving, 200)
  const distance = nearEnd.rotation.angleTo(start.rotation) * 180 / Math.PI
  assert.ok(distance > 1.6 && distance < 2.1)
  assert.ok(nearEnd.rotation.angleTo(end.rotation) > 1)
})

jpAssetTest('Aru effect layers follow the source timeline when seeking, changing cameras and exporting', async (t) => {
  const { loadExLayers, ExEffects, prepareExEffectFrame } = await import('../src/engine/ExEffects.ts')
  const { TextureLoader, Texture, PerspectiveCamera, Group } = await import('three')
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = String(url).split('ex-camera/').pop()
    return new Response(await readJpFixture('ex-camera/' + path))
  })
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  await loadExLayers('10000')
  const effects = new ExEffects()
  const camera = new PerspectiveCamera(13, 16 / 9, 0.01, 1000)
  const donor = new Group()
  await prepareExEffectFrame('10000', 2)
  effects.update('10000', 2, camera, donor)
  const trail = effects.group.children.find(m => m.name.includes('Bullet_Out') && m.name.endsWith(' / trail') && m.visible)
  assert.ok(trail && trail.geometry.drawRange.count > 0)
  const vertices = () => [...trail.geometry.getAttribute('position').array]
  const atTwoSeconds = vertices()
  await prepareExEffectFrame('10000', 2.1)
  effects.update('10000', 2.1, camera, donor)
  assert.notDeepEqual(vertices(), atTwoSeconds)
  await prepareExEffectFrame('10000', 2)
  effects.update('10000', 2, camera, donor)
  const count = Math.max(...trail.geometry.index.array.slice(0, trail.geometry.drawRange.count)) + 1
  assert.deepEqual(vertices().slice(0, count * 3), atTwoSeconds.slice(0, count * 3))
  effects.update(undefined, 2, camera, donor)
  assert.equal(effects.group.visible, false)
  effects.dispose()
  assert.equal(effects.group.children.length, 0)
})

test('equal UV and color bytes in older geometry packs keep their per-draw widths', async () => {
  const { NativeExGeometry } = await import('../src/engine/NativeExGeometry.ts')
  const { BufferGeometry } = await import('three')
  const index = new Uint32Array([0, 1, 2])
  const position = new Float32Array(9)
  const colors = new Float32Array(12).fill(1)
  const table = JSON.stringify({
    views: [[0, 12, 1], [12, 36, 3], [48, 48, 2]],
    frames: [[[0, 0, 0, 1, 3, 2]]],
  })
  const length = Math.ceil(table.length / 4) * 4
  const blob = Buffer.alloc(4 + length + 96)
  blob.writeUInt32LE(length)
  blob.write(table.padEnd(length), 4)
  for (const [at, array] of [[0, index], [12, position], [48, colors]])
    blob.set(new Uint8Array(array.buffer), 4 + length + at)
  const geometry = new BufferGeometry()
  const packet = NativeExGeometry.decode(blob)
  const track = {vertices: 3, indices: 3}
  packet.apply(0, [geometry], [track])
  assert.deepEqual([...geometry.index.array], [0, 1, 2])
  const sceneGeometry = new BufferGeometry()
  sceneGeometry.userData.unityClockwise = true
  packet.apply(0, [sceneGeometry], [track])
  assert.deepEqual([...sceneGeometry.index.array], [0, 2, 1])
  packet.apply(0, [geometry], [track])
  assert.deepEqual([...geometry.index.array], [0, 1, 2])
  assert.equal(geometry.getAttribute('in_COLOR0').itemSize, 4)
  assert.deepEqual([...geometry.getAttribute('in_COLOR0').array], [...colors])
})

test('missing Unity UV streams follow the last authored channel across seeks', async () => {
  const { NativeExGeometry } = await import('../src/engine/NativeExGeometry.ts')
  const { BufferGeometry } = await import('three')
  const meta = JSON.stringify({
    views: [[0,12,1], [12,36,3], [48,24,2], [72,24,2]],
    frames: [[[0,0,0,1,4,2]], [[0,0,0,1,4,2,5,3]], [[0,0,0,1]]],
  })
  const length = Math.ceil(meta.length / 4) * 4
  const data = Buffer.alloc(4 + length + 96)
  data.writeUInt32LE(length)
  data.write(meta.padEnd(length), 4)
  const geometry = new BufferGeometry(), packet = NativeExGeometry.decode(data)
  const render = frame => packet.apply(frame, [geometry], [{ vertices: 3, indices: 3 }])
  const uv = channel => geometry.getAttribute('in_TEXCOORD' + channel)
  render(0)
  assert.equal(uv(2), uv(0))
  render(1)
  assert.notEqual(uv(1), uv(0))
  assert.equal(uv(2), uv(1))
  render(2)
  assert.equal(uv(2), undefined)
  assert.equal(geometry.getAttribute('uv'), undefined)
  render(0)
  assert.equal(uv(1), uv(0))
})

test('EX cut-in joins a native battle clip on its exact video frame, independently of formation chaining', async () => {
  const { exPairOptions, linkedExBattle } = await import('../src/engine/ExSequence.ts')
  const { clipSequence, sampleSequence } = await import('../src/engine/AnimationUtils.ts')
  const { useStudioStore } = await import('../src/store/useStudioStore.ts')
  const state = useStudioStore.getState()
  const slot = { ...state.slots[0], actor: 'Fuuka', motion: 'Aru', clip: 'Exs_Cutin' }
  const clips = [
    { name: 'Exs_Cutin', duration: Math.fround(95 / 30), chain: null, category: 'exs' },
    { name: 'Exs', duration: Math.fround(130 / 30), chain: null, category: 'exs' },
  ]
  assert.equal(exPairOptions({ ...slot, clip: 'Exs' }, clips).cutin.name, 'Exs_Cutin')
  assert.equal(exPairOptions(slot, clips.slice(0, 1)), undefined)
  assert.equal(exPairOptions({ ...slot, endClip: 'Formation_Idle' }, clips), undefined)
  assert.equal(
    linkedExBattle({ ...slot, exBattle: 'Exs', externalClips: [{ name: 'Exs' }] }, clips),
    undefined,
  )
  assert.equal(
    linkedExBattle({ ...slot, exBattle: 'Exs', externalClips: [{ name: 'Exs_Cutin' }] }, clips),
    undefined,
  )
  const numbered = [clips[0], { ...clips[1], name: 'Exs01' }, { ...clips[1], name: 'Exs03' }]
  assert.equal(linkedExBattle({ ...slot, exBattle: 'skill' }, numbered).name, 'Exs01')
  assert.equal(linkedExBattle({ ...slot, exBattle: 'Exs03' }, numbered).name, 'Exs03')
  const saved = useStudioStore.getState()
  try {
    state.updateSlot(slot.id, slot)
    state.updateRuntime(slot.id, { status: 'ready', clips })
    state.updateSlot(slot.id, { exBattle: 'Exs' })
    let current = useStudioStore.getState()
    assert.equal(current.timeline.chainStartEnd, false)
    assert.ok(Math.abs(current.timeline.duration - 7.5) < 1e-6)
    const battle = linkedExBattle(current.slots[0], clips)
    const seq = clipSequence(clips, slot.clip, true, battle.name)
    assert.equal(sampleSequence(seq, 94 / 30).clip.name, 'Exs_Cutin')
    assert.deepEqual(sampleSequence(seq, 95 / 30), { clip: clips[1], time: 0 })
    state.castActor(slot.id, 'Saori')
    assert.equal(useStudioStore.getState().slots[0].exBattle, 'Exs')
    state.updateSlot(slot.id, { exBattle: undefined })
    current = useStudioStore.getState()
    assert.equal(current.timeline.duration, clips[0].duration)
  } finally {
    useStudioStore.setState(saved, true)
  }
})

jpAssetTest('studio framing covers the linked battle without including the distant native cut-in pose', async (t) => {
  const { SceneManager } = await import('../src/engine/SceneManager.ts')
  const { useStudioStore: store } = await import('../src/store/useStudioStore.ts')
  const { jpStudent } = await import('../src/engine/jpRoster.ts')
  const { PerspectiveCamera } = await import('three')
  const previous = store.getState()
  t.after(() => store.setState(previous, true))
  const student = jpStudent('10082')
  const cut = student.cutins[0], battle = student.battles[0]
  const slot = { ...previous.slots[0], jpEx: student.id, clip: cut.name, exBattle: battle.name, exCamera: cut.shot.id }
  store.setState({
    slots: [slot], activeId: slot.id,
    timeline: { ...previous.timeline, time: 0, trimStart: 0, trimEnd: 1, duration: cut.duration + battle.duration },
  })
  const bytes = await pack(cut.shot.id)
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes))
  await loadExShot(cut.shot)
  const engine = { animations: [cut, battle], sampled: { clip: cut, time: 0 } }
  const scene = Object.create(SceneManager.prototype)
  const measured = []
  Object.assign(scene, {
    slots: new Map([[slot.id, { engine }]]),
    controls: { resetPitch() {}, target: new Vector3(), update() {}, minDistance: 0.1 },
    camera: new PerspectiveCamera(),
    samplePose(time) {
      engine.sampled = time < cut.duration ? { clip: cut, time } : { clip: battle, time: time - cut.duration }
    },
    checkpointPose() {
      const pose = engine.sampled
      return () => { engine.sampled = pose }
    },
    expandPoseBounds(box) {
      measured.push(engine.sampled.clip.name)
      box.expandByPoint(new Vector3(engine.sampled.clip === cut ? 22 : 0, 0, 0))
      box.expandByPoint(new Vector3(0, 1, 0))
    },
  })
  scene.frameCamera('front')
  assert.ok(measured.length > 0)
  assert.ok(measured.every((name) => name === battle.name))
  assert.equal(scene.controls.target.x, 0)
  assert.equal(engine.sampled.clip, cut)
  store.setState({ slots: [{ ...slot, exCamera: undefined }] })
  measured.length = 0
  scene.frameCamera('front')
  assert.ok(measured.includes(cut.name))
  assert.equal(scene.controls.target.x, 11)
})

jpAssetTest('performer halo particles use the skill camera mask again after an auxiliary view or a cast change', async (t) => {
  const { loadExLayers, ExEffects, prepareExEffectFrame } = await import('../src/engine/ExEffects.ts')
  const { TextureLoader, Texture, PerspectiveCamera } = await import('three')
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = String(url).split('ex-camera/').pop()
    return new Response(await readJpFixture('ex-camera/' + path))
  })
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  const effects = new ExEffects(), camera = new PerspectiveCamera(), anchor = new Group()
  const sample = async (id, mask) => {
    await loadExLayers(id)
    await prepareExEffectFrame(id, 0.4)
    effects.update(id, 0.4, camera, anchor, mask)
    return effects.group.children.filter(mesh => mesh.visible).map(mesh => mesh.name).sort()
  }
  try {
    const own = 'halo-10122-jp-10122-0'
    const trails = ['FX_CH0069_Halo/trail1', 'FX_CH0069_Halo/trail2']
    assert.deepEqual(await sample(own), trails)
    const stars = await sample(own, 1)
    assert.ok(stars.includes('FX_CH0069_Halo/cross_star'))
    assert.ok(stars.every(name => !trails.includes(name)))
    assert.deepEqual(await sample(own), trails)
    assert.deepEqual(await sample('halo-10013-10000'), [])
    assert.deepEqual(await sample('halo-10013-jp-10130-0'), ['FX_blood'])
  } finally {
    effects.dispose()
  }
})

jpAssetTest('both swimsuit Mika cut-ins switch only the original head halo when the selected halo changes', async (t) => {
  const { loadExLayers, ExEffects, prepareExEffectFrame } = await import('../src/engine/ExEffects.ts')
  const { TextureLoader, Texture, PerspectiveCamera } = await import('three')
  t.mock.method(globalThis, 'fetch', async url => new Response(await readJpFixture(String(url))))
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  const effects = new ExEffects(), camera = new PerspectiveCamera(), anchor = new Group()
  t.after(() => effects.dispose())
  for (const [shot, time] of [['jp-10122-0', 8.21], ['jp-10122-1', 4]]) {
    await loadExLayers(shot)
    await prepareExEffectFrame(shot, time)
    const visible = originalHalo => {
      effects.showOriginalHalo = originalHalo
      effects.update(shot, time, camera, anchor)
      return effects.group.children.filter(mesh => mesh.visible).map(mesh => mesh.name).sort()
    }
    const native = visible(true)
    const head = native.filter(name => name.startsWith('/HaloRoot['))
    assert.equal(head.length, 7)
    assert.ok(native.some(name => name.includes('/Halo_01[')), 'background light must remain')
    assert.deepEqual(visible(false), native.filter(name => !head.includes(name)))
    assert.deepEqual(visible(true), native)
  }
})

jpAssetTest('Shimiko retains her baked eye glow, and recasts suppress only that layer', async (t) => {
  const { loadExLayers, ExEffects, prepareExEffectFrame } = await import('../src/engine/ExEffects.ts')
  const { ImageLoader, TextureLoader, Texture, PerspectiveCamera } = await import('three')
  t.mock.method(globalThis, 'fetch', async (url) => new Response(await readJpFixture(String(url))))
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  t.mock.method(ImageLoader.prototype, 'loadAsync', async () => ({ width: 1, height: 1 }))
  const effects = new ExEffects(), camera = new PerspectiveCamera(), anchor = new Group()
  t.after(() => effects.dispose())
  const shot = 'jp-10155-0', time = 3.5667
  await loadExLayers(shot)
  await prepareExEffectFrame(shot, time)
  const visible = (original) => {
    effects.showOriginalActor = original
    effects.update(shot, time, camera, anchor)
    return effects.group.children.filter(mesh => mesh.visible).map(mesh => mesh.name)
  }
  const authored = visible(true)
  const glow = authored.filter(name => name.includes('/eye_glow_always['))
  assert.equal(glow.length, 2)
  assert.ok(authored.some(name => name.includes('/glass_base[')))
  assert.ok(authored.some(name => name.includes('/eye[0]')))
  assert.deepEqual(visible(false), authored.filter(name => !glow.includes(name)))
  assert.deepEqual(visible(true), authored)
})
