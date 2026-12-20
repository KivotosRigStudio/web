import type { Actor, Background, BgEffect, Group, Step, Transition } from './model'
import { message, splitMessage, type Message, type Option } from './text'

export type Decision = {
  line: number; option?: number; duration?: number; dwell?: number; reveal?: number; touched?: boolean; skipped?: boolean; inferred?:boolean
}
export type Pose = {
  name: string; actor: Actor; face: string; since: number; faceAt: number; slot: number; from: number
  motion: string; moveAt: number; action: string; actionAt: number; highlight: boolean; shapes: string[]
  symbol?: string; symbolAt?: number; effect?: string; effectAt?: number
}
export type Zoom = { x: number; y: number; scale: number; at: number; duration: number }
export type Label = { x: number; y: number; size: number; anchor: string; mode: string; at: number; text: Message }
export type Visual = {
  actors: Record<number, Pose>; bg?: Background; bgAt: number; introAt?:number; effect?: BgEffect; fxAt: number
  popup?: Step['popup']; previous?: Background; transition?: Transition; fadeAt: number
  screens: Label[]; zoom?: Zoom; fromZoom?: Zoom; shake?: number; menu: boolean; hideBox: boolean
  splash?: { action: string; x: number; y: number; at: number }
}
export type Frame = {
  visit: number; step: Step; start: number; end: number; scriptAt: number
  state: Visual; marks: {at: number; state: Visual}[]; message: Message; options: Option[]
  display: string; showAt: number; ready: number; font: number; gate: boolean; selected?: number
  touch?: number[]; mediaAt: number; pausedFor: number; revealAt: number; actionLog: {at: number; ordinal: number}[]
}
export type Score = { frames: Frame[]; duration: number; issues: [number,string][]; complete: boolean }
export type Program = { group: Group; messages: {text: string; options: Option[]}[]; pivots: Map<string, number> }

export const operations = [
  'action','actor','wait','all','st','clearst','choice','na','zmc','fontsize','bgshake','title','place',
  'continued','stm','hidetextbox','nextepisode','hidemenu','showmenu','str','ending','video','fx','jump',
  'zmlt','jumppivot','q','timelinens','videons2','other','touch',
]
const movements = ['a','al','ar','d','dl','dr']
const shapes = ['black','white','closeup','sig']
const gestures = ['greeting','shake','stiff','jump','hophop','falldownl','falldownr','falldownlauto']
// NGUI animations use the last key time, including the title fade and ending stamp.
export const cardTimes:Record<string,number>={title:3+.5, nextepisode:3.35, continued:2.5, ending:2/3+3, place:3.5}
const defaultVisual = (): Visual => ({
  actors: {}, bgAt: 0, fxAt: 0, fadeAt: 0, screens: [], menu: true, hideBox: false,
})

export function program(group: Group): Program {
  const pivots = new Map<string, number>()
  for (const r of group.steps) for (const [,op,,arg] of r.commands)
    if (op === 'jumppivot' && arg) pivots.set(arg, r.line - 1)
  return {group, pivots, messages: group.steps.map(splitMessage)}
}

export function nextIndex(p: Program, i: number, branch: number): number {
  const jump = p.group.steps[i].commands.find(c => c[1] === 'jump')
  if (jump) return p.pivots.get(jump[3]!) ?? -1
  // Common setup rows may occur between a decision and the first branch, or between two arms.
  for (i++; i < p.group.steps.length; i++) {
    const value = p.group.steps[i].branch
    if (!value || value === branch) return i
  }
  return i
}

function actorAction(actors: Record<number, Pose>, slot: number, cmd: string, detail: string,
  at: number, symbol: string | undefined, warn: (text: string) => void) {
  const current = actors[slot]
  if (!current) return
  const pose = {...current}
  if (cmd === 'hide') { delete actors[slot]; return }
  if (cmd === 'h') pose.highlight = true
  else if (shapes.includes(cmd)) pose.shapes = [...pose.shapes,cmd]
  else if (movements.includes(cmd)) Object.assign(pose,{motion: cmd, moveAt: at})
  else if (/^m[1-5]$/.test(cmd)) {
    const next = Number(cmd[1])
    // Movement changes the target position, not the command slot (11001 lines 6–7).
    Object.assign(pose,{from: pose.slot, slot: next, motion: 'move', moveAt: at})
  } else if (gestures.includes(cmd)) Object.assign(pose,{action: cmd, actionAt: at})
  else if (cmd === 'em') {
    pose.symbol = symbol || detail
    pose.symbolAt = at
    if (!symbol) warn('表情符号 ' + detail)
  } else if (cmd === 'fx') {
    pose.effect = symbol || detail
    pose.effectAt = at
    if (!symbol) warn('人物效果 ' + detail)
  } else warn('角色动作 ' + cmd)
  actors[slot] = pose
}

