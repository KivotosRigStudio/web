import { nativeFixtureRoot } from './recast-local-fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { Group, Matrix4, Vector3 } from 'three'
import { parseBackground, readBackground } from '../src/services/recastBackground.ts'
import { RecastBackground } from '../src/engine/RecastBackground.ts'
import { storyScale } from '../src/engine/RecastScale.ts'
import { activePart } from '../src/engine/RecastTrack.ts'

const stem = '01/0123456789abcdef01234567'
const scene = { background: stem + '.bg.gz', duration: 1 }
const signal = new AbortController().signal

// Two instances share materials. A rigid piece leaves at the cut and the
// second instance has two independently moving bones in the same world basis.
function pack(change = () => {}) {
  const body = []
  let words = 0
  function array(values, type = Float32Array) {
    body.push(Buffer.from(new type(values).buffer))
    words += values.length
    return [words - values.length, values.length]
  }
  const pose = x => new Matrix4().makeTranslation(x, 1, 2).toArray()
  const tri = { position: array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uv: array([0, 0, 1, 0, 0, 1]),
    index: array([0, 1, 2], Uint32Array), groups: [3] }
  const skin = { ...tri, bones: 2, skinIndex: array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], Uint32Array),
    skinWeight: array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) }
  const data = { version: 1, fps: 2, frames: 3, sky: ['#000001', '#010101', '#ffd887'],
    panorama: stem + '.webp', geometry: [tri, skin],
    materials: [{ color: [1, 1, 1], blend: false, double: false, opacity: 1, alphaTest: 0, map: [stem + '.webp', 1, 1, 0, 0] }],
    items: [{ mesh: 0, materials: [0], active: [[0, 1]], matrices: array(pose(7)) },
      { mesh: 1, materials: [0], active: [[1, 3]], matrices: array([1, 2, 3, 4, 5, 6].flatMap(pose)) }] }
  change(data, array)
  const json = Buffer.from(JSON.stringify(data))
  const padding = Buffer.alloc((4 - json.byteLength % 4) % 4, 32)
  const size = Buffer.alloc(4)
  size.writeUInt32LE(json.byteLength + padding.byteLength)
  return Uint8Array.from(Buffer.concat([size, json, padding, ...body])).buffer
}

test('baked particle atlas follows seeking, including a gap and a full-screen fade', () => {
  const stage = new RecastBackground()
  const source = { ...parseBackground(pack((data, array) => {
    data.sky = null
    delete data.panorama
    data.items = []
    data.particles = [{ mesh: 0, file: stem + '.webp', maskRed: true,
      samples: array([0,0,0,0,1,0,1,1,1,.25, 2,0,0,0,1,0,0,0,0,1]),
      basis: array([1,0,0,0,1,0,0,0,1, 1,0,0,0,1,0,0,0,1]),
      uvFrames: array([.5,1,0,0, .5,1,.5,0]) }]
  }), 1), images: new Map() }
  stage.sync(source, 1, true)
  const layer = stage.group.children[0].children[0]
  const rect = layer.geometry.getAttribute('atlasRect')
  assert.equal(rect.getZ(0), .5)
  assert.equal(layer.geometry.getAttribute('tint').getW(0), 1)
  stage.sync(source, .5, true)
  assert.equal(layer.visible, false)
  stage.sync(source, 0, true)
  assert.equal(rect.getZ(0), 0)
  assert.equal(layer.geometry.getAttribute('tint').getW(0), .25)
  stage.dispose()
})

test('story volumes combine static and animated weights in priority order, including zero on a reverse seek', () => {
  const stage = new RecastBackground()
  const source = { ...parseBackground(pack(data => {
    data.items = []
    data.post = [
      { kind: 'bloom', active: [[0, 3]], weight: .5, params: { intensity: .8 } },
      { kind: 'bloom', active: [[0, 3]], weightKeys: [[0, 0], [2, 1]], params: { intensity: 1 } },
      { kind: 'motion', active: [[0, 3]], weightKeys: [[0, 0], [1, .5]], params: { intensity: .6 } },
    ]
  }), 1), images: new Map() }
  stage.sync(source, 1, true)
  assert.equal(stage.cameraPost(true).bloom.intensity, 1)
  stage.sync(source, .5, true)
  assert.equal(stage.cameraPost(true).bloom.intensity, .7)
  assert.equal(stage.cameraPost(true).motion.intensity, .3)
  stage.sync(source, 0, true)
  assert.deepEqual(stage.cameraPost(true), { bloom: { intensity: .4 } })
  stage.dispose()
})

