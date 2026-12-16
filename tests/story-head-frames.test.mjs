import test from 'node:test'
import assert from 'node:assert/strict'
import { storyModels } from '../src/data/storyModels.ts'
import { storyHeadFrames, studentIconHeadFrames } from '../src/data/storyHeadFrames.ts'

test('every story actor has a bounded face or helmet landmark', () => {
  assert.deepEqual(Object.keys(storyHeadFrames).sort(), storyModels.map(model => model.id.slice(4)).sort())
  for (const [x, y, scale] of [...Object.values(storyHeadFrames), ...Object.values(studentIconHeadFrames)]) {
    assert.ok(x > 0 && x < 1)
    assert.ok(y > 0 && y < 1)
    assert.ok(scale >= 1 && scale <= 4)
  }
})
