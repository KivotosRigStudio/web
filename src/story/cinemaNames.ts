import { sceneInfo } from '../components/recast/sceneLabels'
import { localized as l, type Language, type Localized } from '../i18n/types'
import type { Entry } from '../../tools/rendering/storyStage'

// Stable tile order for the local 8 × 8 R98 contact sheet.
const titles:Record<number,Localized>={
  754116:l('日奈 · 第五区战斗收尾','ヒナ · 第5地区の戦闘終結','히나 · 제5구 전투 종료','Hina · District 5 finale'),
  759102:l('日奈与亚子 · 楼梯间','ヒナとアコ · 階段','히나와 아코 · 계단','Hina and Ako · Stairwell'),
  759115:l('圣娅 · 破墙突入','セイア · 壁を破って突入','세이아 · 벽을 뚫고 돌입','Seia · Through the wall'),
  759141:l('圣娅与尼禄 · 监控室','セイアとネル · 監視室','세이아와 네루 · 감시실','Seia and Neru · Surveillance room'),
  759191:l('圣娅 · 地下通道','セイア · 地下通路','세이아 · 지하 통로','Seia · Underground passage'),
  759224:l('街头封锁 · 路障与火光','道路封鎖 · バリケードと炎','도로 봉쇄 · 바리케이드와 불길','Street blockade · Barricades and flames'),
  759345:l('圣娅与堇 · 健身训练','セイアとスミレ · トレーニング','세이아와 스미레 · 운동','Seia and Sumire · Training'),
  759371:l('圣娅 · 校园偶遇','セイア · 校内での出会い','세이아 · 교내에서의 만남','Seia · Campus encounter'),
  759545:l('日奈 · 礼服谢幕','ヒナ · ドレスでカーテンコール','히나 · 드레스 커튼콜','Hina · Curtain call'),
  759608:l('日奈 · 林间钢琴','ヒナ · 森のピアノ','히나 · 숲속의 피아노','Hina · Piano in the woods'),
  759646:l('妮可 · 摩托车出发','ニコ · バイクで出発','니코 · 오토바이 출발','Niko · Motorcycle departure'),
  763144:l('霞与日奈 · 第八区战斗收尾','カスミとヒナ · 第8地区の戦闘終結','카스미와 히나 · 제8구 전투 종료','Kasumi and Hina · District 8 finale'),
  763176:l('濑名 · 第三区战斗收尾','セナ · 第3地区の戦闘終結','세나 · 제3구 전투 종료','Sena · District 3 finale'),
  763248:l('第六区 · 救援车驶离','第6地区 · 救急車の出発','제6구 · 구급차 출발','District 6 · Ambulance departure'),
  944928:l('猜拳 · 胜利','じゃんけん · 勝利','가위바위보 · 승리','Rock paper scissors · Win'),
  944989:l('猜拳 · 日间绝招二','じゃんけん · 昼の必殺技 2','가위바위보 · 낮 필살기 2','Rock paper scissors · Day special 2'),
  945060:l('猜拳 · 夜间绝招三','じゃんけん · 夜の必殺技 3','가위바위보 · 밤 필살기 3','Rock paper scissors · Night special 3'),
  945084:l('猜拳 · 日间绝招三','じゃんけん · 昼の必殺技 3','가위바위보 · 낮 필살기 3','Rock paper scissors · Day special 3'),
  945143:l('猜拳 · 夜间绝招二','じゃんけん · 夜の必殺技 2','가위바위보 · 밤 필살기 2','Rock paper scissors · Night special 2'),
  945272:l('猜拳 · 败北','じゃんけん · 敗北','가위바위보 · 패배','Rock paper scissors · Loss'),
  945314:l('猜拳 · 双方交锋三','じゃんけん · 対決 3','가위바위보 · 대결 3','Rock paper scissors · Duel 3'),
  945676:l('猜拳 · 平局','じゃんけん · あいこ','가위바위보 · 무승부','Rock paper scissors · Draw'),
  945692:l('猜拳 · 双方交锋二','じゃんけん · 対決 2','가위바위보 · 대결 2','Rock paper scissors · Duel 2'),
  1292190:l('空降行动 · 从天而降','空挺作戦 · 空からの降下','공수 작전 · 공중 강하','Airborne operation · Descent'),
  1313904:l('唯一的真相 2 · 星野与日奈','たった一つの真実 2 · ホシノとヒナ','단 하나의 진실 2 · 호시노와 히나','The only truth 2 · Hoshino and Hina'),
  1314001:l('显现','顕現','현현','Manifestation'),
  3084113:l('机械巨像 · 第三形态登场','機械の巨像 · 第三形態登場','기계 거상 · 제3형태 등장','Mechanical colossus · Form 3 entrance'),
  3084512:l('机械巨像 · 第二形态蓄力','機械の巨像 · 第二形態のチャージ','기계 거상 · 제2형태 충전','Mechanical colossus · Form 2 charge'),
  3084685:l('机械巨像 · 第三形态蓄力','機械の巨像 · 第三形態のチャージ','기계 거상 · 제3형태 충전','Mechanical colossus · Form 3 charge'),
  3086128:l('机械巨像 · 第一形态蓄力','機械の巨像 · 第一形態のチャージ','기계 거상 · 제1형태 충전','Mechanical colossus · Form 1 charge'),
  3086458:l('机械巨像 · 第一形态登场','機械の巨像 · 第一形態登場','기계 거상 · 제1형태 등장','Mechanical colossus · Form 1 entrance'),
  3087101:l('云上决战 · 终幕','雲上決戦 · 終幕','구름 위 결전 · 종막','Above the clouds · Finale'),
  3087156:l('云上决战 · 高难度终幕','雲上決戦 · 高難度終幕','구름 위 결전 · 고난도 종막','Above the clouds · Hard finale'),
  3087308:l('云上决战 · 转阶段','雲上決戦 · フェーズ移行','구름 위 결전 · 페이즈 전환','Above the clouds · Phase change'),
  3087467:l('云上决战 · 高难度转阶段','雲上決戦 · 高難度フェーズ移行','구름 위 결전 · 고난도 페이즈 전환','Above the clouds · Hard phase change'),
  3089402:l('暗廊中的猿猴 · 高难度开场','暗い廊下の猿 · 高難度開幕','어두운 복도의 원숭이 · 고난도 도입','Monkey in the dark corridor · Hard intro'),
  3089515:l('暗廊中的猿猴 · 开场','暗い廊下の猿 · 開幕','어두운 복도의 원숭이 · 도입','Monkey in the dark corridor · Intro'),
  5021682:l('若藻 · 装甲车出击','ワカモ · 装甲車出撃','와카모 · 장갑차 출격','Wakamo · Armored car sortie'),
  5021814:l('贝希摩斯 · 绿色巨兽','ベヒモス · 緑の巨獣','베히모스 · 녹색 거수','Behemoth · Green giant'),
  5021826:l('薄雾中的凯 · 登场','霧の中のカイ · 登場','안개 속 카이 · 등장','Kai in the mist · Entrance'),
  5021866:l('周防 · 迎战','スオウ · 迎撃','스오우 · 요격','Suou · Interception'),
  5021894:l('明美 · 烟尘中的登场','アケミ · 煙の中から登場','아케미 · 연기 속에서 등장','Akemi · Out of the dust'),
  5021945:l('拜金掮客 · 登场','金に目がない仲介人 · 登場','돈을 밝히는 중개인 · 등장','Money-hungry broker · Entrance'),
  5022124:l('红色面具 · 开场','赤い仮面 · 開幕','붉은 가면 · 도입','Red mask · Intro'),
  5022231:l('红色面具 · 剧情开场','赤い仮面 · ストーリー開幕','붉은 가면 · 스토리 도입','Red mask · Story intro'),
  5022348:l('星野与白子 · 恐怖降临','ホシノとシロコ · テラー降臨','호시노와 시로코 · 테러 강림','Hoshino and Shiroko · Terror arrives'),
  5022630:l('寿司战队 · 终幕','寿司戦隊 · 終幕','초밥 전대 · 종막','Sushi squad · Finale'),
  5023693:l('雷云中的高塔 · 第一幕','雷雲の塔 · 第一幕','뇌운 속의 탑 · 제1막','Tower in the storm · Act 1'),
  5023746:l('雷云中的高塔 · 第二幕','雷雲の塔 · 第二幕','뇌운 속의 탑 · 제2막','Tower in the storm · Act 2'),
  5023778:l('雷云中的高塔 · 第三幕','雷雲の塔 · 第三幕','뇌운 속의 탑 · 제3막','Tower in the storm · Act 3'),
  5023983:l('熔岩战场 · 战舰突入','溶岩の戦場 · 戦艦突入','용암 전장 · 전함 돌입','Lava battlefield · Battleship arrival'),
  5024187:l('熔岩战场 · 爆破','溶岩の戦場 · 爆破','용암 전장 · 폭파','Lava battlefield · Explosion'),
  5024439:l('熔岩战场 · 机甲登场','溶岩の戦場 · メカ登場','용암 전장 · 메카 등장','Lava battlefield · Mech entrance'),
  5024552:l('空中战舰 · 高难度开场','空中戦艦 · 高難度開幕','공중 전함 · 고난도 도입','Flying battleship · Hard intro'),
  5024691:l('空中战舰 · 开场','空中戦艦 · 開幕','공중 전함 · 도입','Flying battleship · Intro'),
  5024951:l('怪谈 · 人形纸偶','怪談 · 紙人形','괴담 · 종이 인형','Ghost story · Paper doll'),
  5025279:l('幽灵之王 · 登场','幽霊の王 · 登場','유령왕 · 등장','Ghost king · Entrance'),
  5026236:l('慈爱的怪盗 · 登场','慈愛の怪盗 · 登場','자애의 괴도 · 등장','Benevolent phantom thief · Entrance'),
  5026257:l('凯瑟 · 火神炮','カイザー · バルカン砲','카이저 · 발칸포','Kaiser · Vulcan cannon'),
  5026965:l('卡班诺格之兔 · 第二章开场','カルバノグの兎 · 第2章開幕','카르바노그의 토끼 · 2장 도입','Rabbit of Caerbannog · Chapter 2 intro'),
  5027062:l('海兰德 · 开场','ハイランダー · 開幕','하이랜더 · 도입','Highlander · Intro'),
  5027158:l('海兰德 · 转阶段','ハイランダー · フェーズ移行','하이랜더 · 페이즈 전환','Highlander · Phase change'),
  5027195:l('海兰德 · 凯撒部队转阶段','ハイランダー · カイザー部隊のフェーズ移行','하이랜더 · 카이저 부대 페이즈 전환','Highlander · Kaiser phase change'),
  5027579:l('时 · 机甲迎战','トキ · メカで迎撃','토키 · 메카 요격','Toki · Mech interception'),
}
const tiles=Object.keys(titles).map(Number)

