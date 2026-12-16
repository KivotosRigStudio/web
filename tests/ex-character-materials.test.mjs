import assert from 'node:assert/strict'
import test from 'node:test'
import { jpAssetTest, readJpFixture } from './jp-asset-fixtures.mjs'
import { BufferGeometry, Float32BufferAttribute, ImageLoader, LinearFilter, MeshBasicMaterial, NearestMipmapNearestFilter, Texture, TextureLoader } from 'three'
import { ExCharacterMaterials } from '../src/engine/ExCharacterMaterial.ts'

test('borrowed EX mouth cues use the donor atlas for missing cells and restore the actor atlas on seek', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(['void main() {}', 'void main() {}']))
  t.mock.method(TextureLoader.prototype, 'loadAsync', async url => {
    const texture = new Texture({ width: 128, height: 128 })
    texture.name = url.split('/').at(-1)
    return texture
  })
  const actor = new ExCharacterMaterials()
  const donor = new ExCharacterMaterials()
  const tsurugi = new ExCharacterMaterials()
  assert.deepEqual(actor.faceTextureSupport, { receive: false, eyes: false, mouth: false })
  t.after(() => {
    actor.dispose()
    donor.dispose()
    tsurugi.dispose()
  })
  const material = async (owner, name, grid, scale, restOffset, eyeRanges) => {
    const source = await owner.prepareVariant({
      name,
      family: 'MX/C-EyesMouth',
      shader: 'test-mouth-atlas',
      state: {},
      mouthGrid: [grid, grid],
      values: { _MouthTileTex_ST: [scale, scale, ...restOffset] },
      maps: {
        _MainTex: { file: name + '-eye.png', wrapU: 1, wrapV: 1, filter: 1 },
        _MouthTileTex: { file: name + '-mouth.png', wrapU: 1, wrapV: 1, filter: 1 },
      },
    })
    if (eyeRanges) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute([
        -3, 0, 0, -2, 0, 0, -3, 1, 0, -2, 1, 0,
        2, 0, 0, 3, 0, 0, 2, 1, 0, 3, 1, 0,
      ], 3))
      geometry.setAttribute('uv', new Float32BufferAttribute(
        eyeRanges.flatMap(([a, b]) => [a, 0.1, b, 0.1, a, 0.6, b, 0.6]), 2))
      geometry.setIndex([0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6])
      owner.bindEyeGeometry(source, geometry)
      geometry.dispose()
    }
    return owner.get(source)
  }
  const actorProp = (await material(actor, 'ActorProp_EyeMouth', 4, 1, [0, 0.75])).uniforms
  const actorUniforms = (await material(actor, 'CH0079_EyeMouth', 4, 1, [0, 0.75], [[0.2, 0.8], [0.8, 0.2]])).uniforms
  await material(donor, 'DonorProp_EyeMouth', 8, 0.5, [0.125, 0.5])
  const donorUniforms = (await material(donor, 'donor-mouth', 8, 0.5, [0.125, 0.5], [[0.05, 0.45], [0.55, 0.95]])).uniforms
  const actorTexture = actorUniforms._MouthTileTex.value
  assert.deepEqual(actor.faceTextureSupport, { receive: true, eyes: true, mouth: true })
  const donorTexture = donorUniforms._MouthTileTex.value
  const expectAtlas = (uniforms, texture, uv) => {
    assert.equal(uniforms._MouthTileTex.value, texture)
    assert.deepEqual(uniforms._MouthTileTex_ST.value.toArray(), uv)
  }

  const propMouth = actorProp._MouthTileTex.value
  actor.setMouthTile(401, donor)
  expectAtlas(actorProp, propMouth, [1, 1, 0, 0.75])
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.125, 0.5])
  actor.setMouthTile(-704, donor)
  expectAtlas(actorUniforms, donorTexture, [-0.5, 0.5, 0.625, 0.875])
  actor.setMouthTile(705, donor)
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.625, 0.875])

  actor.setMouthTile(-203, donor)
  expectAtlas(actorUniforms, actorTexture, [-1, 1, 1, 0.5])
  // Makoto cell 102 is inside the grid but has no authored tile.
  actor.setMouthTile(102, donor)
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.25, 0.125])
  actor.setMouthTile(105, donor)
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.625, 0.125])
  actor.setMouthTile(null, donor)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0, 0.75])
  actor.setMouthTile(401)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0, 0.75])
  actor.setMouthTile(804, donor)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0, 0.75])

  donor.setMouthTile(705)
  expectAtlas(donorUniforms, donorTexture, [0.5, 0.5, 0.625, 0.875])

  const actorEyes = actorUniforms._MainTex.value
  const donorEyes = donorUniforms._MainTex.value
  const propEyes = actorProp._MainTex.value
  actor.setMouthTile(201, undefined, donor, donor)
  assert.equal(actorUniforms._MainTex.value, donorEyes)
  assert.equal(actorProp._MainTex.value, propEyes)
  expectAtlas(actorProp, propMouth, [1, 1, 0.25, 0.5])
  assert.equal(actorUniforms.exActorEyes.value, actorEyes)
  assert.equal(actorUniforms.exBorrowedEyes.value, true)
  assert.equal(actorUniforms.exRemapIris.value, true)
  assert.equal(actorUniforms.exDonorIris.value, donorUniforms.exActorIris.value)
  assert.deepEqual(actorUniforms.exActorIris.value.map(rect => rect.toArray().map(x => +x.toFixed(2))),
    [[0.2, 0.9, 0.8, 0.4], [0.8, 0.9, 0.2, 0.4]])
  assert.equal(donorUniforms.exBorrowedEyes.value, false)
  assert.equal(actorUniforms.exLiftBorrowedSclera.value, false)
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.125, 0.25])
  actor.setMouthTile(401, undefined, donor, donor)
  expectAtlas(actorProp, propMouth, [1, 1, 0, 0.75])
  actor.setMouthTile(null, undefined, donor, donor)
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.125, 0.5])
  actor.setMouthTile(201, donor)
  assert.equal(actorUniforms._MainTex.value, actorEyes)
  assert.equal(actorUniforms.exBorrowedEyes.value, false)
  assert.equal(actorUniforms.exRemapIris.value, false)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0.25, 0.5])

  const tsurugiFace = await material(tsurugi, 'Tsurugi_Original_EyeMouth', 4, 1, [0, 0.75])
  actor.setMouthTile(302, undefined, tsurugi, donor)
  assert.equal(actorUniforms._MainTex.value, tsurugiFace.uniforms._MainTex.value)
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.25, 0.375])
  assert.equal(actorUniforms.exLiftBorrowedSclera.value, true)
  assert.equal(tsurugiFace.uniforms.exLiftBorrowedSclera.value, false)

  actor.setMouthTile(302, undefined, donor, tsurugi)
  assert.equal(actorUniforms._MainTex.value, donorEyes)
  expectAtlas(actorUniforms, tsurugiFace.uniforms._MouthTileTex.value, [1, 1, 0.5, 0.75])
  actor.setMouthTile(401, undefined, donor)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0, 0.75])
  actor.setMouthTile(401, undefined, undefined, donor)
  assert.equal(actorUniforms._MainTex.value, actorEyes)
  expectAtlas(actorUniforms, donorTexture, [0.5, 0.5, 0.125, 0.5])

  donorTexture.image.width = 1
  assert.deepEqual(donor.faceTextureSupport, { receive: true, eyes: true, mouth: false })
  actor.setMouthTile(401, donor)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0, 0.75])
  const small = new ExCharacterMaterials()
  t.after(() => small.dispose())
  await material(small, 'SmallProp_EyeMouth', 8, 0.5, [0, 0])
  await material(small, 'SmallFace', 4, 1, [0, 0], [[0.05, 0.45], [0.55, 0.95]])
  actor.setMouthTile(401, small)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0, 0.75])
  actor.setMouthTile(201, undefined, donor, donor)
  assert.equal(actorUniforms._MainTex.value, donorEyes)
  expectAtlas(actorUniforms, actorTexture, [1, 1, 0.25, 0.5])
  actor.setMouthTile(null)
  assert.equal(actorUniforms.exBorrowedEyes.value, false)
  assert.equal(actorUniforms.exLiftBorrowedSclera.value, false)
})

