import type { Language } from './types'
import { studioMessages } from './studio'
import type { NativeScope } from '../services/nativeActuation'

const strings = {
  zh: ['仅道具 / 特效', '仅外观细节', '此片段只驱动道具或特效，可能附带表情；角色身体不会随之运动。', '此片段只驱动发丝、衣饰或眼部等细节，没有躯干和四肢动作。'],
  en: ['Props / effects only', 'Appearance details only', 'This clip only drives props or effects and may include expressions. The character’s body does not move.', 'Only hair, clothing or eye details are animated; the torso and limbs have no motion.'],
  ja: ['小物・エフェクトのみ', '外見の細部のみ', '小物やエフェクト用のクリップです。表情を含む場合がありますが、身体は動きません。', '髪、衣装、目などの細部のみが対象です。胴体や手足の動きはありません。'],
  ko: ['소품 / 효과 전용', '외형 세부 전용', '소품이나 효과, 경우에 따라 표정만 움직입니다. 캐릭터의 몸은 움직이지 않습니다.', '머리카락, 의상, 눈 등 세부 요소만 움직이며 몸통과 팔다리 동작은 없습니다.'],
}
export function motionLabel(lang: Language, scope: NativeScope, hint = false) {
  return strings[lang][(scope === 'parts' ? 0 : 1) + (hint ? 2 : 0)]
}
export function hideNonBodyLabel(lang: Language) { return studioMessages.bodyClipsOnly[lang] }
