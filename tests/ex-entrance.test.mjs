import test from 'node:test'
import assert from 'node:assert/strict'
import { jpAssetTest, readJpFixture } from './jp-asset-fixtures.mjs'
import { gunzipSync } from 'node:zlib'
import roster from '../src/data/jpEx.json' with { type: 'json' }
import { ExEntrance } from '../src/engine/ExEntrance.ts'
import { exEntranceForShot } from '../src/engine/ExEntranceAssets.ts'
import { restoreExGeometryTransport } from '../src/engine/ExGeometryTransport.ts'

jpAssetTest('every JP cut-in resolves a 60 Hz native entrance for its source squad', async () => {
  const shots = roster.flatMap(student => student.cutins.filter(cut => cut.shot).map(cut => cut.shot.id))
  assert.equal(shots.length, 291)
  const ids = new Set(shots.map(exEntranceForShot))
  assert.deepEqual(ids, new Set(['entry-striker', 'entry-support']))
  assert.equal(exEntranceForShot('jp-10122-0'), 'entry-striker')
  assert.equal(exEntranceForShot('jp-20020-0'), 'entry-support')
  assert.equal(exEntranceForShot('Aru_Original_Exs'), undefined)
  for (const id of ids) {
    const asset = JSON.parse(await readJpFixture('ex-camera/' + id + '-native.json'))
    assert.equal(asset.fps, 60)
    assert.equal(asset.chunks.at(-1).end, 51)
    assert.equal(asset.tracks.length, 5)
    assert.equal(Object.keys(asset.unresolvedMaterials).length, 0)
    assert.ok(asset.tracks.some(t => t.name === 'Particle System (1)'))
    const file = 'ex-camera/' + asset.chunks[0].file
    const wire = await readJpFixture(file)
    const raw = wire[0] === 0x1f && wire[1] === 0x8b ? gunzipSync(wire) : wire
    const bytes = Buffer.from(restoreExGeometryTransport(raw))
    const payload = 4 + bytes.readUInt32LE(0)
    const { frames, views } = JSON.parse(bytes.toString('utf8', 4, payload))
    for (const [, , ...streams] of frames[20]) {
      const position = streams.findIndex((semantic, i) => i % 2 === 0 && semantic === 0)
      assert.notEqual(position, -1)
      const [offset, , width] = views[streams[position + 1]]
      assert.equal(width, 3)
      assert.ok(Math.abs(bytes.readFloatLE(payload + offset + 8)) < .1,
        'camera-mounted foreground must be baked relative to the prefab root')
    }
  }
})

test('the entrance follows the safe frame and releases the HDR target after seeking beyond the timeline', () => {
  const pass = new ExEntrance()
  const crop = { x: 192, y: 0, width: 1280, height: 720 }
  const view = { width: 1664, height: 720 }
  const renderer = { autoClear: true, render() { assert.equal(this.autoClear, false) } }
  const samples = []
  pass.effects.update = (id, t, camera) => {
    samples.push([id, t])
    assert.ok(camera.isOrthographicCamera)
    assert.ok(Math.abs(camera.left + camera.right) < 1e-7)
    pass.effects.group.visible = true
  }
  pass.render(renderer, 'jp-10122-0', .35, crop, view)
  pass.render(renderer, 'jp-10122-0', 1.5, crop, view)
  pass.render(renderer, 'Aru_Original_Exs', .35, crop, view)
  pass.render(renderer, 'jp-20020-0', .2, crop, view)
  assert.deepEqual(samples, [['entry-striker', .35], ['entry-support', .2]])
  assert.equal(renderer.autoClear, true)
  renderer.render = () => { throw Error('interrupted draw') }
  assert.throws(() => pass.render(renderer, 'jp-10122-0', 0, crop, view), /interrupted draw/)
  assert.equal(renderer.autoClear, true)
  pass.dispose()
})

test('the native screenshot mask is fitted to the safe frame and ends before the trailing particles', async () => {
  const { ExTransitionScreen, transitionEdge, lastProcessedCutFrame } = await import('../src/engine/ExTransitionScreen.ts')
  const screen = new ExTransitionScreen()
  const crop = { x: 150, y: 30, width: 900, height: 450 }
  const view = { width: 1200, height: 600 }
  try {
    screen.sample({}, .25, crop, view)
    assert.equal(screen.mesh.visible, true)
    assert.deepEqual(screen.mesh.material.uniforms.crop.value.toArray().map(v => +v.toFixed(5)), [.125, .2, .75, .75])
    assert.ok(Math.abs(transitionEdge(.25, 0) - .3423) < .0001)
    assert.ok(Math.abs(transitionEdge(.25, 1) - .6102) < .0001)
    screen.sample({}, .5, crop, view)
    assert.equal(screen.mesh.visible, false)
    screen.sample(undefined, .1, crop, view)
    assert.equal(screen.mesh.visible, false)
    assert.equal(lastProcessedCutFrame(Math.fround(320 / 60)), 319 / 60)
    assert.equal(lastProcessedCutFrame(2.51), 2.5)
  } finally { screen.dispose() }
})