jpAssetTest('JP prologue faces and textureless eyebrows use the source shader on the regular loading path', async t => {
  t.mock.method(globalThis, 'fetch', async url => new Response(await readJpFixture(url)))
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  const native = new ExCharacterMaterials()
  t.after(() => native.dispose())
  for (const group of ['chinatsu', 'hasumi', 'suzumi', 'wakamo', 'yuuka']) {
    const face = new MeshBasicMaterial({ name: group + '_original_face', map: new Texture() })
    await native.prepare(face)
    assert.equal(native.get(face)?.name, 'MX/C-Face/' + face.name)
    assert.equal(native.get(face).uniforms._MainTex.value.minFilter, LinearFilter)
    assert.equal(native.get(face).uniforms._MainTex.value.generateMipmaps, false)
  }
  const brow = new MeshBasicMaterial({ name: 'aru_original_eyebrow' })
  await native.prepare(brow)
  assert.equal(native.get(brow)?.name, 'MX/C-Eyebrow-OneColor/' + brow.name)
})

jpAssetTest('two JP materials with the same display name retain their respective bundle settings', async t => {
  t.mock.method(globalThis, 'fetch', async url => new Response(await readJpFixture(url)))
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  const native = new ExCharacterMaterials()
  t.after(() => native.dispose())
  t.mock.method(ImageLoader.prototype, 'loadAsync', async () => ({}))
  const grenadeMaterials = [
    ['CAB-d5738c7b4926a6bf1908af18e86df50a', '-3060585122741930644', 'MX/C-General/Single'],
    ['CAB-87c462752ef198094443d38408e2fc41', '-7647146160559006030', 'MX/C-Weapon'],
  ]
  for (const [cab, pid, family] of grenadeMaterials) {
    const model = new MeshBasicMaterial({ name: 'Common_HandGrenades', map: new Texture() })
    model.userData.jpMaterial = [cab, pid]
    await native.prepare(model)
    assert.equal(native.get(model)?.name, family + '/' + model.name)
    const texture = native.get(model).uniforms._MainTex.value
    if (family === 'MX/C-General/Single') {
      assert.equal(texture.minFilter, NearestMipmapNearestFilter)
      assert.equal(texture.mipmaps.length, 5)
    }
  }
})

