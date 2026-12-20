import test from 'node:test'
import assert from 'node:assert/strict'
import { StoryEffects } from '../src/engine/StoryEffects.ts'

test('local lights use source power and preserve animated spot cones after a reverse seek', () => {
  const lights = Array.from({ length: 9 }, (_, i) => ({
    sun: false, active: [[0, 3]], samples: new Float32Array([i, 0, 0, 1, 1, 1, 13 + i, 2]),
  }))
  lights[8].cone = new Float32Array([0, 0, 1, 60, 30, 0, -1, 0, 90, 60, 0, 0, -1, 30, 10])
  const fx = new StoryEffects({ data: { lights }, floats: value => value }, undefined, [])
  fx.update(2)
  const spot = fx.group.children.find(o => o.isSpotLight)
  assert.deepEqual(spot.target.position.toArray(), [8, 0, -1])
  assert.equal(fx.group.children.filter(o => o.isPointLight).length, 7)
  assert.ok(!fx.group.children.some(o => o.isPointLight && o.position.x === 0))
  fx.update(0)
  assert.deepEqual(spot.target.position.toArray(), [8, 0, 1])
  assert.equal(spot.angle, Math.PI / 6)
  assert.equal(spot.penumbra, .5)
  fx.dispose()
})

test('directional shadow strength follows the active lamp and can be disabled independently', () => {
  const primary = { sun: true, active: [[0, 2]], samples: new Float32Array([0, 1, 0, 1, 1, 1, 3, 0]),
    shadow: new Float32Array([.75, .5, .25, 0, .5, .25, 0, .5, .25]) }
  const legacy = { sun: true, active: [[0, 3]], samples: new Float32Array([1, 1, 0, 1, 1, 1, 1, 0]) }
  const fx = new StoryEffects({ data: { lights: [legacy, primary] }, floats: value => value }, undefined, [])
  fx.update(1)
  assert.ok(fx.sun.intensity > 0 && !fx.sun.castShadow)
  fx.update(2)
  assert.ok(fx.sun.castShadow)
  assert.equal(fx.sun.shadow.intensity, 1)
  fx.update(0)
  assert.equal(fx.sun.shadow.intensity, .75)
  assert.equal(fx.sun.shadow.bias, -.5 / 1024)
  assert.equal(fx.sun.shadow.normalBias, 1.5 / 1024)
  fx.update(3)
  assert.ok(!fx.sun.castShadow)
  fx.dispose()
})

test('overlapping suns compare source power before applying the display limit', () => {
  const lights = [5, 3].map((power, index) => ({
    sun: true, active: [[0, index ? 4 : 2]],
    samples: new Float32Array([0, 1, 0, 1 - index, index, 0, power, 0]),
  }))
  const fx = new StoryEffects({ data: { lights }, floats: value => value }, undefined, [])
  fx.update(1)
  assert.equal(fx.sun.color.r, 1)
  assert.equal(fx.sun.intensity, 4)
  fx.update(3)
  assert.equal(fx.sun.color.g, 1)
  fx.update(4)
  assert.equal(fx.sun.intensity, 0)
  fx.dispose()
})

test('particle diameter follows the current renderer viewport', () => {
  const samples = new Float32Array([1, 0, 0, 0, 1, 0, 1, 1, 1, 1])
  const fx = new StoryEffects({ data: { particles: [{ file: 'soft', samples }] }, floats: value => value }, undefined, [])
  fx.update(1)
  const points = fx.group.children[0]
  points.onBeforeRender({ getCurrentViewport: v => v.set(0, 0, 640, 360) })
  assert.equal(points.material.uniforms.height.value, 360)
  fx.update(0)
  assert.equal(points.visible, false)
  fx.dispose()
})
