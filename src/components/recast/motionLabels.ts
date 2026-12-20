import { directorTitle } from '../../story/cinemaNames'
import { exDonors } from '../../engine/jpRoster'
import { localized as l, type Language, type Localized } from '../../i18n/types'

// The older EX shots use the student ID alone, newer ones use an asset
// hash or a numbered suffix. Only the roster knows the actual phase index.
export const exPhase = new Map(exDonors.flatMap(donor => donor.cutins.map((cut, i) =>
  ['ex/' + cut.shot.id, i + 1] as const)))

const words: Record<string, Localized> = {
  lineup: l('自由同台', '自由共演', '자유 합동', 'Custom lineup'),
  ensemble: l('多人结算', '合同勝利', '합동 승리', 'Group victory'),
  interactionobject: l('互动道具', 'インタラクト対象', '상호작용 소품', 'Interactive prop'),
  piano: l('钢琴', 'ピアノ', '피아노', 'Piano'),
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
  op: l('开场', '開始', '시작', 'Opening'),
  ed: l('收尾', '終了', '종료', 'Ending'),
  phasechange: l('阶段切换', 'フェーズ移行', '페이즈 전환', 'Phase change'),
  phasetransition: l('阶段过渡', 'フェーズ移行', '페이즈 전환', 'Phase transition'),
  '3phasechange': l('第三阶段切换', '第3フェーズ移行', '3페이즈 전환', 'Phase 3 transition'),
  battleready: l('战斗准备', '戦闘準備', '전투 준비', 'Battle ready'),
  finishready: l('结束准备', '終了準備', '종료 준비', 'Finish ready'),
  epilogue: l('尾声', 'エピローグ', '에필로그', 'Epilogue'),
  appear: l('登场', '登場', '등장', 'Entrance'),
  twinstrain: l('海兰德列车 · 光＆望', 'ハイランダー列車・ヒカリ＆ノゾミ', '하이랜더 열차 · 히카리와 노조미', 'Highlander train · Hikari & Nozomi'),
  highlander: l('海兰德', 'ハイランダー', '하이랜더', 'Highlander'),
  rabbitofcaerbannog: l('卡班诺格之兔', 'カルバノグの兎', '카르바노그의 토끼', 'Rabbit of Caerbannog'),
  part2: l('第二章', '第2章', '제2장', 'Part 2'),
  squad: l('小队', '小隊', '소대', 'Squad'),
  kaitenranger: l('寿司战队', 'カイテンジャー', '카이텐저', 'Kaiten Rangers'),
  kaiserpmc: l('凯撒 PMC', 'カイザーPMC', '카이저 PMC', 'Kaiser PMC'),
  riding: l('乘坐', '搭乗', '탑승', 'Ride'),
  formation: l('编队', '編成', '편성', 'Formation'),
  pickup: l('提起', 'つまむ', '들기', 'Lift'),
  tactical: l('战术', '戦術', '전술', 'Tactical'),
  panic: l('慌张', 'パニック', '당황', 'Panic'),
  retreat: l('撤退', '撤退', '퇴각', 'Retreat'),
  delay: l('准备', '準備', '준비', 'Ready'),
}

const zhActions: Record<string, string> = {
  kneel:'蹲姿', stand:'站姿', reload:'换弹', callsign:'呼叫', random:'随机', death:'倒下', dying:'濒危',
  destroy:'损毁', destory:'损毁', destroyed:'被击毁', damaged:'受损', groggy:'眩晕', retire:'退场', exit:'离场',
  interaction:'互动', stretching:'伸展', sit:'坐下', shy:'害羞', lie:'躺下', smile:'微笑', blink:'眨眼',
  talking:'交谈', study:'学习', cheerup:'加油', reward:'领奖', search:'搜寻', contact:'联络', throw:'投掷',
  appearance:'登场', spawn:'出场', respawn:'重新出场', ready:'准备', finish:'结束', formrelease:'解除形态',
  public:'基本技能', publlic:'基本技能', ex:'EX 技能', ridingex:'乘车技能', ridingpublic:'乘车基本技能',
  nonweapon:'徒手', weapon:'持枪', rootmotion:'位移', common:'通用', field:'场地', undercover:'潜入',
  tankracing:'坦克竞速', fever:'狂热', drift:'漂移', left:'左', right:'右', hurt:'受击', shot:'射击',
  longattack:'远程攻击', attackt:'攻击', rhythm:'节奏', minigame:'小游戏', tank:'坦克', meca:'机械',
  crocodile:'鳄鱼', vendingmachine:'自动售货机', item:'道具', cabinet:'柜子', keyboard:'键盘', drum:'鼓',
  bass:'贝斯', mike:'麦克风', walkitalkie:'对讲机', drone:'无人机', signal:'信号', shuriken:'手里剑',
  shibainu:'柴犬', ar:'突击步枪', smg:'冲锋枪', mg:'机枪', hmg:'重机枪', hg:'手枪', sr:'狙击枪',
  sg:'霰弹枪', gl:'榴弹发射器', rl:'火箭筒', droid:'机器人', soldier:'士兵', helmet:'头盔',
  skill:'技能', frag:'碎片', recorded:'录制动作', mesh:'网格动作', take:'动作片段', gearpublic:'装备技能',
  tsainteraction:'载具互动', beachchair:'沙滩椅', ani:'动作', desserttable:'甜品桌', laydown:'倒地',
  fuuka:'枫香', juricutin:'朱里特写', bgnpc:'场地角色', sportsfesta:'运动会', flag:'挥旗', riosbot:'莉央的机器人',
  arona:'阿罗娜', plana:'普拉娜', aropla:'双人', cacha:'招募', gacha:'招募', anim:'动作', motion:'动作',
  vitaldeathgroggy:'眩晕倒地', fx:'特效', monkeybomb:'猿猴炸弹', passive:'被动技能', projectile:'投射物',
  street:'街区', indoor:'室内', outdoor:'室外', insane:'高难度', chain:'连锁', hovercraft:'气垫船', swimsuit:'泳装',
  kuro:'黑', shiro:'白', goz:'戈兹', wakamo:'若藻', guest:'访客', monkey:'猿猴', red:'红', black:'黑', pink:'粉', green:'绿', yellow:'黄',
}

