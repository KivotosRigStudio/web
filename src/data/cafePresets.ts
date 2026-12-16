import { propModels } from './propModels'

export const mahjongCafeClip = 'Cafe_Mahjong'
export const bassCafeClip = 'Cafe_Bass'
export const guitarCafeClip = 'Cafe_Guitar'

const selections = [
  ['cafeMahjong', 'Kisaki', 'Cafe_Reaction', mahjongCafeClip],
  ['cafeKeyboard', 'Airi (Band)', 'NonWeapon_Keyboard'],
  ['cafeDrums', 'Natsu (Band) (No Weapon)', 'Drum'],
  ['cafeBass', 'Kazusa (Band)', 'NonWeapon_Bass', bassCafeClip],
  ['cafeGuitar', 'Yoshimi (Band)', 'NonWeapon_Guitar', guitarCafeClip],
] as const

// Use reviewed furniture + clip pairs, not every model tagged "furniture".
export const cafePresets = selections.flatMap(([label, donor, source, clip = source]) =>
  propModels.some((prop) => prop.id === donor && prop.clip === source && prop.categories.includes('furniture'))
    ? [{ label, donor, clip }]
    : [],
)