test('stage seek switches once at a cut, supports reverse, hides and releases shared resources', () => {
  const source = { ...parseBackground(pack(), 1), images: new Map() }
  const stage = new RecastBackground()
  stage.sync(source, 0, true)
  const [sky, rigid, prop] = stage.group.children
  assert.ok(rigid.visible && !prop.visible)
  assert.equal(rigid.matrix.elements[12], 7)
  assert.equal(rigid.material[0], prop.material[0])
  assert.equal(sky.material.uniforms.scenery.value, prop.material[0].map)
  // Uint32 attributes use vertexAttribIPointer; the skinning shader expects a vec4.
  assert.ok(prop.geometry.getAttribute('skinIndex').array instanceof Uint16Array)
  stage.sync(source, .5, true)
  assert.ok(!rigid.visible && prop.visible)
  assert.deepEqual(prop.skeleton.bones.map(b => b.matrixWorld.elements[12]), [3, 4])
  stage.sync(source, 1, false)
  assert.equal(stage.group.visible, false)
  stage.sync(source, 1, true)
  assert.equal(stage.group.children[2], prop)
  assert.deepEqual(prop.skeleton.bones.map(b => b.matrixWorld.elements[12]), [5, 6])
  stage.sync(source, .49, true)
  assert.ok(rigid.visible && !prop.visible)
  const disposed = new Map()
  for (const obj of [sky.geometry, rigid.geometry, prop.geometry, sky.material, rigid.material[0], rigid.material[0].map])
    obj.addEventListener('dispose', () => disposed.set(obj, 1 + (disposed.get(obj) ?? 0)))
  prop.skeleton.computeBoneTexture()
  stage.sync(undefined, 0, true)
  assert.equal(prop.skeleton.boneTexture, null)
  assert.equal(stage.group.children.length, 0)
  assert.equal(stage.group.visible, false)
  stage.dispose()
  assert.equal(disposed.size, 6)
  assert.ok([...disposed.values()].every(v => v === 1))
})

test('a story set is shared by the cast, hidden for focus and chroma capture, and removed on exit', async t => {
  const { SceneManager } = await import('../src/engine/SceneManager.ts')
  const { useStudioStore: store } = await import('../src/store/useStudioStore.ts')
  const saved = store.getState()
  t.after(() => store.setState(saved, true))
  const source = { ...parseBackground(pack(), 1), images: new Map() }
  const solo = { ...saved.slots[0], id: 1, recast: undefined, exCamera: undefined, exEffects: undefined }
  const cast = [1, 2].map(id => ({ ...solo, id, recast: { scene: 'scene/a', role: 'seat' + id, background: source } }))
  const stage = Object.assign(Object.create(SceneManager.prototype), {
    scene: new Group(), studioFloor: new Group(), poseTime: .1, capturing: true,
    slots: new Map(cast.map(slot => [slot.id, { group: new Group() }])),
    props: { donor() {}, handle() {} },
    renderer: { render() {} },
  })
  store.setState({ slots: [solo], activeId: 1, stage: { ...saved.stage, background: 'studio' } })
  stage.renderStage()
  assert.equal(stage.storySet, undefined)
  store.setState({ slots: cast })
  stage.renderStage()
  const backdrop = stage.storySet
  assert.equal(stage.scene.children.length, 1)
  assert.ok(backdrop.group.visible && !stage.studioFloor.visible)
  const shield = new Group(), hidden = new Group(), furniture = new Group(), partner = stage.slots.get(2).group
  hidden.visible = false
  stage.slots.get(1).actor = { propMeshes: [shield, hidden], weaponMeshes: [] }
  stage.props.handle = () => furniture
  store.setState({ camera: { ...saved.camera, recastFocus: { slot: 1, face: true } }, props: [{ id: 'desk' }] })
  stage.renderer.render = () => {
    assert.ok(!shield.visible && !partner.visible && !furniture.visible && !hidden.visible)
  }
  stage.renderStage()
  assert.ok(!backdrop.group.visible && stage.studioFloor.visible)
  assert.ok(shield.visible && partner.visible && furniture.visible && !hidden.visible)
  stage.renderer.render = () => { throw Error('draw interrupted') }
  assert.throws(() => stage.renderStage(), /draw interrupted/)
  assert.ok(shield.visible && partner.visible && furniture.visible && !hidden.visible)
  stage.renderer.render = () => {}
  store.setState({ camera: saved.camera, activeId: 2 })
  for (const b of ['solid', 'transparent', 'chroma', 'studio']) {
    stage.captureBackground = b
    stage.renderStage()
    assert.equal(stage.storySet, backdrop)
    assert.equal(backdrop.group.visible, b === 'studio')
  }
  store.setState({ slots: [solo], activeId: 1 })
  stage.renderStage()
  assert.equal(stage.storySet, undefined)
  assert.equal(stage.scene.children.length, 0)
  assert.ok(stage.studioFloor.visible)
  assert.equal(backdrop.group.children.length, 0)
})

