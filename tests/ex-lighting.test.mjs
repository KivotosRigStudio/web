import test from 'node:test'
import assert from 'node:assert/strict'
import { jpAssetTest, readJpFixture } from './jp-asset-fixtures.mjs'
import { Group, Vector3, Vector4 } from 'three'
import {
  ambientUniforms,
  sampleActorMaterials,
  characterLights,
  curveValue,
  exAdditionalLightColors,
  ExLighting,
  loadExLighting,
  sampleLight,
  samplePost,
  selectExRendererLights,
  setCharacterLightTones,
} from '../src/engine/ExLighting.ts'
import { jpStudents } from '../src/engine/jpRoster.ts'
import available from '../src/data/jpExNative.json' with { type: 'json' }
import lighting from '../src/data/jpExLighting.json' with { type: 'json' }
import { useStudioStore } from '../src/store/useStudioStore.ts'

jpAssetTest('Each selectable cut-in owns one native camera, geometry pack, and lighting timeline', async () => {
  const shots = jpStudents.flatMap((s) => s.cutins.filter((c) => c.shot).map((c) => c.shot))
  assert.deepEqual(new Set(available), new Set(shots.map((s) => s.id)))
  assert.deepEqual(new Set(lighting), new Set(available))
  for (const shot of shots) {
    const pack = JSON.parse(
      await readJpFixture('ex-camera/' + shot.id + '-lighting.json'),
    )
    assert.ok(
      pack.lights.some((l) => l.main),
      shot.id,
    )
    for (const light of pack.lights) {
      assert.ok(
        light.keys.length && light.keys.every((k) => k.length === 15 && k.every(Number.isFinite)),
        shot.id,
      )
      assert.equal(light.keys[0][0], 0)
      for (let i = 1; i < light.keys.length; i++)
        assert.ok(light.keys[i][0] > light.keys[i - 1][0], shot.id)
    }
    for (const c of pack.post) assert.ok(c.duration > 0 && Number.isFinite(c.start), shot.id)
  }
})

test('Light sampler preserves held intervals and Unity step and Hermite keys when seeking', () => {
  const values = []
  sampleLight(
    [
      [0, 1],
      [12, 1],
      [24, 3],
    ],
    18,
    values,
  )
  assert.deepEqual(values, [2])
  const p = {
    v: 0,
    keys: [
      [0, 0, 0, 0, 0, 1 / 3, 1 / 3],
      [1, 1, 0, 0, 0, 1 / 3, 1 / 3],
    ],
  }
  assert.equal(curveValue(p, 0.25), 0.15625)
  p.keys[0][3] = null
  assert.equal(curveValue(p, 0.999), 0)
  assert.equal(curveValue(p, 1), 1)
  const c = {
    kind: 'bloom',
    start: 1,
    duration: 2,
    in: 0,
    rate: 1,
    weight: 0.5,
    params: { intensity: { v: 2, keys: [] } },
  }
  assert.deepEqual(samplePost([c], 1), { bloom: { intensity: 1 } })
  assert.deepEqual(samplePost([c], 3), {})
})

test('JP volume mixing samples threshold ranges, vignette gradients and clip fades separately', () => {
  const base = { start: 0, duration: 2, in: 0, rate: 1 }
  const range = {
    ...base, kind: 'mxThreshold', params: {
      blend: { v: { x: 0, y: 1 }, keys: [], channels: {
        x: { keys: [[0, 0, 1, 1, 0, 0, 0], [1, 1, 1, 1, 0, 0, 0]] },
      } },
    },
  }
  const vignette = {
    ...base, kind: 'mxVignette', fadeIn: { duration: 2, keys: [] }, params: {
      color: { v: { r: 0, a: 1 }, keys: [], channels: {
        r: { points: [[0, 0], [1, 1]] }, a: { points: [[0, 1], [0.25, 0]], fixed: true },
      } },
    },
  }
  const frame = samplePost([range, vignette], 1)
  assert.deepEqual(frame.mxThreshold.blend, { x: 0.5, y: 1 })
  assert.deepEqual(frame.mxVignette.color, { r: 0.25, a: 0.5 })
  assert.deepEqual(samplePost([range, vignette], 2), {})
})

