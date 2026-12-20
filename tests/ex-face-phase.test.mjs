import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, PerspectiveCamera, Scene } from 'three'
import { exOutputColor } from '../src/engine/ExCharacterMaterial.ts'
import { SceneManager } from '../src/engine/SceneManager.ts'
import { jpStudent } from '../src/engine/jpRoster.ts'
import { activeClipName } from '../src/store/activeClip.ts'
import { useStudioStore as store } from '../src/store/useStudioStore.ts'

const student = jpStudent('10013')
const [cut] = student.cutins, [skill] = student.battles
const clips = [cut, skill]
const slot = {
  ...store.getInitialState().slots[0],
  actor: student.studio, motion: student.studio, jpEx: student.id,
  clip: cut.name, exCamera: cut.shot.id, exEffects: undefined, exBattle: skill.name, externalClips: clips,
}

test('the face panel follows the active clip at the skill boundary, on loop and after seeking back', () => {
  const state = {
    slots: [slot], activeId: slot.id, runtime: { [slot.id]: { clips } }, timeline: { time: 0, loop: true },
  }
  for (const [time, name] of [[0, cut.name], [cut.duration, skill.name],
    [cut.duration + skill.duration + 0.05, cut.name], [cut.duration + 0.2, skill.name], [1, cut.name]]) {
    state.timeline.time = time
    assert.equal(activeClipName(state), name)
  }
})

test('hiding scenery preserves cut-in face donors and respects the original actor expression switch', t => {
  const previous = store.getState()
  t.after(() => store.setState(previous, true))
  const sampled = { clip: cut, time: 0 }
  const mouths = [], lighting = [], post = []
  const actor = {
    root: new Group(), exDepthReaders: [], prepareExMaterials: async () => {},
    setBorrowedGearHidden() {}, setExVisibility() {}, setExActorProperties() {},
    setExLighting: value => lighting.push(value), setExMouth: (...args) => mouths.push(args),
  }
  const engine = { sampled, driverModel: actor, actorModel: actor }
  const entry = { actor, group: new Group(), engine }
  const scene = Object.create(SceneManager.prototype)
  Object.assign(scene, {
    capturing: true, scene: new Scene(), slots: new Map([[slot.id, entry]]),
    cutin: { sample: () => new PerspectiveCamera() },
    studioLights: new Group(), studioFloor: new Group(),
    exLighting: { update(id) { this.active = id === cut.shot.id }, background: [1, 1, 1], post: {}, actorMaterials: [] },
    exPost: { render(...args) { post.push(args[6]) } },
  })
  function draw(rig) {
    store.setState({ slots: [{ ...slot, rig: { ...slot.rig, ...rig } }], activeId: slot.id })
    assert.equal(scene.drawStage(), true)
    assert.equal(post.at(-1), false)
    return mouths.at(-1)
  }
  assert.equal(draw({ expressionSync: true })[0], 300)
  assert.equal(lighting.at(-1), true)
  assert.equal(draw({ expressionSync: false })[0], null)
  assert.equal(draw({ expressionSync: true, mixer: { ...slot.rig.mixer, face: 'rest' } })[0], null)
  const driver = {}, donor = {}
  engine.driverModel = driver
  entry.faceDonor = { model: donor }
  assert.deepEqual(draw({ expressionSync: true, eyeSource: 'motionB', mouthSource: 'donorC' }),
    [300, undefined, driver, donor])
  const mouth = {}, headMouths = []
  entry.mouthDonor = { model: mouth }
  const separate = { eyeSource: 'donorC', mouthSource: 'donorC', faceDonor: 'Hina', mouthDonor: 'Aru' }
  assert.deepEqual(draw({ ...separate, mouthDonor: '' }).slice(2), [donor, undefined])
  assert.deepEqual(draw(separate).slice(2), [donor, mouth])
  entry.head = { swap: { donor: { ...actor, setExMouth: (...args) => headMouths.push(args) } } }
  assert.deepEqual(draw(separate).slice(2), [undefined, undefined])
  assert.deepEqual(headMouths.at(-1).slice(2), [donor, mouth])
  entry.mouthDonor = { failed: true }
  draw(separate)
  const status = store.getState().runtime[slot.id].faceTextures
  assert.deepEqual([status.donorStatus, status.eyeFailed, status.mouthFailed], ['error', false, true])
  assert.deepEqual(headMouths.at(-1).slice(2), [donor, undefined])
  sampled.clip = skill
  assert.deepEqual(draw({ eyeSource: 'motionB', mouthSource: 'donorC' }).slice(2), [undefined, undefined])
  assert.deepEqual(headMouths.at(-1).slice(2), [undefined, undefined])
  assert.equal(lighting.at(-1), false)
})

test('native character passes use the renderer output color space for direct canvas draws', () => {
  for (const id of ['SV_Target0', 'SV_TARGET0']) {
    const fs = `layout(location = 0) out mediump vec4 ${id}; void main() { ${id} = vec4(0.4); return; }`
    const shader = exOutputColor(fs)
    assert.equal(shader.match(/void main\(\)/g).length, 1)
    assert.ok(shader.includes(`exCharacterLinear(); ${id} = linearToOutputTexel(${id})`))
  }
})