function createFrame(p: Program, i: number, visit: number, prior: Visual, start: number, scriptAt: number,
  decision: Decision | undefined, player: string, issues: Score['issues']): Frame {
  const {group} = p
  const r = group.steps[i]
  const {text, options} = p.messages[i]
  const warn = (value: string) => issues.push([r.line,value])
  const transition = group.transitions[r.transition]
  const overlapping = transition?.TransitionOut === 'bgoverlap'
  const out = transition ? transition.TransitionOutDuration / 1000 : 0
  const into = transition ? transition.TransitionInDuration / 1000 : 0
  const marks: Frame['marks'] = [], actionLog: Frame['actionLog'] = []
  let at = start
  if (transition && !overlapping && out > 0) {
    marks.push({at, state:{...prior, transition, fadeAt: start}})
    at += out
  }
  let state: Visual = {...prior, actors:{...prior.actors}, transition, fadeAt:start, hideBox:false, popup:r.popup}
  if (r.bg) {
    state.previous = prior.bg
    state.bg = group.backgrounds[r.bg]
    state.bgAt = at
    state.introAt = state.bg?.intro ? (prior.bg?.go===state.bg.go ? prior.introAt : at) : undefined
    state.splash = undefined
    state.effect = undefined
    state.zoom = state.fromZoom = undefined
  }
  if (r.fx) { state.effect = group.filters[r.fx]; state.fxAt = at }
  // ScenarioScriptInfo initializes FontSize to 64 before #fontsize is processed.
  let display = text ? 'dialogue' : '', font = 64
  let touch: number[] | undefined
  let mediaAt = at, screen = false, instant = false
  if (r.commands.some(c => c[1] === 'actor')) {
    for (const [key, pose] of Object.entries(state.actors))
      if (pose.highlight) state.actors[+key] = {...pose,highlight:false}
  }
  for (const [ordinal,op,slot,arg,detail] of r.commands) {
    actionLog.push({at, ordinal})
    const name = arg || ''
    const cmd = name.toLowerCase()
    switch (op) {
      case 'wait':
        marks.push({at,state})
        state = {...state, actors:{...state.actors}}
        at += Number(name) / 1000
        break
      case 'actor': {
        const actor = group.actors[name]
        if (!actor || !slot) { if (slot) delete state.actors[slot]; warn('角色 ' + name); break }
        const old = state.actors[slot]
        const same = old?.name === name
        const face = (detail || '').trim()
        state.actors[slot] = {
          actor, name, slot:same ? old.slot : slot, face, since:same ? old.since : at, faceAt:same && face===old.face ? old.faceAt : at,
          highlight: r.speakerSlot === slot, shapes:actor.shape === 'Signal' ? ['sig'] : [],
          motion:'', moveAt:at, from:same ? old.slot : slot, action:same ? old.action : '', actionAt:same ? old.actionAt : at,
          symbol:same ? old.symbol : undefined, symbolAt:same ? old.symbolAt : undefined,
          effect:same ? old.effect : undefined, effectAt:same ? old.effectAt : undefined,
        }
        break
      }
      case 'action':
        actorAction(state.actors, slot!, cmd, detail || '', at,
          r.symbols?.[ordinal]?.EmoticonName || r.symbols?.[ordinal]?.EffectName, warn)
        break
      case 'all':
        if (cmd === 'hide') state.actors = {}
        else for (const key of Object.keys(state.actors)) actorAction(state.actors,+key,cmd,'',at,undefined,warn)
        break
      case 'st': case 'stm': case 'str': {
        const [position,mode,size] = name.split(';')
        const [x,y] = position.replace(/[\[\]]/g,'').split(',').map(Number)
        instant = mode?.toLowerCase() === 'instant'
        if (![x,y,Number(size)].every(Number.isFinite)) { warn('画面文字参数 ' + name); break }
        state.screens = [...state.screens, {anchor:op, mode:mode.toLowerCase(), x,y, size:Number(size), at, text: message(text,player,instant)}]
        screen = true
        display = 'screen'
        break
      }
      case 'clearst': state.screens = []; break
      case 'zmc': case 'zmlt': {
        const [position,size,duration] = (detail || '').split(';')
        const [x,y] = position.split(',').map(Number)
        const width=Number(size)
        if (![x,y,width].every(Number.isFinite) || width<=0) {
          warn('镜头参数 ' + name + ' ' + detail); break
        }
        // ScenarioBgZoomInfo uses a 3160 × 2220 coordinate space. Only "move" sets Slide.
        const leftTop=op==='zmlt'
        state.fromZoom = state.zoom
        state.zoom = {x:leftTop?x+width/2:x, y:leftTop?y-width*2220/3160/2:y, scale:3160/width,
          at, duration:cmd==='move'?Number(duration || 0)/1000:0}
        break
      }
      case 'title': case 'ending': case 'nextepisode': case 'continued': case 'place':
        display = op
        instant = true
        break
      case 'fontsize': font = Number(name); break
      case 'bgshake': state.shake = at; break
      case 'hidetextbox': state.hideBox = true; break
      case 'hidemenu': case 'showmenu': state.menu = op === 'showmenu'; break
      case 'fx': {
        const [x,y] = (detail || '').split(';').map(Number)
        state.splash = {action:r.symbols?.[ordinal]?.EffectName || name,x,y,at}
        break
      }
      case 'touch': touch = [Number(name),...(detail || '').split(';').map(Number)]; break
      case 'timelinens': case 'video': case 'videons2': mediaAt = at; break
      case 'choice': case 'na': case 'q': case 'jump': case 'jumppivot': break
      default: warn('未识别指令 ' + r.script.split(/\r\n|\n|\r/)[ordinal])
    }
  }
  marks.push({at,state})
  const msg = message(text,player,instant)
  const duration = r.video?.video_seconds || r.timeline?.duration || 0
  const showAt = Math.max(at, start + (overlapping ? Math.max(out,into) : out+into))
  const revealAt = Math.min(showAt + msg.duration, start + (decision?.reveal ?? Infinity))
  const ready = Math.max(showAt, revealAt, mediaAt + duration)
  const gate = display === 'dialogue' && !options.length && !!text.trim()
  const hold = gate ? Math.max(ready + 1.5, start + (r.voice?.duration ?? 0)) :
    screen ? ready : Math.max(ready,showAt+(cardTimes[display]||0))
  const end = decision?.duration !== undefined ? start + decision.duration : hold
  return {visit, step:r, start, end, scriptAt, state, marks, message:msg, options, display, showAt,
    ready, font, gate, selected:decision?.option, touch, mediaAt, pausedFor:decision?.dwell || 0, revealAt, actionLog}
}

