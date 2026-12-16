import { exDonors } from '../../engine/jpRoster'
import { localized as l, type Language, type Localized } from '../../i18n/types'

// The older EX shots use the student ID alone, newer ones use an asset
// hash or a numbered suffix. Only the roster knows the actual phase index.
export const exPhase = new Map(exDonors.flatMap(donor => donor.cutins.map((cut, i) =>
  ['ex/' + cut.shot.id, i + 1] as const)))

const words: Record<string, Localized> = {
  ally: l('我方', '味方', '아군', 'Ally'),
  boss: l('首领', 'ボス', '보스', 'Boss'),
  enemy: l('对手', '相手', '상대', 'Opponent'),
  draw: l('平局', 'あいこ', '무승부', 'Draw'),
  attack: l('出招', '攻撃', '공격', 'Attack'),
  normal: l('普通', '通常', '일반', 'Normal'),
  special: l('特殊', '特殊', '특수', 'Special'),
  stun: l('眩晕', '気絶', '기절', 'Stun'),
  hit: l('受击', '被弾', '피격', 'Hit'),
  clear: l('过关', 'クリア', '클리어', 'Clear'),
  idle: l('待机', '待機', '대기', 'Idle'),
  victory: l('胜利', '勝利', '승리', 'Victory'),
  defeat: l('落败', '敗北', '패배', 'Defeat'),
  intro: l('开场', '開始', '시작', 'Intro'),
  outro: l('结束', '終了', '종료', 'Outro'),
  start: l('开始', '開始', '시작', 'Start'),
  end: l('结束', '終了', '종료', 'End'),
  ing: l('持续', '継続', '진행', 'Loop'),
  door: l('门前', 'ドア', '문 앞', 'Door'),
  table: l('桌边', 'テーブル', '탁자', 'Table'),
  move: l('移动', '移動', '이동', 'Move'),
  jump: l('跳跃', 'ジャンプ', '점프', 'Jump'),
  walk: l('行走', '歩き', '걷기', 'Walk'),
  run: l('奔跑', '走り', '달리기', 'Run'),
  reaction: l('反应', 'リアクション', '반응', 'Reaction'),
  cafe: l('咖啡厅', 'カフェ', '카페', 'Cafe'),
  exs: l('技能', 'スキル', '스킬', 'Skill'),
  cutin: l('特写', 'カットイン', '컷인', 'Cut-in'),
  riding: l('乘坐', '搭乗', '탑승', 'Ride'),
  formation: l('编队', '編成', '편성', 'Formation'),
  pickup: l('提起', 'つまむ', '들기', 'Lift'),
  tactical: l('战术', '戦術', '전술', 'Tactical'),
  panic: l('慌张', 'パニック', '당황', 'Panic'),
  retreat: l('撤退', '撤退', '퇴각', 'Retreat'),
  delay: l('准备', '準備', '준비', 'Ready'),
}

export function actionLabel(name: string, lang: Language) {
  const short = name
    .replace(/^Minigame_858_Animation_/i, '').replace(/^Enemy_BOSS_/i, 'Boss_').replace(/^Enemy_Normal_/i, 'Enemy_')
    .replace(/^.*_Victory_(Start|End)_Interaction/i, 'Victory_$1').replace(/^CH\d+_Carrier_Lobby_/i, '')
    .replace(/^(?:CH|NP)\d+_/i, '').replace(/_Original_/i, '_')
    .replace(/^(?:UnderCover|Field)_(?:Player|NPC|Enemy)_/i, '').replace(/_NonWeapon_/i, '_')
  const title = short.split('_').filter(Boolean).map(token => words[token.toLowerCase()]?.[lang] ?? token)
  return title.join(' ') || name
}