const enemyNames:Record<string,string> = {
  EN0001:'红色面具', EN0002:'白子（恐怖）', EN0003:'寿司战队', EN0006:'黑影', EN0007:'格武拉',
  EN0010:'空中战舰', EN0015:'玛尔扈特', EN0020:'神名十文字', EN0021:'千年小队', EN0023:'猿猴',
}

function chineseAction(name: string) {
  const short = name.replace(/^Timeline_/i, '').replace(/^(EN\d+)_/i, (s,id)=>enemyNames[id] ? enemyNames[id]+'_' : s)
    .replace(/^(?:JP )?(?:(?:CH|NP|SM|EN|BG)\d+_)+/i, '')
    .replace(/^.*?_(?=(?:Normal|Kneel|Stand|Vital|Move|Tactical|Cafe|Victory|TankRacing|Formation)_)/i, '')
    .replace(/^(?:Vital|Original)_/i, '').replace(/Root_Motion/i, 'RootMotion')
    .replace(/(Boss|Drift|Move)(?=[A-Z])/g, '$1_')
  const tokens = short.split(/[ _]/).filter(Boolean)
  const result = tokens.map(token => {
    const [, word, number] = /^(.*?)(\d*)$/.exec(token)!
    const key = word.toLowerCase()
    const title = zhActions[key] ?? words[key]?.zh
    if (title) return title + (number ? ' ' + number : '')
    if (/^(?:CH|NP|SM|EN|BG|Original|TBG|JP)$/i.test(word)) return ''
    return token
  })
  return result.filter(Boolean).join(' ')
}

export function actionLabel(name: string, lang: Language) {
  const short = name
    .replace(/(?:Timeline_)?TwinsTurret_highlander_MG_/i, 'twinstrain_')
    .replace(/^Minigame_858_Animation_/i, '').replace(/^Enemy_BOSS_/i, 'Boss_').replace(/^Enemy_Normal_/i, 'Enemy_')
    .replace(/^Victory_Interaction_Ensemble$/i, 'Ensemble')
    .replace(/^.*_Victory_(Start|End)_Interaction/i, 'Victory_$1').replace(/^CH\d+_Carrier_Lobby_/i, '')
    .replace(/^(?:CH|NP)\d+_/i, '').replace(/_Original_/i, '_')
    .replace(/^(?:UnderCover|Field)_(?:Player|NPC|Enemy)_/i, '').replace(/_NonWeapon_/i, '_')
  const director = import.meta.env?.LOCAL_PLAYER && directorTitle(name,lang)
  if (director) return director
  if (import.meta.env?.LOCAL_PLAYER && lang === 'zh') {
    if (/^story\/highlander-/i.test(name)) return /phasechange/i.test(name) ? '海兰德 · 转阶段' : '海兰德 · 开场'
    if (/^(?:JP )?(?:ch\d+_.*)?exs?\d*_cutin(?:_\d+)?$/i.test(name))
      return '技能动作' + (name.match(/_(\d+)$/)?.[1] ? ' ' + name.split('_').at(-1) : '')
    return chineseAction(short) || name
  }
  const title = short.split('_').filter(Boolean).map(token => words[token.toLowerCase()]?.[lang] ?? token)
  return title.join(' ') || name
}
