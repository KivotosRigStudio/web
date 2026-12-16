import test from 'node:test'
import assert from 'node:assert/strict'
import { jpAssetTest, readJpFixture } from './jp-asset-fixtures.mjs'
import { AnimationClip, Group, VectorKeyframeTrack } from 'three'
import { cinematicClips, ExCinematicCopies, loadCinematicCast } from '../src/engine/ExCinematicCast.ts'

jpAssetTest('Mimori retains the overlapping source performers and restores the opening pose on a backward seek', async (t) => {
  const id = 'jp-20029-0'
  t.mock.method(globalThis, 'fetch', async (name) => new Response(await readJpFixture('ex-camera/' + name)))
  await loadCinematicCast(id, '')
  const placeholder = new VectorKeyframeTrack('Bip001.position', [0], [0, 0, 0])
  const source = new AnimationClip('JP ch0183_ex01_cutin', 8.6, [placeholder])
  const sample = (frame) => cinematicClips(id, source, frame / 60)
  const hips = (clip) => clip.tracks.find((track) => track.name === 'Bip001.position').values
  assert.equal(sample(0).length, 1)
  assert.equal(sample(67).length, 2)
  assert.equal(sample(180).length, 3)
  assert.equal(sample(300).length, 1)
  assert.equal(sample(516).length, 0)
  assert.ok(Math.abs(hips(sample(0)[0])[0] + 0.24) < 0.02)
  assert.ok(Math.abs(hips(sample(67)[1])[0] - 1.17) < 0.02)
  assert.equal(sample(300)[0], sample(180)[2])
  assert.equal(sample(67)[0], sample(0)[0])
  assert.equal(cinematicClips('10063', source, 1), undefined)
  assert.deepEqual([...source.tracks[0].values], [0, 0, 0])
})

test('overlapping cast copies keep independent poses and leave the stage when the shot exits', () => {
  const stage = new Group(),
    actor = new Group(),
    head = new Group()
  stage.add(actor)
  actor.add(head)
  const copies = new ExCinematicCopies()
  copies.begin(3)
  head.position.x = 2
  copies.save(actor)
  head.position.x = -1
  copies.save(actor)
  head.position.x = 0
  copies.syncDraws()
  assert.deepEqual(
    copies.activeRoots().map((copy) => copy.children[0].position.x),
    [2, -1],
  )
  copies.begin(1)
  assert.ok(stage.children.slice(1).every((root) => !root.visible))
  copies.begin(0)
  assert.equal(copies.hideActor, true)
  copies.dispose()
  assert.deepEqual(stage.children, [actor])
})

jpAssetTest('a second performer appears only during the original source clip and preserves the base actor on reverse seek', async t => {
  t.mock.method(globalThis, 'fetch', async name => new Response(await readJpFixture('ex-camera/' + name)))
  const source = new AnimationClip('Kirino', 10, [new VectorKeyframeTrack('Bip001.position', [0], [0, 0, 0])])
  const shot = 'jp-26012-0'
  await loadCinematicCast(shot, '')
  assert.equal(cinematicClips(shot, source, 319 / 60), undefined)
  const cast = cinematicClips(shot, source, 320 / 60)
  assert.equal(cast.length, 2)
  assert.equal(cast[0], source)
  assert.equal(cinematicClips(shot, source, 600 / 60), undefined)
  assert.equal(cinematicClips(shot, source, 320 / 60)[1], cast[1])
})
