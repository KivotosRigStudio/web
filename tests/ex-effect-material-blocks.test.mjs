import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector4 } from 'three'
import { ExEffectMaterialBlocks } from '../src/engine/ExEffectMaterialBlocks.ts'

test('native per-renderer material overrides hold, reset and seek independently', () => {
  const player = new ExEffectMaterialBlocks()
  const color = new Vector4(2, 2, 2, 1)
  const uniforms = { _Color: { value: color }, _Power: { value: 3 } }
  const other = { _Power: { value: 7 } }
  player.bind({ _Color: [[2, 1, 0, 1, 1], [8]], _Power: [[0, 0], [3, 2], [6]] }, uniforms)
  player.bind({ _Power: [[4, 9], [7]] }, other)
  for (const [frame, rgb, first, second] of [
    [7, [1, 0, 1, 1], 3, 7], [1, [2, 2, 2, 1], 0, 7],
    [4, [1, 0, 1, 1], 2, 9], [8, [2, 2, 2, 1], 3, 7],
  ]) {
    player.sample(frame)
    assert.equal(uniforms._Color.value, color)
    assert.deepEqual(color.toArray(), rgb)
    assert.deepEqual([uniforms._Power.value, other._Power.value], [first, second])
  }
  player.clear()
  player.sample(4)
  assert.deepEqual(color.toArray(), [2, 2, 2, 1])
  assert.equal(other._Power.value, 7)
})
