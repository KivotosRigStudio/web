import test from 'node:test'
import assert from 'node:assert/strict'
import { cafePresets, mahjongCafeClip, bassCafeClip, guitarCafeClip } from '../src/data/cafePresets.ts'
import { propModels } from '../src/data/propModels.ts'

test('café presets preserve verified donor and animation pairs', () => {
  assert.equal(cafePresets.length, 5)
  assert.equal(new Set(cafePresets.map((preset) => preset.label)).size, cafePresets.length)
  const cafeVariants = {
    [mahjongCafeClip]: 'Cafe_Reaction',
    [bassCafeClip]: 'NonWeapon_Bass',
    [guitarCafeClip]: 'NonWeapon_Guitar',
  }
  for (const preset of cafePresets)
    assert.ok(propModels.some((prop) => prop.id === preset.donor && prop.clip === (cafeVariants[preset.clip] ?? preset.clip)
      && prop.categories.includes('furniture')))
  assert.ok(cafePresets.some(({ donor, clip }) => donor === 'Kisaki' && clip === mahjongCafeClip))
})

test('a missing café clip never silently changes to an idle clip', async () => {
  const { useStudioStore } = await import('../src/store/useStudioStore.ts')
  const studio = useStudioStore.getState()
  studio.updateSlot(studio.activeId, { clip: 'NonWeapon_Keyboard', cafeClip: 'NonWeapon_Keyboard' })
  studio.updateRuntime(studio.activeId, {
    status: 'ready', clips: [{ name: 'Cafe_Reaction', duration: 1, category: 'cafe' }],
  })
  assert.equal(useStudioStore.getState().slots.find((slot) => slot.id === studio.activeId)?.clip, 'NonWeapon_Keyboard')
  studio.setClip('Cafe_Reaction')
  assert.equal(useStudioStore.getState().slots.find((slot) => slot.id === studio.activeId)?.cafeClip, undefined)
})

test('café prop visibility changes only the café clips', async () => {
  const { AnimationClip, NumberKeyframeTrack, VectorKeyframeTrack } = await import('three')
  const { cafeClips } = await import('../src/engine/CafeClips.ts')
  const table = { name: 'TableMesh', morphTargetInfluences: [1] }
  const amp = {}
  const tableTrack = new NumberKeyframeTrack('TableMesh.morphTargetInfluences', [0], [1])
  const ampTrack = new VectorKeyframeTrack('bone_Amp_Root.scale', [0], [0.001, 0.001, 0.001])
  const motionTrack = new VectorKeyframeTrack('bip001.position', [0], [0, 0, 0])
  const cutin = new AnimationClip('Exs_Cutin', 10, [tableTrack, motionTrack])
  cutin.userData = { hide: ['switch2'] }
  const bass = new AnimationClip('NonWeapon_Bass', 8, [ampTrack, motionTrack])
  const [mahjong, cafeBass] = cafeClips({
    animations: [cutin, bass],
    propMeshes: [table, amp],
    meshGroups: new Map([[table, 'CH139_Cutin_table'], [amp, 'Amp']]),
  })
  assert.equal(mahjong.name, mahjongCafeClip)
  assert.equal(mahjong.duration, 5.4)
  assert.deepEqual(mahjong.userData.show, ['CH139_Cutin_table'])
  assert.deepEqual([...mahjong.tracks.find(track => track.name === tableTrack.name).values], [0, 0])
  assert.equal(cafeBass.name, bassCafeClip)
  assert.deepEqual(cafeBass.tracks, [motionTrack])
  assert.deepEqual(cutin.tracks, [tableTrack, motionTrack])
  assert.deepEqual(cutin.userData, { hide: ['switch2'] })
  assert.deepEqual(bass.tracks, [ampTrack, motionTrack])
})
