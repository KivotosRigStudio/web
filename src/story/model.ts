import { fetchRuntime, runtimeBase } from '../services/webRuntime'
export type Loading = (id:string, active:boolean) => void
export type Grade = 'A' | 'B' | 'C' | 'D' | 'E'
export type Entry = {
  id: number
  title: string
  chapters: string[]
  kinds: string[]
  modes: number[]
  people: string[]
  lines: number
  flags: string[]
  issues: string[]
  grade?: Grade
  reasons?: string[]
}
export type Catalog = { version: string; groups: Entry[] }
export type Layer = {
  id: number; component: number; name: string; parent: string; skin: string; active: number
  x: number; y: number; sx: number; sy: number; flipX: number; flipY: number
  initial: string; idle?: string; loop: number; order: number
}
export type Point = { x: number; y: number }
export type Touch = {
  bone: string; ing: string; end: string; bounds: number[] | null; OrigLocalPos: Point; BoneCenterOffset: Point
  MinLocalPos: Point; MaxLocalPos: Point; FollowDragSpeed01: number; FollowReleaseSpeed01: number; TriggerDelay: number
}
export type Lobby = {
  id: number; title: string; layers: Layer[]; root: string; touch: Touch[]
  intro:TimelineCall
  animations:Record<string,number>; sounds: Record<string,SpineVoice[]>
  unresolved: {animation:string;time:number;key:string}[]
  config: { CharacterId: number; BGMId: number; PrefabName: string; MemoryLobbyCategory: string }
}
export type SlotSpec = {
  name: string; x: number; y: number; scale: number; SpinePos: number[]; emoticonPos: number[]
  duration: number; motion: Record<number, [number, number]>
  curve: { time: number; value: number; inSlope: number; outSlope: number }[]
}
export type Curve = [number,number,number | null,number | null][]
export type EmojiPart = {
  x: number; y: number; sx: number; sy: number; w: number; h: number; rect: number[]
  go:number; parent:number; qz:number; qw:number; pivot:number; alpha:number
  curves: Record<string, Curve>
}
export type ClipSound = MediaAudio & {loop: boolean; pitch: number}
type Widget = {id:number; x:number; y:number; w:number; h:number; angle:number; color:string; pivot:number}
export type Label = Widget & {size:number; bold:boolean; dx:number; dy:number; style:number; outline:string; distance:number}
export type Sprite = Widget & {name?:string; path?:string; textureId?:number; incline:number; rect?:number[]; border?:number[]; anchors?:number[]; bottom?:number; flipX?:boolean}
type Fade = {start:number; end:number; duration:number; curve:Curve}
export type Subtitles = {
  atlas:string; accent:string; fonts:Record<'Medium'|'DeBold',string>
  labels:Record<'speaker'|'affiliation'|'body'|'screen'|'option'|'number'|'title'|'place'|'ending'|'continued',Label>
  sprites:Record<'panel'|'line'|'arrow'|'choice'|'accent'|'stripe'|'underline'|'pattern'|'patternRight'|'deco'|'dim'|
    'stamp'|'stampEffect'|'border'|'top'|'bottom'|'black'|'white'|'placeMark'|'placeBar'|'nextTop'|'nextBottom'|
    'nextBlack'|'endTop'|'endBottom'|'endBorder'|'endDim'|'continuedDim',Sprite>
  fade:Curve
  continued:string; stampSound:ClipSound & {time:number}; titleFade:Fade; place:Fade
  cards:Record<string,{duration:number;clip:string;curves:Record<string,Record<string,Curve>>}>
  arrow:{duration:number; y:number; curve:Curve}; grid:number; interval:number; newline:number; auto:number
}
export type FilterValues=Record<string,number|number[]>
export type Layout = {
  materials:{
    programs:Record<'portrait'|'signal'|'bg'|'blur',{id:number;passes:number[][]}>
    noise:FilterValues; scan:string; filters:Record<string,FilterValues>
    compute:Record<number,{iterations:number;source:number}>
    fades:Record<string,{start:number[];end:number[];curve:Curve;duration:number}>
  }
  subtitle:Subtitles
  slots: Record<number, SlotSpec>; size: number[]; bg: number[]
  popup: { mHeight: number; mWidth: number; mPivot: number; px:number; py:number; sx:number; sy:number }
  actions: Record<string,{duration:number; frames:number[][]}>
  shake: {curve: Curve; to: Point; duration:number}
  texture: string; emotes: Record<string,{duration:number; offset:number[]; parts:EmojiPart[]; sounds:ClipSound[]}>
  effects: Record<string,{id:number; sounds:ClipSound[]; planes?:string[]; cycle:number; duration:number; unbound:boolean}>
}
export type Actor = {
  id: number; name: string; variant: string; shape: string; address: string; go: number | null; layers: Layer[]
}
export type Background = {
  id: number; kind: 'Image' | 'Spine' | 'BlurRT'; address: string; path: string | null
  go: number | null; layers?: Layer[]; animation: string; animation_root: string; scale: number; x: number; y: number
  voices?:SpineVoice[]; intro?:TimelineCall
}
export type Transition = {
  TransitionOut: string; TransitionIn: string; TransitionOutDuration: number; TransitionInDuration: number
  TransitionOutResource: string; TransitionInResource: string
}
export type BgEffect = {
  Effect: string; Effect2: string; Scroll: string; ScrollTime: number; ScrollFrom: number; ScrollTo: number
}
export type Movie = {
  video_id: string; video_path: string; audio_path: string; video_seconds: number
  audio_seconds: number; video_minus_audio: number; volume: number; codec: string; embedded: string | null
  playback?: string; playback_audio?: string; decoded_seconds?: number
}
export type MediaAudio = { path: string; duration: number; volume?: number }
export type SpineVoice = MediaAudio & {time:number;key:string;ref_id:number}
export type TimelineCall = { timeline_id: number; director: number; duration: number; name: string; address?: string }
export type Command = [ordinal: number, op: string, slot: number | null, arg: string | null, detail: string | null]
export type Step = {
  id: number; part: number; row: number; line: number; branch: number; bgm: number; transition: number
  bg: number; fx: number; script: string; jp: string; commands: Command[]
  speaker?: string; speakerSlot?: number; popup?: {name: string; path: string}
  se?: MediaAudio & {name: string}; voice?: MediaAudio & {ref_id: number; address:string}
  symbols?: Record<number, {EmoticonName?: string; EffectName?: string} | null>
  video?: Movie; timeline?: TimelineCall
}
export type Group = {
  id: number; steps: Step[]; sources: {source: string; field: string; slot: number; record_id: number; fields: Record<string, unknown>}[]
  actors: Record<string, Actor>; backgrounds: Record<number, Background>; filters: Record<number, BgEffect>
  transitions: Record<number, Transition>; problems: [line: number, kind: string, value: unknown][]
}