const storyCuts:Record<number,Localized>={
  1294650:l('拉克希尔 · 街道开场','ラクシール · 街路の開幕','라크쉬르 · 거리 도입','Rakshir · Street intro'),
  1302496:l('激战 1 · 控制室','激戦 1 · 制御室','격전 1 · 제어실','Clash 1 · Control room'),
  1307462:l('激战 1 · 车站','激戦 1 · 駅','격전 1 · 역','Clash 1 · Station'),
  1312931:l('激战 2 · 列车','激戦 2 · 列車','격전 2 · 열차','Clash 2 · Train'),
  1313018:l('列车 · 原剪辑','列車 · オリジナルカット','열차 · 원본 컷','Train · Original cut'),
  1316402:l('终于抓住的衣角 · 和室对峙','ようやく掴んだ裾 · 和室での対峙','마침내 붙잡은 옷자락 · 다다미방 대치','At last within reach · Tatami room standoff'),
  1330517:l('终于抓住的衣角 · 异空间','ようやく掴んだ裾 · 異空間','마침내 붙잡은 옷자락 · 이공간','At last within reach · Other dimension'),
  1330602:l('异空间 · 转场与远景','異空間 · 転換と遠景','이공간 · 전환 및 원경','Other dimension · Transition and wide shot'),
  1330974:l('异空间 · 束缚与凝视','異空間 · 拘束と視線','이공간 · 구속과 응시','Other dimension · Restraint and stare'),
  1354316:l('钢铁大陆 · 柚子登场','鋼鉄大陸 · ユズ登場','강철대륙 · 유즈 등장','Steel continent · Yuzu arrives'),
  1354428:l('钢铁大陆 · 驾驶舱对决','鋼鉄大陸 · コックピット対決','강철대륙 · 조종석 대결','Steel continent · Cockpit showdown'),
}

