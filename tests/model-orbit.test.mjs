import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { ModelOrbitControls } from '../src/engine/ModelOrbitControls.ts'

for (const direction of [-1, 1]) {
  test('continuous vertical orbit with damping, direction ' + direction, () => {
    const camera = new PerspectiveCamera()
    camera.position.set(0, 1, 4)
    const orbit = new ModelOrbitControls(camera)
    orbit.target.set(0, 1, 0)
    orbit.enableDamping = true
    orbit.dampingFactor = .09
    orbit.update()
    const initial = camera.quaternion.clone()
    let low = Infinity, high = -Infinity
    for (let i = 0; i < 320; i++) {
      const prev = camera.quaternion.clone()
      if (i < 120) orbit._rotateUp(direction * Math.PI / 60)
      orbit.update()
      assert.ok(camera.quaternion.angleTo(prev) < .06)
      assert.ok(Math.abs(camera.position.distanceTo(orbit.target) - 4) < 1e-6)
      low = Math.min(low, camera.position.y)
      high = Math.max(high, camera.position.y)
    }
    assert.ok(low < -2.99 && high > 4.99)
    assert.ok(camera.quaternion.angleTo(initial) < .0001)
    orbit._rotateUp(Math.PI)
    for (let i=0;i<160;i++) orbit.update()
    assert.equal(camera.up.y, -1)
    orbit.resetPitch()
    assert.equal(camera.up.y, 1)
  })
}
