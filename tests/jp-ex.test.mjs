import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { jpAssetTest, readJpFixture } from './jp-asset-fixtures.mjs'
import { ImageLoader, TextureLoader, Texture } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import rendererRoots from '../src/data/jpExSkinRoots.json' with { type: 'json' }
import { jpStudents, jpStudent, jpLabel, jpMotionStudent } from '../src/engine/jpRoster.ts'
import { exMouthTile } from '../src/engine/ExMouth.ts'
import { exShot, linkedExBattle } from '../src/engine/ExSequence.ts'
import { clipTiming } from '../src/engine/exportSpec.ts'
import { canEncodeMp4, mp4Size } from '../src/engine/mp4.ts'
import { selectJpEx } from '../src/services/jpEx.ts'
import { useStudioStore } from '../src/store/useStudioStore.ts'

const actor = useStudioStore.getInitialState().slots[0]

jpAssetTest('Every JP ID has its own playable skeleton, authored action and synchronized camera. All indexed alternatives decode.', async () => {
  assert.equal(jpStudents.length, 284)
  assert.equal(new Set(jpStudents.map((s) => s.id)).size, 284)
  for (const s of jpStudents) {
    const bytes = await readJpFixture('jp-ex/' + s.file)
    assert.ok(s.file.includes(createHash('sha256').update(bytes).digest('hex').slice(0, 12)))
    const raw = gunzipSync(bytes)
    const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)
    const gltf = await new GLTFLoader().parseAsync(buffer, '')
    const nodes = gltf.parser.json.nodes
    const nativeRoots = rendererRoots[nodes[0].name]
    assert.ok(nativeRoots && Object.keys(nativeRoots).length, s.id)
    for (const [mesh, bone] of Object.entries(nativeRoots)) {
      assert.ok(nodes[Number(mesh)] && nodes[bone], s.id + ' render root')
    }
    if (s.id === '10000' || s.id === '10122') {
      const body = nodes.findIndex(n => n.name.endsWith('_Body'))
      assert.equal(nodes[nativeRoots[body]].name, 'Bip001 Head')
    }
    const actions = gltf.animations
    assert.equal(actions.length, s.cutins.length + s.battles.length, s.id)
    assert.ok(s.cutins[0].shot, s.id)
    assert.ok(gltf.scene.getObjectByName('Bip001'), s.id)
    for (const phase of [...s.cutins, ...s.battles]) {
      const clip = actions.find((c) => c.name === phase.name)
      assert.ok(clip && clip.validate() && Math.abs(clip.duration - phase.duration) < 0.002, phase.name)
      assert.ok(
        clip.tracks.some((t) => /Bip001/.test(t.name) && t.times.length > 2),
        phase.name,
      )
      for (const t of clip.tracks) {
        assert.ok(t.values.every(Number.isFinite), t.name)
        assert.ok(
          t.times.every((v, i) => i === 0 || v > t.times[i - 1]),
          t.name,
        )
      }
      if (!phase.shot) continue
      const shot = exShot({ ...actor, jpEx: s.id, clip: phase.name }, clip.duration)
      assert.equal(shot, phase.shot)
      const camera = await readJpFixture('ex-camera/' + shot.id + '.bin')
      const stride = (shot.stride ?? 8) * 4
      assert.equal(camera.length, (Math.round(shot.fps * shot.duration) + 1) * stride)
      const values = new Float32Array(camera.buffer, camera.byteOffset, camera.length / 4)
      assert.ok(values.every(Number.isFinite))
      for (let i = 0; i < values.length; i += stride / 4) {
        assert.ok(Math.abs(Math.hypot(...values.subarray(i + 3, i + 7)) - 1) < 0.0001)
        assert.ok(values[i + 7] > 0 && values[i + 7] < 180)
        if (stride === 40) assert.ok(values[i + 8] > 0 && values[i + 9] > values[i + 8])
      }
    }
    const first = s.cutins[0]
    for (const next of s.battles) {
      const slot = { ...actor, jpEx: s.id, clip: first.name, exBattle: next.name }
      const battle = linkedExBattle(slot, actions)
      assert.equal(battle.name, next.name)
      assert.equal(linkedExBattle({ ...slot, endClip: 'Formation_Idle' }, actions), undefined)
      const output = clipTiming(
        { trimStart: 0, trimEnd: 1, speed: 1, duration: first.duration + battle.duration },
        60,
      )
      const last = (output.frames - 1) * output.step
      assert.ok(
        last < output.duration && last >= first.duration && output.duration - last <= 1 / 60 + 0.0001,
        s.id,
      )
    }
  }
})

