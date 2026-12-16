import assert from 'node:assert/strict'
import test from 'node:test'
import { Group, Vector3 } from 'three'
import profiles from '../src/data/jpExHaloFollowers.json' with { type: 'json' }
import animation from '../src/data/jpExHaloAnimation.json' with { type: 'json' }
import { ExHaloMotion } from '../src/engine/ExHaloMotion.ts'

function fixture(actor, shot, active = [], pose = () => {}) {
  const stage = new Group(), root = new Group(), halo = new Group()
  stage.add(root)
  root.name = actor
  halo.name = 'HaloRoot'
  root.add(halo)
  const follower = profiles[actor][0]
  let head = root
  for (const name of follower.target) {
    const node = new Group()
    node.name = name
    head.add(node)
    head = node
  }
  const motion = new ExHaloMotion(stage, [{ root, exActivationSpans: () => active }], shot)
  const seek = frame => {
    const sample = time => { pose(head, time); stage.updateMatrixWorld(true) }
    motion.prepare(frame / 60, sample, () => () => {})
    sample(frame / 60)
    motion.apply(frame / 60)
  }
  return { halo, follower, seek, motion }
}

test('Eri uses the source shot’s animated halo offset on the original and replacement rig when seeking backwards', () => {
  const shot = 'jp-10125-0', frame = 452
  const lane = animation[shot].offsetY
  assert.ok(lane[frame] - lane[0] > .09)
  for (const actor of ['CH0304', 'Akane_Original']) {
    const { halo, seek, follower } = fixture(actor, shot)
    seek(frame)
    const first = halo.position.clone()
    assert.ok(Math.abs(first.y - lane[frame]) < .015)
    assert.ok(Math.abs(first.x - follower.position[0]) < .0001)
    seek(560)
    seek(frame)
    assert.ok(halo.position.distanceTo(first) < 1e-9)
  }
})

test('a disabled follower takes the Timeline local transform and snaps to the head when re-enabled', () => {
  const shot = 'jp-10023-0', frame = 135
  const lanes = animation[shot]
  const { halo, follower, seek, motion } = fixture('CH0064', shot)
  assert.equal(lanes.enabled[frame], 0)
  seek(frame)
  assert.ok(halo.position.distanceTo(new Vector3().fromArray(lanes.localPosition, frame * 3)) < 1e-9)
  const firstEnabled = lanes.enabled.indexOf(1)
  seek(firstEnabled)
  assert.ok(halo.position.distanceTo(new Vector3().fromArray(follower.position)) < 1e-9)
  motion.restore()
  assert.deepEqual(halo.position.toArray(), [0, 0, 0])
})

test('reactivating a hidden HaloRoot resets the follower at the first visible frame', () => {
  const { halo, follower, seek } = fixture('Akane_Original', undefined, [[[0, 30], [90, 120]]],
    (head, time) => { head.position.z = time })
  seek(90)
  assert.ok(Math.abs(halo.position.z - (1.5 + follower.position[2])) < 1e-8)
  seek(20)
  seek(90)
  assert.ok(Math.abs(halo.position.z - (1.5 + follower.position[2])) < 1e-8)
})
