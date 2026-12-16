import { AnimationClip, NumberKeyframeTrack } from 'three'
import { bassCafeClip, guitarCafeClip, mahjongCafeClip } from '../data/cafePresets'
import type { StudioModel } from './ModelLoader'

export function cafeClips(model: StudioModel): AnimationClip[] {
  const result: AnimationClip[] = []
  const source = model.animations.find((clip) => clip.name === 'Exs_Cutin')
  const table = model.propMeshes.filter((mesh) =>
    mesh.morphTargetInfluences?.length === 1 && model.meshGroups.get(mesh) === 'CH139_Cutin_table',
  )
  if (source && source.duration >= 5.4 && table.length) {
    // Keep the seated part of the motion. The cut-in masks the table with its
    // collapse morph and scales the table down when the shot ends.
    const duration = 5.4
    const tableTracks = table.map((mesh) =>
      new NumberKeyframeTrack(mesh.name + '.morphTargetInfluences', [0, duration], [0, 0]),
    )
    const names = new Set(tableTracks.map((track) => track.name))
    const clip = new AnimationClip(mahjongCafeClip, duration, [
      ...source.tracks.filter((track) => !names.has(track.name)),
      ...tableTracks,
    ], source.blendMode)
    clip.userData = { ...source.userData, show: ['CH139_Cutin_table'] }
    result.push(clip)
  }

  // Solo instrument clips shrink the amp to near zero. The café variants
  // keep that prop at its model's standing position for the whole preview.
  const ampClips = [
    { name: bassCafeClip, source: 'NonWeapon_Bass', mesh: 'Amp' },
    { name: guitarCafeClip, source: 'NonWeapon_Guitar', mesh: 'CH0220_Amp' },
  ]
  for (const preset of ampClips) {
    const clip = model.animations.find((item) => item.name === preset.source)
    if (!clip || !model.propMeshes.some((mesh) => model.meshGroups.get(mesh) === preset.mesh)) continue
    const keep = clip.tracks.filter((track) => !/^bone_Amp_(Root|01|02)\./i.test(track.name))
    const cafe = new AnimationClip(preset.name, clip.duration, keep, clip.blendMode)
    cafe.userData = clip.userData
    result.push(cafe)
  }
  return result
}
