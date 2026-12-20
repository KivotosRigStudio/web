import type { Slot } from '../../store/useStudioStore'

export const animeDefaults = {
  shade: 64,
  shine: 48,
  rim: 55,
  bangs: 54,
  sdf: 48,
  through: 45,
  eye: 55,
  gt: 75,
  exposure: 106,
}
export type AnimeLevels = Partial<typeof animeDefaults>

// Check the entire cast, independently of camera follow, effects and selection.
export function allowsAnime(slots: readonly Slot[], jointId?: string | null) {
  return (
    !jointId &&
    slots.every(
      (s) =>
        (!s.recast || (!!s.recast.nativeClip && !s.recast.storySource)) &&
        !s.jpEx &&
        !s.jpStartup &&
        !s.exCamera &&
        !s.exEffects &&
        !s.exBattle &&
        !/cut[_ ]?in|^(?:\d+_)?Exs?\d*(?:[_ ]|$)|^ScCutScene|^Story[_ ]/i.test(s.clip),
    )
  )
}
