import test from 'node:test'
import assert from 'node:assert/strict'
import { allowsAnime } from '../src/engine/anime/settings.ts'
import { AnimePreview } from '../src/engine/anime/AnimePreview.js'
import { Scene, PerspectiveCamera } from 'three'

const idle = { clip: 'Cafe_Reaction' }
test('daylight is opt-in for plain studio casts only, including in free camera mode', () => {
  assert.equal(allowsAnime([idle, idle]), true)
  for (const slot of [
    { jpEx: '10000' }, { jpStartup: 'loading' }, { exEffects: 'shot' }, { exCamera: 'shot' },
    { exBattle: 'battle' }, { clip: '10000_Exs1_Start' }, { clip: 'EX1_Cut_In' }, { clip: 'JP aru_original_ex1_cutin' }, { clip: 'ScCutScene_13000_01_Original' },
    { recast: { scene: 'scene/demo' } }, { recast: { scene: 'ex/demo', camera: undefined } },
    { recast: { background: {} } }, { recast: { exCopyOf: 1 } },
  ]) assert.equal(allowsAnime([idle, slot]), false, JSON.stringify(slot))
  assert.equal(allowsAnime([idle], 'joint'), false)
  assert.equal(allowsAnime([idle]), true)
})

test('an interrupted daylight pass restores the studio scene and renderer', () => {
  const preview = new AnimePreview(), actor = {}, scene = new Scene()
  const original = {width: 320, height: 240}
  let target = original, scissor = true, restored = false
  const renderer = {
    getRenderTarget: () => target, setRenderTarget: v => { target = v },
    getScissorTest: () => scissor, setScissorTest: v => { scissor = v },
  }
  preview.actors.set(actor, {
    parts: [], dispose() {},
    apply(r, camera, size, stage, undo) {
      undo.push(() => { restored = true })
      r.setRenderTarget(preview.target)
      r.setScissorTest(false)
      throw Error('interrupted')
    }
  })
  assert.throws(() => preview.render(renderer, scene, new PerspectiveCamera(), [actor], {}), /interrupted/)
  assert.equal(target, original)
  assert.equal(scissor, true)
  assert.equal(restored, true)
  preview.dispose()
  assert.equal(preview.actors.size, 0)
})