jpAssetTest('borrowed mouth tiles preserve Makoto’s expression when her atlas has no matching tile', async t => {
  t.mock.method(globalThis, 'fetch', async url => new Response(await readJpFixture(url)))
  t.mock.method(TextureLoader.prototype, 'loadAsync', async () => new Texture())
  const native = new ExCharacterMaterials()
  t.after(() => native.dispose())
  const face = new MeshBasicMaterial({ name: 'CH0079_EyeMouth', map: new Texture() })
  await native.prepare(face)
  const uv = native.get(face).uniforms._MouthTileTex_ST.value
  const rest = uv.toArray()
  native.setMouthTile(-203)
  assert.deepEqual(uv.toArray(), [-1, 1, 1, 0.5])
  for (const tile of [704, 102, null]) {
    native.setMouthTile(tile)
    assert.deepEqual(uv.toArray(), rest)
  }
})

test('borrowed EX actor properties reach secondary body and hair materials without tinting props or weapons', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(['void main() {}', 'void main() {}']))
  const actor = new ExCharacterMaterials()
  t.after(() => actor.dispose())
  const make = async (name, family) => {
    const token = await actor.prepareVariant({
      name,
      family,
      shader: 'test-actor-tint',
      state: {},
      values: { _Tint: [1, 1, 1, 1] },
      maps: {},
    })
    return actor.get(token).uniforms._Tint.value
  }
  const body = await make('CH0334_Body', 'MX/C-General/Layer4')
  const arms = await make('CH0334_Body_Arms', 'MX/C-General/Single')
  const frill = await make('CH0230_Frill', 'MX/C-Simple-Transparent')
  const hairAlpha = await make('CH0281_Alpha', 'MX/C-Hair-Transparent')
  const prop = await make('CH0327_Prop02', 'MX/C-General/Single')
  const weapon = await make('CH0334_Weapon01', 'MX/C-Weapon')
  const halo = await make('CH0334_Halo', 'MX/C-Halo/UnlitTextured')

  // Borrowed EX targeting CH0327 body/hair should tint secondary body & hair materials too.
  actor.setActorProperties([
    { target: 'ch0327_body', property: '_Tint', channel: 0, value: [0.32] },
    { target: 'ch0327_hair', property: '_Tint', channel: 0, value: [0.45] },
  ])
  assert.equal(body.x, 0.32)
  assert.equal(arms.x, 0.32)
  assert.equal(frill.x, 0.32)
  assert.equal(hairAlpha.x, 0.45)
  assert.equal(prop.x, 1)
  assert.equal(weapon.x, 1)
  assert.equal(halo.x, 1)

  // Native EX targeting an exact actor material keeps exact targeting without spilling to siblings.
  actor.setActorProperties([
    { target: 'ch0334_body', property: '_Tint', channel: 0, value: [0.5] },
  ])
  assert.equal(body.x, 0.5)
  assert.equal(arms.x, 1)
  assert.equal(frill.x, 1)
  assert.equal(hairAlpha.x, 1)

  actor.setActorProperties([])
  assert.equal(body.x, 1)
})
