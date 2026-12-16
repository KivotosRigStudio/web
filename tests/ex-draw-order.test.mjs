import test from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, BoxGeometry, PerspectiveCamera, Vector4 } from 'three'
import { ExDrawOrder, ExOpaqueDrawOrder, compareExTransparent, exEffectRenderOrder } from '../src/engine/ExDrawOrder.ts'

test('coincident particle layers keep their authored order even for large distance biases', () => {
  const key = (order, fudge) => exEffectRenderOrder(3000, order, fudge, true)
  assert.ok(key(0, -40000) < key(1, 100000000))
  assert.ok(key(1, 20000) < key(1, 10000))
  assert.equal(key(0, 220), -220)
  assert.equal(exEffectRenderOrder(2000, 1, -40000, true), exEffectRenderOrder(2000, 1, -40000, false))
})

test('measured transparent order occupies the original depth slots through forward and backward seeks', () => {
  const camera = new PerspectiveCamera(45, 1, .1, 50)
  const meshes = [-9, -5, -2, -7].map(z => {
    const mesh = new Mesh(new BoxGeometry())
    mesh.position.z = z
    mesh.updateMatrixWorld()
    return mesh
  })
  const rows = meshes.map(object => ({
    object, id: object.id, groupOrder: 0, renderOrder: 100,
    z: new Vector4(0, 0, object.position.z, 1).applyMatrix4(camera.projectionMatrix).z,
  }))
  const order = () => [...rows].sort(compareExTransparent).map(r => meshes.indexOf(r.object))
  const source = [[[2, 2, 1, 0], [7], [9, 1, 2, 0]]]
  const playback = new ExDrawOrder()
  assert.deepEqual(order(), [0, 3, 1, 2])
  playback.apply(source, 9, camera, meshes)
  assert.deepEqual(order(), [1, 3, 2, 0])
  playback.apply(source, 3, camera, meshes)
  assert.deepEqual(order(), [2, 3, 1, 0])
  rows[3].renderOrder = 99
  assert.deepEqual(order(), [3, 2, 1, 0])
  rows[3].renderOrder = 100
  playback.apply(source, 8, camera, meshes)
  assert.deepEqual(order(), [0, 3, 1, 2])
  meshes[1].visible = false
  playback.apply(source, 3, camera, meshes)
  assert.deepEqual(order(), [2, 3, 1, 0])
  playback.clear()
  assert.deepEqual(order(), [0, 3, 1, 2])
})

test('native opaque pairs exchange their original slots only for the measured main-camera frames', () => {
  const first = new Mesh(), other = new Mesh(), last = new Mesh()
  first.name = 'blue'
  last.name = 'red'
  first.renderOrder = 100
  other.renderOrder = 50
  last.renderOrder = 10
  const order = new ExOpaqueDrawOrder()
  const meshes = [first, other, last]
  const priorities = () => meshes.map(mesh => mesh.renderOrder)
  order.bind([{ first: 'blue', last: 'red', start: 220, end: 260 }], meshes)
  order.apply(220, true)
  assert.deepEqual(priorities(), [10, 50, 100])
  order.apply(220, false)
  assert.deepEqual(priorities(), [100, 50, 10])
  order.apply(259, true)
  assert.deepEqual(priorities(), [10, 50, 100])
  order.apply(260, true)
  assert.deepEqual(priorities(), [100, 50, 10])
  order.apply(219, true)
  assert.deepEqual(priorities(), [100, 50, 10])
  last.visible = false
  order.apply(230, true)
  assert.deepEqual(priorities(), [100, 50, 10])
})