test('stage rejects foreign paths, mismatched lengths, invalid intervals, joints and nonfinite matrices', async () => {
  for (const change of [
    data => { data.haze = 'https://example.org/image.webp' },
    data => { data.materials[0].map[0] = '../x.webp' },
    data => { data.frames = 1 },
    data => { data.items[0].mesh = 7 },
    data => { data.items[0].active = [[0, 2], [1, 3]] },
    data => { data.items[0].active = [[0, 4]] },
    data => { data.geometry[0].groups = [6] },
    data => { data.geometry[0].uv[0] = 99999 },
    data => { data.geometry[1].bones = 1 },
    data => { data.geometry[1].skinIndex = undefined },
    (data, array) => { data.geometry[1].skinWeight = array(Array(12).fill(0)) },
    data => { data.items[1].matrices[1] = 16 },
    (data, array) => { data.items[0].matrices = array(Array(16).fill(NaN)) },
  ]) assert.throws(() => parseBackground(pack(change), 1), /invalid_recast_background/)
  const requests = []
  const read = async path => { requests.push(path); return new Response('') }
  assert.equal(await readBackground({}, signal, read), undefined)
  await assert.rejects(readBackground({ ...scene, background: '../set.bg.gz' }, signal, read), /invalid_recast_background/)
  assert.deepEqual(requests, [])
})

test('background arriving compressed or pre-decoded fetches each referenced texture only once and honors cancellation', async () => {
  for (const bytes of [pack(), gzipSync(new Uint8Array(pack()))]) {
    const requests = []
    const load = (s, image) => readBackground(scene, s, async path => {
      requests.push(path)
      return new Response(path === scene.background ? bytes : image)
    })
    const data = await load(signal, 'RIFF0000WEBP')
    assert.equal(data.files.size, 1)
    assert.deepEqual(requests, [scene.background, stem + '.webp'])
    await assert.rejects(load(signal, 'not an image'), /invalid_recast_background/)
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(load(aborted.signal, ''), { name: 'AbortError' })
  }
})

test('only oversized donor rigs trigger stage scaling and a held pre-roll never advances the pose', () => {
  function rig(height) {
    const root = new Group(), foot = new Group(), head = new Group()
    foot.name = 'Bip001_L_Foot'
    head.name = 'Bip001_Head'
    root.add(foot, head)
    return { root, rest: new Map([[foot, { restWorldPos: new Vector3() }],
      [head, { restWorldPos: new Vector3(0, height, 0) }]]) }
  }
  const actor = rig(.625)
  assert.equal(storyScale(actor, rig(15)), 24)
  assert.equal(storyScale(actor, rig(.81)), 1)
  assert.equal(storyScale(rig(0), rig(15)), 1)
  const part = { clip: { duration: 10 }, at: 0, span: 2, offset: .4, speed: 1, hold: true }
  assert.equal(activePart([part], 1.8, 2).time, .4)
})

const base = nativeFixtureRoot
test('every installed story has a readable, complete set, pair placements use the authored origin', {
  skip: !existsSync(base + 'index.json') && 'supply a local jp-recast bake',
}, async () => {
  const { scenes } = JSON.parse(readFileSync(base + 'index.json'))
  const stories = scenes.filter(s => s.kind === 'story')
  assert.ok(stories.length > 0)
  for (const item of stories) {
    const data = await readBackground(item, signal, async path => new Response(readFileSync(base + path)))
    assert.ok(data?.files.size, item.id)
    assert.equal(data.data.fps, item.camera.fps)
    assert.ok(data.data.items.some(i => i.active.length), item.id)
    if (/90002000/.test(item.name)) assert.ok(data.data.geometry.some(g => g.bones > 1))
    if (item.name === 'ScCutScene_52000_01_01_Original') {
      // Sunset boards change on the camera cut, never a frame before it.
      const windows = data.data.items.flatMap(i => i.active)
      assert.ok(windows.some(([a, b]) => a === 0 && b === 2506))
      assert.ok(windows.some(([a]) => a === 2506))
      assert.ok(!windows.some(([a, b]) => a === 2505 || b === 2505))
    }
    if (item.name === 'ScCutScene_90002000_02_B_01') {
      assert.deepEqual(item.camera.cuts.slice(-5), [1228, 1282, 1470, 1602, 1868])
      // The cockpit's blue glass alone is insufficient. Its display has
      // timed title, loading, match and side-panel layers on separate quads.
      const overlays = data.data.items.filter(i => data.data.geometry[i.mesh].position[1] === 12)
      const panelsAt = time => overlays.filter(i => i.active.some(([a, b]) =>
        a <= time * data.data.fps && time * data.data.fps < b)).length
      assert.ok(panelsAt(.4) >= 2)
      assert.ok(panelsAt(1.3) < panelsAt(1.9))
      assert.ok(panelsAt(3.6) > panelsAt(1.9))
      assert.ok(panelsAt(5.6) > 0)
      assert.equal(panelsAt(7.5), 0)
    }
    for (const role of item.roles) {
      for (let n = 1; n < role.parts.length; ++n) {
        const prev = role.parts[n - 1]
        assert.ok(prev.at + prev.span <= role.parts[n].at + .00001, item.id)
      }
    }
  }
  for (const [group, order] of [['racing', ['ch0379', 'ch0380']], ['swimsuit', ['ch0346', 'ch0347']]]) {
    const roles = scenes.find(s => s.id === 'group/' + group).roles
    assert.deepEqual(roles.map(r => r.key), order)
    for (const r of roles) assert.deepEqual(r.position, [0, 0, 0])
  }
})

