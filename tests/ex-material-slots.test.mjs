import assert from 'node:assert/strict'
import { jpAssetTest, readJpFixture } from './jp-asset-fixtures.mjs'
import test from 'node:test'
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Texture, TextureLoader } from 'three'
import { ExCharacterMaterials } from '../src/engine/ExCharacterMaterial.ts'
import { StudioModel } from '../src/engine/ModelLoader.ts'
import { ExMaterialSlots } from '../src/engine/ExMaterialSlots.ts'

jpAssetTest('Miyu swaps only her bound face primitive and restores it on backward seek and cut exit', async t => {
  t.mock.method(globalThis, 'fetch', async url => new Response(await readJpFixture(url)))
  t.mock.method(TextureLoader.prototype, 'loadAsync', async url => {
    const texture = new Texture()
    texture.name = url
    return texture
  })
  const native = new ExCharacterMaterials()
  const slots = new ExMaterialSlots()
  t.after(() => { slots.dispose(); native.dispose() })
  const node = new Group(), body = new Mesh(), face = new Mesh()
  node.add(body, face)
  const nodes = new Map([[153, node]])
  await slots.prepare('CH0218', nodes, native)
  assert.equal(slots.update('26010', 160 / 60), false)
  assert.equal(slots.update('26010', 161 / 60), true)
  const replacement = slots.active.get(face)
  assert.equal(replacement.name, 'CH0218_Face_Cutin')
  assert.equal(slots.active.has(body), false)
  const pass = native.get(replacement)
  assert.match(pass.uniforms._MainTex.value.name, /b9056787c993454c6e6ea2c6\.png$/)
  assert.doesNotMatch(pass.fragmentShader, /texture\(_MainTex, vec2\(\w+\.x,1\.-/)
  assert.equal(slots.update('26010', 7), false)
  assert.equal(slots.update('26010', 1), true)
  assert.equal(slots.active.size, 0)
  slots.update('26010', 6)
  assert.equal(slots.update(undefined, 6), true)
  assert.equal(slots.active.size, 0)
  const swapped = new ExMaterialSlots()
  await swapped.prepare('Fuuka_Original', nodes, native)
  swapped.update('26010', 6)
  assert.equal(swapped.active.size, 0)
})

test('Toki uses the authored direct-child renderers when her director leaves its actor binding empty', () => {
  const root = new Group(), base = new Mesh(new BoxGeometry()), transformed = new Mesh(new BoxGeometry())
  root.add(base, transformed)
  const model = new StudioModel(root, [], 1, new Map(), new Map(), new Map([[3, base], [4, transformed]]), 'CH0187')
  for (const [shot, frame, original, mech] of [
    ['jp-10062-0', 213, true, false],
    ['jp-10062-0', 214, false, true],
    ['jp-10062-1', 0, false, true],
    ['jp-10062-0', 0, true, false],
    [undefined, 0, true, true],
  ]) {
    model.setExVisibility(shot, frame / 60)
    assert.deepEqual([base.visible, transformed.visible], [original, mech])
  }
  model.dispose()
})

test('Atsuko restores her native shadow casters on the event frame and seeking backward', () => {
  const root = new Group(), mesh = new Mesh(new BoxGeometry())
  root.add(mesh)
  const model = new StudioModel(root, [], 1, new Map(), new Map(), new Map([[189, mesh]]), 'CH0267')
  model.setExLighting(true)
  for (const [frame, expected] of [[0, false], [443, false], [444, true], [120, false]]) {
    model.setExVisibility('jp-26013-0', frame / 60)
    assert.equal(mesh.castShadow, expected)
  }
  model.setExVisibility(undefined, 0)
  assert.equal(mesh.castShadow, true)
  model.dispose()
})

test('original prefabs keep their noncasting secondary meshes only during native EX lighting', () => {
  const root = new Group(), receiver = new Group(), mesh = new Mesh(new BoxGeometry())
  receiver.add(mesh)
  root.add(receiver)
  const model = new StudioModel(root, [], 1, new Map(), new Map(), new Map([[203, receiver]]), 'CH0161')
  model.setExLighting(true)
  assert.equal(mesh.castShadow, false)
  assert.equal(mesh.receiveShadow, true)
  model.setExLighting(false)
  assert.equal(mesh.castShadow, true)
  model.dispose()
})