test('Selecting a separate JP EX body clip preserves transparent preview and export', () => {
  const prev = useStudioStore.getState(),
    s = jpStudents[0],
    b = s.battles[0]
  try {
    prev.updateSlot(prev.activeId, {
      jpEx: s.id,
      clip: s.cutins[0].name,
      externalClips: [{ name: b.name }],
    })
    prev.setExport({ background: 'stage' })
    prev.setClip(b.name)
    assert.equal(useStudioStore.getState().exportSettings.background, 'transparent')
    assert.equal(useStudioStore.getState().stage.background, 'transparent')
    assert.equal(useStudioStore.getState().slots[0].exBattle, undefined)
    for (const name of ['Exs02_RootMotion', '02_Exs', 'Exs_Prop_End', 'Exs_01']) {
      prev.setStage({ background: 'studio' })
      prev.setExport({ background: 'stage' })
      prev.setClip(name)
      assert.equal(useStudioStore.getState().exportSettings.background, 'transparent', name)
      assert.equal(useStudioStore.getState().stage.background, 'transparent', name)
    }
    prev.setStage({ background: 'studio' })
    prev.setClip('Exs_01_CutIn')
    assert.equal(useStudioStore.getState().stage.background, 'studio')
  } finally {
    useStudioStore.setState(prev, true)
  }
})

jpAssetTest('In-scene displays reference a live auxiliary camera with its original layers and projection', async () => {
  for (const studentId of ['10028', '20023', '20053', '10149']) {
    const shot = jpStudents.find((s) => s.id === studentId).cutins.find((c) => c.shot).shot.id
    const asset = (type) =>
      readJpFixture('ex-camera/' + shot + '-' + type + '.json').then(
        JSON.parse,
      )
    const [pack, light] = await Promise.all([asset('native'), asset('lighting')])
    const { mainMask, views } = pack.offscreen
    assert.equal(mainMask, light.cullingMask, shot)
    const targets = new Set(views.map((v) => v.texture))
    const materials = Object.values(pack.materials).flatMap((m) => Object.values(m.renderTargets ?? {}))
    assert.ok(materials.length > 0 && materials.every((target) => targets.has(target)), shot)
    assert.ok(
      views.every((v) => v.near > 0 && v.far > v.near && v.fov > 0 && v.fov < 180 && v.frame >= 0),
      shot,
    )
    for (const { mask } of views)
      assert.ok(
        pack.tracks.some((t) => t.layer !== undefined && mask & (1 << t.layer)),
        shot,
      )
  }
})

test('JP ForwardLights derives distinct lit and shadow tones from linear visible-light RGB', () => {
  const rgb = new Vector3()
  const near = (actual, expected) =>
    actual.forEach((x, i) => assert.ok(Math.abs(x - expected[i]) < 1e-6))
  setCharacterLightTones(rgb.set(1, 1, 1), 1)
  near(characterLights._MxCharLightData.value.toArray(), [1, 1, 0, 0])
  setCharacterLightTones(rgb.set(1, 0.25, 0), 2)
  near(characterLights._MxCharLightTone.value.toArray(), [1, 0.4375, 0.25])
  near(characterLights._MxCharShadowTone.value.toArray(), [0.56, 0.23, 0.12])
  near(characterLights._MxCharLightData.value.toArray(), [1.85, 1, 0, 0])
  setCharacterLightTones(rgb.set(0, 0, 0), 1)
  near(characterLights._MxCharLightData.value.toArray(), [0.15, 0, 0, 0])
  near(characterLights._MxCharShadowTone.value.toArray(), [1, 1, 1])
  setCharacterLightTones(rgb.set(1, 1, 1), 1)
})