// The motion catalog references the same directors by file name.
const directorIds:Record<string,number>={
  Zone05_Battle01_ED_01:754116, Cutin_833_Zone01_Field01_OP_01:759102, Cutin_843_UC_Stage09_Op_01:759115,
  Cutin_843_Zone03_Field01_Op_01:759141, Cutin_843_Zone02_Field01_Op_01:759191, Cutin_843_Zone06_Field01_OP_01:759224,
  Cutin_843_UC_Stage07_Op_01:759345, Cutin_843_Zone07_Field01_Op_01:759371, Cutin_833_Zone10_Field01_ED_01:759545,
  Cutin_833_Zone05_Field01_OP_01:759608, Cutin_Ex2_Zone02_Field_01:759646, Zone08_Battle01_ED_01:763144,
  Zone03_Battle01_ED_01:763176, Zone06_Battle01_ED_01:763248, ScCutScene_13000_04:1313904,
  EN0023_Monkey_Insane_OP:3089402, EN0023_Monkey_Original_OP:3089515, ArmoredCar_Wakamo_MG_OP:5021682,
  CH0213_Enemy_OP:5021826, CH0244_Enemy_OP:5021866, CH0265_Enemy_OP:5021894, CH0338_Enemy_OP:5021945,
  EN0002_Scenario01_OP:5022348, EN0003_ED:5022630, EN0010_Original_Insane_OP:5024552, EN0010_Original_OP:5024691,
  Haunted_King_OP:5025279, Kaito_Trinity_HG_OP:5026236, RabbitofCaerbannog_part2_OP:5026965,
  TwinsTurret_highlander_MG_OP:5027062, TwinsTurret_highlander_MG_Phasechange:5027158,
  TwinsTurret_highlander_MG_Phasechange_KaiserPMC:5027195, Toki_CNC_MG_Boss_OP:5027579,
}

export function directorTitle(name:string,lang:Language='zh') {
  return titles[directorIds[name.replace(/^Timeline_/i,'')]]?.[lang]
}

export function cinemaTitle(asset:{id:number;name:string},entry?:Entry,lang:Language='zh') {
  return titles[asset.id]?.[lang] ?? storyCuts[asset.id]?.[lang] ?? sceneInfo.get(entry?.parts[0]?.id??'')?.title[lang] ?? asset.name
}

export function cinemaCover(id:number,original?:number){
  const tile=tiles.indexOf(id)
  const column=tile<0?6:8
  const index=tile<0?original:tile
  if(index===undefined)return
  const step=100/(column-1)
  return {sheet:tile<0?'shots':'stages',position:(index%column)*step+'% '+Math.floor(index/column)*step+'%'}
}