export const reasons: Record<string, string> = {
  lobbyFx: '大厅开场已接入骨骼和声轨，部分附加粒子与材质动画未还原',
  characterKey: '角色键缺少定义', speakerKey: '人物名称未匹配', actorSpine: '角色骨骼缺失', expression: '表情差分未匹配',
  staticFace: '仅有基础表情', fx: '背景效果未定义', background: '背景编号未定义', sound: '音效未匹配',
  command: '指令格式异常', bgAnimation: '背景动作未匹配', spine: '背景骨骼缺失', video: '视频不可用',
  branch: '分支引用待核对', stage: '缺少完整三维场次', effect: '特效或部分图层未匹配', custom: '自定义轨道未完全还原',
  codec: '视频需要兼容转码', blocked: '路径阻塞', action: '角色动作未支持', transition: '转场预制体未渲染',
  post: '缺少进入剧情前的游戏画面', emote:'表情符号键未匹配', spineSound: 'Spine 声音事件未匹配',
  unsupported: '部分指令参数未匹配', noText: '原表缺少日文正文', noPresentation: '未找到可展示内容',
  file: '引用的媒体文件缺失', timeline: '导演绑定缺失',
}
export const grades: Record<Grade, string> = {
  A: '完整播放通过', B: '主剧情可播放', C: '部分可播放', D: '仅有索引', E: '存在阻塞',
}

export async function data<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetchRuntime('/story-data/' + path + '.json', { signal })
  if (!response.ok) throw Error(path + ' · HTTP ' + response.status)
  return response.json()
}

export const mediaURL = (path: string) =>
  (runtimeBase ?? (path.startsWith('spine/') || /^video\/\d+\.(?:wav|mp4)$/.test(path)
    ? '/story-data/' : '/story-file/')) + path.split('/').map(encodeURIComponent).join('/')

export const seconds = (n: number) => Math.floor((n+1e-6) / 60) + ':' + String(Math.floor((n+1e-6) % 60)).padStart(2, '0')