jpAssetTest('A culled zero-intensity sun yields to the nested directional light on every seek', async (t) => {
  const shot = 'jp-20035-0'
  const pack = JSON.parse(await readJpFixture('ex-camera/' + shot + '-lighting.json'))
  t.mock.method(globalThis, 'fetch', async () => Response.json(pack))
  await loadExLighting(shot)
  const stage = new ExLighting(), actor = new Group()
  try {
    for (const time of [2.1833, 6, 0.5]) {
      stage.update(shot, time, actor)
      assert.deepEqual(characterLights._MainLightColor.value.toArray(), [1, 1, 1, 1])
      assert.equal(characterLights._AdditionalLightsCount.value.x, 0)
      assert.equal(stage.group.children.find(l => l.name === 'Directional Light').castShadow, false)
      assert.equal(stage.group.children.find(l => l.name.includes('sb_CH0255_bg')).castShadow, true)
    }
  } finally {
    stage.dispose()
  }
})

test('ambient lighting preserves the Unity probe and a black probe adds no red to a face', () => {
  const dark = ambientUniforms(Array(27).fill(0))
  for (const channel of ['unity_SHAr', 'unity_SHAg', 'unity_SHAb'])
    assert.equal(dark[channel].value.w, 0)
  // Unity's running main-street scene rebuilds its Trilight probe when activated.
  const expected = [[0, .069133446, 0, .665390551], [0, .129296437, 0, .708622158],
    [0, .253123164, 0, .797901154], [0, 0, .135652393, 0], [0, 0, .11812605, 0],
    [0, 0, .081931874, 0], [.135652453, .118126117, .08193194, 1]]
  for (const [i, channel] of ['unity_SHAr', 'unity_SHAg', 'unity_SHAb', 'unity_SHBr',
    'unity_SHBg', 'unity_SHBb', 'unity_SHC'].entries())
    characterLights[channel].value.toArray().forEach((v, j) => assert.ok(Math.abs(v - expected[i][j]) < 1e-6))
})

jpAssetTest('New Year Mutsuki’s scene volume weights the Gaussian focus planes on a reverse seek', async () => {
  const pack = JSON.parse(await readJpFixture('ex-camera/10032-lighting.json'))
  const profile = pack.post.filter(c => c.profile === 'PPP_Mutsuki_Newyear_EX1_CutIn')
  for (const [time, start, end, radius] of [[3.6, 2, 5, 1.5], [1, 8, 23.75, 1.125], [0, 9.2, 27.5, 1.05]]) {
    const dof = samplePost(profile, time).dof
    assert.equal(dof.mode, 1)
    assert.ok(Math.abs(dof.gaussianStart - start) < 1e-5)
    assert.ok(Math.abs(dof.gaussianEnd - end) < 1e-5)
    assert.ok(Math.abs(dof.gaussianMaxRadius - radius) < 1e-5)
  }
})

jpAssetTest('Multi-cut prefab bindings light Shiroko Terror from the active Timeline outputs', async () => {
  for (const shot of ['jp-10100-0', 'jp-10100-1']) {
    const pack = JSON.parse(await readJpFixture('ex-camera/' + shot + '-lighting.json'))
    const sample = []
    sampleLight(pack.lights.find(l => l.main).keys, 225, sample)
    for (const [offset, native] of [0.4198113, 0.6673585, 1].entries())
      assert.ok(Math.abs(sample[6 + offset] - native) < 1e-5)
    for (const lamp of pack.lights.filter(l => l.type === 2)) {
      sampleLight(lamp.keys, 225, sample)
      assert.equal(sample[9], 0)
    }
  }
})

jpAssetTest('Mika’s eye tint follows the source clip through a reverse seek and the end of the cut', async () => {
  const pack = JSON.parse(await readJpFixture('ex-camera/jp-10122-0-lighting.json'))
  const at = frame => sampleActorMaterials(pack.actorMaterials, frame).find(r => r.property === '_EyeTint')?.value[0]
  assert.equal(at(0), 1.515717)
  assert.equal(at(350), 1)
  assert.ok(Math.abs(at(298.5) - 1.386788) < .000002)
  assert.equal(at(661), undefined)
})

