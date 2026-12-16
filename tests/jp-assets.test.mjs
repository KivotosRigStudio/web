import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeGeometryPath } from '../src/engine/NativeExGeometry.ts'
import { jpAssetDirectories } from '../src/services/jpAssets.ts'

test('EX assets can share an external or same-origin versioned release directory', () => {
  for (const root of ['https://assets.example.net/releases/v1', '/asset-repo/v1', './published/v1']) {
    for (const suffix of ['', '/', '//']) {
      assert.deepEqual(jpAssetDirectories('/kivotos-rig-studio/', root + suffix, undefined, true), {
        camera: root + '/ex-camera/',
        motions: root + '/jp-ex/',
        actors: root + '/jp-actors/',
      })
    }
  }
})

test('local and Pages EX directories retain the existing optional actor behavior', () => {
  for (const root of ['./', '/', '/kivotos-rig-studio/']) {
    const assets = { camera: root + 'ex-camera/', motions: root + 'jp-ex/', actors: undefined }
    assert.deepEqual(jpAssetDirectories(root), assets)
    assert.deepEqual(jpAssetDirectories(root, '', '', true), { ...assets, actors: root + 'jp-actors/' })
    assert.deepEqual(jpAssetDirectories(root, undefined, 'https://actors.example.com/v1'), {
      ...assets, actors: 'https://actors.example.com/v1/',
    })
  }
  assert.equal(jpAssetDirectories('./', '/asset-repo/v1', '/models/v2/').actors, '/models/v2/')
})

test('only published top-level EX geometry is routed to the shard for its final hash', () => {
  const file = 'halo-16005-jp-20060-1-1764485dff271844.fx.gz'
  assert.equal(nativeGeometryPath(file, true), 'chunks/17/' + file)
  assert.equal(nativeGeometryPath(file, false), file)
  for (const path of ['nested/' + file, 'chunks/17/' + file, '10000-order-a1.json', 'custom.fx.gz']) {
    assert.equal(nativeGeometryPath(path, true), path)
  }
})