export function compile(p: Program, decisions: Record<number,Decision> = {}, player = ''): Score {
  const frames: Frame[] = [], issues: Score['issues'] = []
  let state = defaultVisual(), at = 0, scriptAt = 0, branch = 0, i = 0
  const seen = new Set<number>()
  while (i >= 0 && i < p.group.steps.length) {
    if (seen.has(i)) { issues.push([i+1,'无交互的回跳循环']); break }
    seen.add(i)
    const visit = frames.length
    const d = decisions[visit]
    if (d && d.line !== i + 1) throw Error('路径记录不属于当前行 ' + (i+1))
    const f = createFrame(p,i,visit,state,at,scriptAt,d,player,issues)
    frames.push(f)
    state = f.touch ? {...f.state,splash:undefined} : f.state
    scriptAt += f.end - at - f.pausedFor
    at = f.end
    if (f.options.length) {
      if (f.selected === undefined) break
      const choice = f.options[f.selected]
      if (!choice) throw Error('选项越界 ' + f.step.id)
      branch = choice.id || f.step.branch
      seen.clear()
    }
    if (f.touch && !d?.touched) break
    if (f.step.commands.some(c => c[1] === 'jump')) branch = 0
    i = nextIndex(p,i,branch)
    if (i < 0) issues.push([f.step.line,'没有对应的跳转锚点'])
  }
  return {frames, duration:at, complete:i===p.group.steps.length, issues}
}

export function visualAt(frame: Frame, time: number): Visual {
  for (let i=frame.marks.length-1;i>=0;i--) if (frame.marks[i].at <= time + 1e-8) return frame.marks[i].state
  return frame.marks[0].state
}

// Find a legal path for a source-line jump, including alternative quiz answers and non-contiguous arms.
export function routeTo(p: Program, target: number): Record<number,Decision> | null {
  const queue: {i:number; branch:number; prev:number; option?:number}[] = [{i:0,branch:0,prev:-1}]
  const seen = new Set<string>()
  for (let cursor=0;cursor<queue.length;cursor++) {
    const {i,branch} = queue[cursor]
    if (i<0 || i>=p.group.steps.length || seen.has(i+':'+branch)) continue
    if (i+1 === target) {
      const route: Record<number,Decision> = {}
      const path = []
      for (let j=cursor;j>=0;j=queue[j].prev) path.push(queue[j])
      path.reverse()
      for (let visit=0; visit<path.length-1; visit++) {
        const step = p.group.steps[path[visit].i]
        const option = path[visit+1].option
        const touched = step.commands.some(c => c[1]==='touch')
        if (option !== undefined || touched) route[visit] = {line:step.line, option, touched, inferred:true}
      }
      return route
    }
    seen.add(i+':'+branch)
    const options = p.messages[i].options
    if (options.length) options.forEach((opt,option) => {
      const b = opt.id || p.group.steps[i].branch
      queue.push({i:nextIndex(p,i,b),branch:b,prev:cursor,option})
    })
    else {
      const b = p.group.steps[i].commands.some(c => c[1]==='jump') ? 0 : branch
      queue.push({i:nextIndex(p,i,b),branch:b,prev:cursor})
    }
  }
  return null
}