jpAssetTest('Kirara’s indexed group tracks switch the phone lights and the corrected post profiles on their native frames', async () => {
  const pack = JSON.parse(await readJpFixture('ex-camera/10093-lighting.json'))
  const light = pack.lights.find(l => l.name === 'Point Light')
  const sample = []
  sampleLight(light.keys, 337, sample)
  assert.equal(sample[9], 0)
  sampleLight(light.keys, 338, sample)
  assert.ok(Math.abs(sample[9] - 2.12) < 1e-6)
  const sun = pack.lights.find(l => l.main)
  sampleLight(sun.keys, 0, sample)
  assert.ok(sample[9] > 1)
  sampleLight(sun.keys, 370, sample)
  assert.ok(sample[9] > 0.45 && sample[9] < 0.49)
  // Unity Timeline readback at 5.85 s, with Unity X mirrored into studio space.
  const phone = pack.lights.find(l => l.name === 'Point Light_2')
  sampleLight(phone.keys, 351, sample)
  assert.deepEqual(sample.slice(0, 3), [0.115718, 0.682151, -0.290567])
  sampleLight(sun.keys, 351, sample)
  assert.deepEqual(sample.slice(3, 6), [0.052732, -0.992134, -0.113533])
  const faceTint = frame => sampleActorMaterials(pack.actorMaterials, frame)
    .filter(row => row.target === 'kirara_original_face' && row.property === '_Tint')
    .sort((a, b) => a.channel - b.channel).map(row => row.value[0])
  assert.deepEqual(faceTint(351), [0.725426, 0.725426, 0.725426, 1])
  assert.deepEqual(faceTint(300), [1, 1, 1, 1])
  assert.deepEqual(faceTint(351), faceTint(381))
  assert.equal(samplePost(pack.post, 0.5).dof.focalLength, 56)
  assert.equal(samplePost(pack.post, 6).ranges, undefined)
  assert.ok(samplePost(pack.post, 7.5).ranges.shadows.w < -0.32)
})

jpAssetTest('OnPlayed enables the TimelineEnvironment sun even when its serialized Light begins disabled', async () => {
  for (const [id, frames] of [['jp-10089-0', [0, 205, 539]], ['jp-13011-0', [0, 90, 249]]]) {
    const pack = JSON.parse(await readJpFixture('ex-camera/' + id + '-lighting.json'))
    const sun = pack.lights.find(track => track.main)
    for (const frame of frames) {
      const sample = []
      sampleLight(sun.keys, frame, sample)
      assert.equal(sample[9], 1)
    }
  }
})

jpAssetTest('Per-renderer light selection keeps the in-range front light when five Cut-2 point lights are active', async t => {
  t.mock.method(globalThis, 'fetch', async url => new Response(await readJpFixture(url)))
  await loadExLighting('jp-10155-0')
  const stage = new ExLighting()
  t.after(() => stage.dispose())
  const anchor = new Group()
  stage.update('jp-10155-0', 3.55, anchor)
  const data = new Vector4()
  const indices = new Float32Array(8)
  // Both Shimiko and a swapped actor at pelvis (0.01, 0.55, 0.04) receive slot 4 (light_4) instead of ceiling slot 0.
  for (const rig of ['CH0327', 'CH0334']) {
    selectExRendererLights(rig, 'Mesh', data, indices, 0.01, 0.55, 0.04)
    assert.equal(data.y, 4)
    assert.deepEqual([...indices.slice(0, 4)], [1, 2, 3, 4])
  }
  // A renderer near the upper bookshelf (y=1.7) keeps the ceiling light (slot 0).
  selectExRendererLights('CH0327', 'Bookshelf', data, indices, -0.2, 1.7, 0.1)
  assert.equal(data.y, 4)
  assert.ok([...indices.slice(0, 4)].includes(0))

  const original = exAdditionalLightColors()
  const recast = exAdditionalLightColors('jp-10155-0')
  assert.equal(exAdditionalLightColors('jp-10154-0'), original)
  assert.deepEqual([...recast].flatMap((component, i) => component === original[i] ? [] : [i]), [12, 13, 14])
  assert.ok(recast[12] > 0 && recast[12] < original[12] * 0.1)
  stage.update('jp-10155-0', 1.5, anchor)
  assert.equal(exAdditionalLightColors('jp-10155-0'), original)
})
