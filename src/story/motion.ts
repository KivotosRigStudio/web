import type {Curve, Layout} from './model'
import type {Pose, Visual} from './script'

export const clamp = (x:number) => Math.max(0,Math.min(x,1))
const mix = (a:number,b:number,t:number) => a+(b-a)*t

export type Blink = {clip:string; delays:number[]; counts:number[]}
export function blinkTime(blink:Blink,duration:number,time:number) {
  // CoPlayRandomBlink waits for every queued repeat before starting the next delay.
  for (let i=0;time>=blink.delays[i];i=(i+1)%blink.delays.length) {
    time-=blink.delays[i]
    const span=duration*blink.counts[i]
    if (time<span) return time%duration
    time-=span
  }
  return null
}

export function curve(keys: Curve | undefined, t: number, initial = 0): number {
  if (!keys?.length || t<keys[0][0]) return initial
  for (let i=1;i<keys.length;i++) {
    const [x0,y0,,d0]=keys[i-1], [x1,y1,d1]=keys[i]
    if (x1<=t) continue
    if (d0==null || d1==null) return y0
    const h=x1-x0, u=(t-x0)/h
    return mix(y0,y1,u*u*(3-2*u)) + h*u*(1-u)*(d0*(1-u)-d1*u)
  }
  return keys[keys.length-1][1]
}

export function actorTransform(pose: Pose, layout: Layout, time:number) {
  const slot=layout.slots[pose.slot]
  const [px,py,sx,sy]=slot.SpinePos
  const u=clamp((time-pose.moveAt)/slot.duration)
  const ease=curve(slot.curve.map(k=>[k.time,k.value,k.inSlope,k.outSlope]),u)
  const [from,to]=slot.motion[({al:3,ar:4,dl:5,dr:6} as Record<string,number>)[pose.motion]] ||
    [layout.slots[pose.from].x,slot.x]
  let alpha=1
  const fade=layout.materials.fades[pose.motion]
  const progress=fade?clamp((time-pose.moveAt)/fade.duration):1
  const fadeColor=fade && fade.start.map((v,i)=>mix(v,fade.end[i],curve(fade.curve,progress)))
  if (pose.motion==='d' && progress>=1) alpha=0
  if (['dl','dr'].includes(pose.motion) && u>=1) alpha=0
  let dx=0, dy=0, rotation=0, kx=1, ky=1
  const name = pose.action.startsWith('falldownl') ? 'falldownleft' : pose.action==='falldownr'?'falldownright':pose.action
  const action = layout.actions[name]
  if (action) {
    const f=clamp((time-pose.actionAt)/action.duration)*(action.frames.length-1)
    const a=action.frames[Math.floor(f)], b=action.frames[Math.ceil(f)]
    if (f<action.frames.length-1 || name.startsWith('falldown')) {
      const sample=a.map((v,i)=>mix(v,b[i],f-Math.floor(f)))
      dx=sample[0]; dy=sample[1]; kx=sample[2]; ky=sample[3]; rotation=sample[4]
    } else if (pose.action.endsWith('auto')) alpha=0
  }
  const closeup=pose.shapes.includes('closeup')
  const scale=slot.scale*(closeup?1.4:1)
  const baseY=slot.y-(closeup?195:0)
  return {x:mix(from,to,ease)+scale*(dx+px), y:baseY+scale*(dy+py),
    sx:sx*kx*scale, sy:sy*ky*scale, alpha, rotation, fadeColor, emojiX:mix(from,to,ease)+(slot.emoticonPos[0]+dx)*scale,
    emojiY:baseY+(slot.emoticonPos[1]+dy)*scale, emojiScale:scale,
    effectX:mix(from,to,ease)+dx*scale,effectY:baseY+dy*scale}
}

export function emotePose(emote:Layout['emotes'][string],t:number) {
  const [dx,dy,sx,sy]=emote.offset
  const root=new DOMMatrix().translate(dx,-dy).scale(sx,sy)
  const nodes:{matrix:DOMMatrix;opacity:number;x:number;y:number}[]=[]
  for (const p of emote.parts) {
    const val=(k:string,v:number)=>curve(p.curves[k],t,p.curves[k]?.[0][1]??v)
    const parent=nodes[p.parent]
    const rotation=2*Math.atan2(val('qz',p.qz),val('qw',p.qw))
    const matrix=(parent?.matrix||root).translate(val('px',p.x),-val('py',p.y))
      .rotate(-rotation*180/Math.PI).scale(val('sx',p.sx),val('sy',p.sy))
    const opacity=val('m_IsActive',1)?clamp(val('mColor.a',p.alpha))*(parent?.opacity??1):0
    nodes.push({matrix,opacity,x:-p.w*(p.pivot%3)/2,y:-p.h*Math.floor(p.pivot/3)/2})
  }
  return nodes
}

export function backgroundStyle(state: Visual, time:number, layout: Layout) {
  const [w,h]=layout.size
  let scale=1, x=0, y=0
  if (state.zoom) {
    const z=state.zoom, prior=state.fromZoom
    const u=z.duration ? clamp((time-z.at)/z.duration):1
    scale=mix(prior?.scale ?? 1,z.scale,u)
    x=mix(prior?.x || 0,z.x,u)
    y=mix(prior?.y || 0,z.y,u)
    x=-x; y=-y
  }
  const fx=state.effect
  if (fx && fx.Scroll!=='None' && fx.ScrollTime) {
    const scroll=mix(fx.ScrollFrom,fx.ScrollTo,clamp((time-state.fxAt)*1000/fx.ScrollTime))
    if (fx.Scroll==='Vertical') y+=scroll
    if (fx.Scroll==='Horizontal') x+=scroll
  }
  x*=scale; y*=scale
  if (state.shake!==undefined && time-state.shake<layout.shake.duration) {
    const amplitude=curve(layout.shake.curve,(time-state.shake)/layout.shake.duration)
    x+=layout.shake.to.x*amplitude
    y+=layout.shake.to.y*amplitude
  }
  return {transform:'translate('+x/w*100+'%,'+-y/h*100+'%) scale('+scale+')'}
}
