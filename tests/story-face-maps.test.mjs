import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { storyFaceMaps } from '../src/engine/StoryFaceMaps.ts'
import maps from '../src/data/storyFaceMaps.json' with { type: 'json' }

test('story mouth maps replace eye/mouth textures without modifying the shared face texture', async (t) => {
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { baseURI: 'https://example.org/studio/index.html' } })
  t.after(() => oldDocument ? Object.defineProperty(globalThis, 'document', oldDocument) : delete globalThis.document)
  for (const [name, ref] of [
    ['Ohr', ['CAB-4232ec5a4cdabd07ed5c2bd9772cad95', '-3404880390908059711']],
    ['Yukino', ['CAB-ac5e650d41676235f9f464f642582d9c', '892335367073273055']],
    ['Kai', ['CAB-83faa9923de5f0a1f2cc7a7b1ff008e9', '-7084466796386844783']],
  ]) {
    const face = { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }
    const mouth = structuredClone(face)
    mouth.extras = { jpMaterial: ref }
    const gltf = { materials: [face, mouth], textures: [{ source: 0, sampler: 2 }], images: [{ bufferView: 1 }] }
    const file = maps[ref.join(':')]
    assert.ok(file, name)
    storyFaceMaps({ json: gltf }).beforeRoot()
    assert.equal(face.pbrMetallicRoughness.baseColorTexture.index, 0, name)
    assert.equal(mouth.pbrMetallicRoughness.baseColorTexture.index, 1, name)
    assert.deepEqual(gltf.textures, [{ source: 0, sampler: 2 }, { source: 1, sampler: 2 }])
    assert.equal(mouth.alphaMode, 'MASK', name)
    assert.equal(gltf.images[1].uri, 'https://example.org/studio/story-faces/' + file, name)
  }
  for (const file of new Set(Object.values(maps))) {
    const bytes = await readFile(new URL('../public/story-faces/' + file, import.meta.url))
    assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0, 16) + '.webp', file)
  }
})
