import test from 'node:test'
import assert from 'node:assert/strict'
import { StoryEffects } from '../src/engine/StoryEffects.ts'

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