test('JP lookup keeps both Hoshino loadouts and gracefully rejects invalid IDs and foreign clip pairs', () => {
  for (const student of jpStudents) assert.equal(jpMotionStudent(student.studio), student)
  assert.equal(jpMotionStudent('Mika (Cut-in)'), jpStudent('10059'))
  assert.equal(jpMotionStudent('jp:10099'), jpStudent('10099'))
  assert.equal(jpMotionStudent('Material Development Club Member'), undefined)
  assert.equal(jpStudent('toString'), undefined)
  const a = jpStudent('10098'),
    b = jpStudent('10099')
  for (const lang of ['en', 'zh', 'ja', 'ko']) assert.notEqual(jpLabel(a, lang), jpLabel(b, lang))
  const aru = jpStudent('10000'),
    first = aru.cutins[0],
    slot = { ...actor, jpEx: aru.id, clip: first.name, exBattle: 'foreign' }
  assert.equal(exShot(slot, first.duration + 1), undefined)
  assert.equal(linkedExBattle(slot, []), undefined)
  assert.equal(linkedExBattle(slot, [first]), undefined)
  assert.equal(
    linkedExBattle({ ...slot, exBattle: aru.battles[0].name }, [first, { ...aru.battles[0], duration: 0 }]),
    undefined,
  )
  assert.deepEqual(mp4Size(721, 405), { width: 722, height: 406 })
  assert.deepEqual(mp4Size(720, 406), { width: 720, height: 406 })
  assert.equal(exShot({ ...slot, endClip: 'Formation_Idle' }, first.duration), undefined)
})

jpAssetTest('Official on-demand loading handles gzip, replacement actors, HTTP errors, cancellation and stale selections', async (t) => {
  const s = jpStudent('10154'),
    c = s.cutins[0]
  const packed = await readJpFixture('jp-ex/' + s.file),
    camera = await readJpFixture('ex-r98/camera/' + c.shot.id + '.json.gz')
  const state = useStudioStore.getState(),
    initial = state.slots[0],
    abort = new AbortController()
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  t.mock.method(ImageLoader.prototype, 'loadAsync', async () => ({}))
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async (url) => {
      if (String(url).endsWith('/ex-r98/camera/' + c.shot.id + '.json.gz')) return new Response(camera)
      if (String(url).includes('ex-camera/'))
        return new Response(await readJpFixture('ex-camera/' + String(url).split('ex-camera/').pop()))
      return new Response(packed)
    },
  )
  try {
    await selectJpEx(-7, s, c, abort.signal)
    assert.equal(fetch.mock.callCount(), 0)
    await selectJpEx(initial.id, s, c, abort.signal)
    const current = useStudioStore.getState().slots[0]
    assert.equal(current.exBattle, undefined)
    assert.equal(current.jpEx, s.id)
    assert.equal(current.exEffects, c.shot.id)
    assert.equal(current.rig.rootMode, 'prop-locked')
    assert.equal(current.actor, initial.actor)
    assert.ok(current.externalClips.some((a) => a.name === c.name))
    const [battle] = s.battles
    await selectJpEx(initial.id, s, c, abort.signal, battle)
    const linked = useStudioStore.getState().slots[0]
    assert.equal(linkedExBattle(linked, linked.externalClips)?.name, battle.name)
    await assert.rejects(
      selectJpEx(initial.id, s, c, abort.signal, { ...battle, name: 'missing' }),
      /jpExLoadFailed/,
    )
    assert.equal(useStudioStore.getState().slots[0].exBattle, battle.name)
    state.swap()
    assert.equal(useStudioStore.getState().slots[0].actor, initial.actor)
    fetch.mock.mockImplementation(async () => new Response('missing', { status: 404 }))
    await assert.rejects(selectJpEx(initial.id, s, c, abort.signal), /jpExLoadFailed/)
    fetch.mock.mockImplementation(async () => new Response(gunzipSync(packed)))
    await assert.rejects(
      selectJpEx(initial.id, s, { ...c, name: 'missing' }, abort.signal),
      /jpExLoadFailed/,
    )
    fetch.mock.mockImplementation(async () => {
      state.updateSlot(initial.id, { clip: 'user choice' })
      return new Response(packed)
    })
    await selectJpEx(initial.id, s, c, abort.signal)
    assert.equal(useStudioStore.getState().slots[0].clip, 'user choice')
    abort.abort()
    await assert.rejects(selectJpEx(initial.id, s, c, abort.signal), { name: 'AbortError' })
    assert.equal(await canEncodeMp4(720, 405, 60), false)
  } finally {
    useStudioStore.setState(state, true)
  }
})

test('Seeking a cut-in restores its authored mouth tile and preserves flipped atlas events', () => {
  assert.equal(exMouthTile('10000', 1.8), 704)
  assert.equal(exMouthTile('10000', 0.3), 406)
  assert.equal(exMouthTile('10000', 0), 401)
  assert.equal(exMouthTile('10078', 1.4), -102)
  assert.equal(exMouthTile('10078', -1), null)
  assert.equal(exMouthTile('missing', 1), null)
})