test('story lights and particles follow seek, reverse, and background visibility', () => {
  const source = { ...parseBackground(pack((data, array) => {
    data.lights = [{ sun: true, active: [[0, 2]], samples: array([0, 1, 0, 1, .5, .25, 1, 0]) }]
    data.particles = [{ file: 'soft', samples: array([1, 2, 3, 4, .3, 0, 1, 1, 1, .5]) }]
  }), 1), images: new Map() }
  const stage = new RecastBackground()
  stage.sync(source, .5, true)
  const sun = stage.group.getObjectByProperty('isDirectionalLight', true)
  const sprites = stage.group.getObjectByProperty('isPoints', true)
  assert.ok(stage.lit && sun.castShadow && sprites.visible)
  assert.equal(sprites.geometry.drawRange.count, 1)
  assert.equal(sprites.geometry.attributes.position.getX(0), 2)
  stage.sync(source, 1, true)
  assert.ok(!sprites.visible && !sun.intensity)
  stage.sync(source, .5, false)
  assert.ok(!stage.lit)
  stage.sync(source, .5, true)
  assert.ok(stage.lit && sprites.visible && sun.intensity > 0)
  stage.dispose()
  assert.throws(() => parseBackground(pack((data, array) => {
    data.particles = [{ file: 'soft', samples: array([3, 2, 3, 4, .3, 0, 1, 1, 1, .5]) }]
  }), 1))
})

test('camera particles and volume windows switch off for free view and restore on the same frame', () => {
  const source = { ...parseBackground(pack((data, array) => {
    data.particles = [{ file: 'soft', camera: true, samples: array([1, 0, 0, 2, .2, 0, 1, 1, 1, .3]) }]
    data.post = [{ kind: 'bloom', active: [[1,2]], params: { intensity: .5 } }]
  }), 1), images: new Map() }
  const stage = new RecastBackground()
  stage.sync(source, .5, true)
  const dots = stage.group.getObjectByProperty('isPoints', true)
  assert.equal(stage.cameraPost(false), undefined)
  assert.equal(dots.visible, false)
  assert.equal(stage.cameraPost(true).bloom.intensity, .5)
  assert.equal(dots.visible, true)
  stage.sync(source, 1, true)
  assert.equal(stage.cameraPost(true), undefined)
  assert.equal(dots.visible, false)
  stage.sync(source, .5, true)
  assert.equal(stage.cameraPost(true).bloom.intensity, .5)
  stage.dispose()
})

test('story mesh and distortion emitters track the current role and clear missing joints', () => {
  const source = { ...parseBackground(pack((data, array) => {
    const samples = array([1,0,0,0,.5,0,1,1,1,1])
    const basis = array([1,0,0,0,1,0,0,0,1])
    data.particles = [{ file: stem + '.webp', mesh: 0, basis, role: 'left', bone: 'Bip001 R Hand', samples },
      { file: 'soft', distort: true, samples }]
  }), 1), images: new Map() }
  const stage = new RecastBackground()
  stage.sync(source,.5,true)
  const model = new Group(), joint = new Group()
  joint.name = 'Bip001_R_Hand'
  model.position.set(1,2,3)
  joint.position.set(2,3,4)
  model.add(joint)
  stage.bindRole('left',model)
  const batch = stage.group.children.at(-1).children[0]
  assert.equal(batch.geometry.instanceCount,1)
  assert.equal(batch.geometry.attributes.axis1.getY(0),1)
  assert.deepEqual(batch.position.toArray(),[3,5,7])
  assert.ok(stage.grab.active)
  stage.bindRole('left',new Group())
  assert.equal(batch.layers.mask,0)
  stage.sync(source,0,true)
  assert.ok(!stage.grab.active)
  stage.dispose()
  assert.throws(() => parseBackground(pack((data,array) => {
    data.particles = [{ file: 'soft', mesh: 0, basis: array([1,2,3]), samples: array([0,0,0,0,1,0,1,1,1,1]) }]
  }),1))
})
