import { nativeFixtureRoot } from './recast-local-fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { AnimationClip, Group, Object3D, PerspectiveCamera, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three'
import { storyAudioParts, storyTime } from '../src/engine/RecastTrack.ts'
import { smoothHeading, storyHeading } from '../src/engine/StoryHeading.ts'
import { frameShoulder, frameStoryRole, previewMark, shoulderTake } from '../src/engine/StoryPreview.ts'
import { parseRecastCatalog, parseNativeCatalog } from '../src/services/recastCatalog.ts'
import { sharedStorySource, storySource } from '../src/services/recastStory.ts'

const part = (at, span, offset = 0, speed = 1) => ({ at, span, offset, speed })
const clock = (...parts) => ({ fps: 60, parts })
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-7, x + ' != ' + y)

test('audio follows the first director edit, leaving gaps silent and trimming overlapping repeats', () => {
  assert.deepEqual(storyAudioParts(undefined, 6), [part(0, 6)])
  const clip = clock(part(4, 1, .25, 2), part(8, 2, 1.25), part(12, 1, 4))
  assert.deepEqual(storyAudioParts(clip, 16), [
    part(.25, 1, 4, .5), part(1.25, 1, 4.5, .5), part(2.25, 1, 9), part(4, 1, 12),
  ])
})

test('solo stage time inverts edits, resolves repeats and does not cross a hard cut on reverse seeks', () => {
  assert.equal(storyTime(undefined, 3.5), 3.5)
  const edit = clock(part(2, 1, .25, 2), part(9, 1, 2.25))
  close(storyTime(edit, 0), 2)
  close(storyTime(edit, .75), 2.25)
  close(storyTime(edit, 2.25), 9)
  close(storyTime(edit, 10), 10 - 1 / 60)
  close(storyTime(edit, 1.25), 2.5)
  const repeat = clock(part(5, 1.2), part(6.2, 1.2), part(7.4, .4333))
  close(storyTime(repeat, 0), 5)
  close(storyTime(repeat, .2), 5.2)
  const gap = clock(part(3, 1), part(7.001, 1, 2))
  close(storyTime(gap, 1.2), 4 - 1 / 60)
  close(storyTime(gap, 1.9), 7 + 1 / 60)
  close(storyTime(gap, 2), 7 + 1 / 60)
  close(storyTime(gap, .1), 3.1)
})

test('the room shoulder correction is limited to the substituted foreground and the matching camera cut', () => {
  const camera = new PerspectiveCamera()
  const role = { actor: 'Ayame', recast: { originalActor: 'Ayame', camera: {} } }
  frameShoulder(camera, role, shoulderTake)
  role.actor = 'Mika'
  frameShoulder(camera, role, 'story/np0206-cutin-a-06')
  role.recast.camera.original = true
  frameShoulder(camera, role, shoulderTake)
  assert.deepEqual(camera.position.toArray(), [0, 0, 0])
  role.recast.camera.original = false
  frameShoulder(camera, role, shoulderTake)
  assert.deepEqual(camera.position.toArray(), [.16, .03, .12])
  camera.position.set(0, 0, 0)
  role.actor = 'Ayame'
  role.headActor = 'Hina'
  frameShoulder(camera, role, shoulderTake)
  assert.deepEqual(camera.position.toArray(), [.16, .03, .12])
})

function fixture() {
  const stem = 'ae/ae123456789abcdef1234567'
  const a = { id: 'story/s', name: 'S', rig: 'student', kind: 'story', duration: 1, matched: 7, paths: 8,
    file: stem + '.glb.gz', stage: 'scene/a' }
  return { version: 1, actions: [a], scenes: [{
    id: a.stage, name: 'A', kind: 'story', duration: 3, background: stem + '.bg.gz',
    camera: { file: stem + '.bin', fps: 60, cuts: [] },
    roles: [{ key: a.rig, position: [0, -3, 1], parts: [
      { ...part(0, 2), action: a.id, hold: true }, { ...part(2, 1), action: a.id },
    ] }],
  }] }
}

test('story references resolve only a real moving part on the same source rig', () => {
  const { actions, scenes } = parseRecastCatalog(fixture())
  const source = storySource(actions[0], scenes)
  assert.equal(source.scene, scenes[0])
  assert.deepEqual(source.parts, [scenes[0].roles[0].parts[1]])
  assert.deepEqual(source.role.position, [0, -3, 1])
  assert.equal(storySource({ ...actions[0], stage: undefined }, []), undefined)
  for (const bad of [
    c => { c.actions[0].stage = 'scene/missing' },
    c => { c.actions[0].rig = 'other' },
    c => { c.scenes[0].roles[0].parts.pop() },
    c => { delete c.scenes[0].background },
    c => { delete c.scenes[0].camera },
    c => { c.scenes[0].supplemental = 'true' },
  ]) {
    const data = fixture()
    bad(data)
    assert.throws(() => parseRecastCatalog(data), /invalid_/)
  }
  const native = { version: 1, models: [{ actor: 'A', clips: [{ index: 2, name: 'S', duration: 1, story: 'story/s' }] }] }
  assert.equal(parseNativeCatalog(native)[0].clips[0].story, 'story/s')
  native.models[0].combinedFace = true
  assert.equal(parseNativeCatalog(native)[0].combinedFace, true)
  native.models[0].combinedFace = 'true'
  assert.throws(() => parseNativeCatalog(native), /invalid_model_clip/)
  delete native.models[0].combinedFace
  native.models[0].clips[0].story = 'scene/a'
  assert.throws(() => parseNativeCatalog(native), /invalid_model_clip/)
})

test('manual story lineups inherit a set only for matching sides of the same shot', () => {
  const { actions: [a], scenes } = fixture()
  const b = { ...a, id: 'story/b', rig: 'partner' }
  const role = { key: b.rig, parts: [{ ...part(2, 1), action: b.id }] }
  scenes[0].roles.push(role)
  assert.equal(sharedStorySource([b, a], scenes).roles[0], role)
  assert.equal(sharedStorySource([a, a], scenes), undefined)
  assert.equal(sharedStorySource([a, { ...b, stage: 'scene/other' }], scenes), undefined)
  role.parts[0].offset = .1
  assert.equal(sharedStorySource([a, b], scenes), undefined)
})

test('the solo camera keeps the live head in frame after a giant or a below-ground move', () => {
  const model = new Group(), group = new Group(), head = new Object3D(), foot = new Object3D()
  head.name = 'Bip001_Head'
  foot.name = 'Bip001_L_Foot'
  group.add(model)
  model.add(head, foot)
  const actor = { root: model, headAnchor: head, facingYaw: () => -Math.PI, rest: new Map([
    [head, { restWorldPos: new Vector3(0, .62, 0) }], [foot, { restWorldPos: new Vector3() }],
  ]) }
  for (const size of [1, 24]) {
    const camera = new PerspectiveCamera(12, 16 / 9, .001, 10)
    group.position.set(7, -23, 134)
    group.scale.setScalar(size)
    head.position.set(.21, .53, 1)
    frameStoryRole(camera, actor, group)
    camera.updateMatrixWorld(true)
    const screen = head.getWorldPosition(new Vector3()).project(camera)
    assert.ok(Math.abs(screen.x) < .01 && Math.abs(screen.y) < .3 && Math.abs(screen.z) < 1)
    assert.ok(camera.far > camera.near && camera.near > 0)
  }
  const parked = new Vector3(-19, -1.8, 13)
  const clip = 'CH0258_Hina_vs_Hoshino_2Cutscene_06'
  assert.equal(previewMark(clip, new Vector3(-1, .36, 4.1)), undefined)
  assert.ok(parked.y + previewMark(clip, parked, 2.8)[1] > 0)
  for (const p of [parked, new Vector3(-8.79, -.5, 5.86), new Vector3(-21.25, -2.06, 14.8)]) {
    const shifted = p.clone().add(new Vector3(...previewMark(clip, p, 2.8)))
    close(shifted.distanceTo(new Vector3(-1.1581, .4491, .3881)), 0)
  }
  assert.equal(previewMark('other', parked), undefined)
})

const root = nativeFixtureRoot
test('installed standalone story takes and their native aliases resolve a complete matching stage', {
  skip: !existsSync(root + 'index.json') && 'supply a local jp-recast bake',
}, () => {
  const lib = parseRecastCatalog(JSON.parse(readFileSync(root + 'index.json')))
  const stories = lib.actions.filter(a => a.kind === 'story')
  assert.ok(stories.length > 0)
  for (const a of stories) {
    const source = storySource(a, lib.scenes)
    assert.ok(source, a.id)
    const { parts, scene } = source
    const fps = scene.camera.fps
    for (let frame = 0; frame <= Math.ceil(a.duration * fps); ++frame) {
      const t = storyTime({ parts, fps }, Math.min(a.duration, frame / fps))
      assert.ok(t >= 0 && t <= scene.duration, a.id)
      assert.ok(parts.some(p => p.at - 1e-5 <= t && t < p.at + p.span), a.id)
    }
  }
  if (!existsSync(root + 'models.json')) return
  const models = parseNativeCatalog(JSON.parse(readFileSync(root + 'models.json')))
  for (const model of models) for (const c of model.clips) {
    const a = stories.find(a => a.driver === model.actor && a.name.toLowerCase() === c.name.toLowerCase() &&
      Math.abs(a.duration - c.duration) < .001)
    assert.equal(c.story, a?.id, c.name)
  }
})

test('solo orbit smooths a roll without smoothing the actual cut or taking the long way around pi', () => {
  const values = new Float32Array([3.13, -3.13, -3.12, 0, 0, 0])
  smoothHeading(values, new Set([3]), 60)
  assert.ok(Math.abs(values[0] - values[2]) < .03)
  assert.ok(Math.abs(values[2] - values[3]) > 3)
  const head = new Group()
  head.name = 'Head'
  const model = { headAnchor: head, rest: new Map([[head, { restLocalQuat: new Quaternion() }]]),
    facingYaw(q) { return 2 * Math.atan2(q.y, q.w) } }
  const track = new QuaternionKeyframeTrack('Head.quaternion', [0, .49, .5, 1],
    [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0])
  const clip = new AnimationClip('roll', 1, [track])
  const camera = { values: new Float32Array(61 * 10), cuts: new Set() }
  for (let i = 0; i < 61; i++) camera.values[i * 10 + 6] = 1
  const source = clock(part(0, 1))
  const read = t => storyHeading(model, clip, camera, source, t)
  const first = read(.7)
  assert.ok(Math.abs(read(0) - read(1)) > 1)
  const samples = Array.from({ length: 61 }, (_, i) => read(i / 60))
  assert.ok(samples.every((v, i) => !i || Math.abs(v - samples[i - 1]) < .067))
  assert.equal(read(.7), first)
  assert.equal(head.quaternion.w, 1)
  const long = new AnimationClip('split', 17, [track])
  const lens = { values: new Float32Array(1021 * 10), cuts: new Set([980]) }
  for (let i = 0; i <= 1020; i++)
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), i < 980 ? -.5 : .5).toArray(lens.values, i * 10 + 3)
  const at = frame => storyHeading(model, long, lens, clock(part(0, 17)), frame / 60)
  assert.ok(Math.abs(at(980) - at(979)) > .3)
  close(at(980), at(981))
})
