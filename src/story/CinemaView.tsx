import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { createPortal } from 'react-dom'
import { choices, seats, storyStage, type Entry, type CastMap } from '../../tools/rendering/storyStage'
import { CastPicker } from '../components/recast/CastPicker'
import { PickerFace, useModelLabel } from '../components/shared'
import { useLabels } from '../components/recast/labels'
import { sceneInfo } from '../components/recast/sceneLabels'
import { useText, useStudioStore as store } from '../store/useStudioStore'
import { readStoryProbe } from '../services/storyDiagnostics'
import type { Loading } from './model'

export type CinemaPlayer = ReturnType<typeof storyStage>

function seatWindows(entry:Entry, key:string) {
  return entry.parts.flatMap(p=>{
    const seat=p.seats.find(s=>s.key===key)
    if(!seat)return []
    const clips=seat.parts.length ? seat.parts.map(c=>[c.at,c.at+c.span]) : [[0,p.length]]
    const visible=seat.active?.map(([a,b])=>[a/60,b/60]) ?? [[0,p.length]]
    return clips.flatMap(([a,b])=>visible.map(([first,last]):[number,number]=>[
      p.start+Math.max(0,(Math.max(a,first)-p.offset)/p.speed),
      p.start+Math.min(p.duration,(Math.min(b,last)-p.offset)/p.speed),
    ])).filter(([start,end])=>start<end)
  })
}

export default function CinemaView({entry,time,busy,error,dock,connect,jump}:{
  entry:Entry; time:number; busy:Loading; error:(s:string)=>void
  jump?:(time:number)=>void; dock?:HTMLElement|null; connect?:(player?:CinemaPlayer)=>void
}) {
  const host=useRef<HTMLDivElement>(null)
  const label=useModelLabel(), t=useText(), l=useLabels()
  const roles=useMemo(()=>seats(entry),[entry])
  const windows=useMemo(()=>new Map(roles.map(s=>[s.key,seatWindows(entry,s.key)])),[entry,roles])
  const hasEffects=entry.parts.some(p=>p.effects || p.calibrated)
  const [role,select]=useState(roles[0]?.key)
  const [looks,setLooks]=useState<CastMap>({})
  const [loading,setLoading]=useState(true)
  const [problem,setProblem]=useState('')
  const [view,setView]=useState({free:false,background:true,effects:hasEffects})
  const clock=useRef(time)
  const actions=useRef<{draw:()=>void;cast:(map:CastMap)=>Promise<void>;camera:()=>void;player:CinemaPlayer}>(null)
  const options=useMemo(()=> (key:string,field:'actor'|'head'|'weapon'|'halo',body:string)=>{
    const seat=roles.find(s=>s.key===key)!
    return choices(seat,field,field==='actor'?seat.actor:body)
  },[roles])

  useLayoutEffect(()=>{
    const element=host.current!
    const width=()=>Math.min(1920,Math.max(320,Math.ceil(element.clientWidth*devicePixelRatio/16)*16))
    const player=storyStage(element,width())
    const key='cinema/'+entry.id
    let active=true, working=false, requested=false, raf=0
    function wait(value:boolean){
      busy(key,value)
      setLoading(value)
    }
    function fail(reason:unknown){
      if(!active)return
      const msg=String(reason)
      setProblem(msg)
      error(msg)
    }
    async function render(){
      requested=true
      if(working||!active||player.exporting)return
      working=true
      let blocking=false
      try {
        while(requested&&active){
          requested=false
          const t=clock.current
          const take=player.take
          const fx=take?.effects
          const chunk=(time:number)=>fx?.chunks?.findIndex(c=>
            Math.floor(((time-take.start)*take.speed+take.offset)*fx.fps+1e-6)<c.end)
          if(!take||t<take.start||t>=take.start+take.duration-1e-7||
            (fx?.chunks?.length&&chunk(t)!==chunk(player.time))){
            blocking=true
            wait(true)
          }
          if(!player.current)await player.open(entry,t)
          else await player.seek(t)
        }
      } catch(e){fail(e)}
      finally{
        working=false
        if(blocking&&active)wait(false)
      }
    }
    async function cast(next:CastMap){
      if(working||!active||player.exporting)return
      working=true
      wait(true)
      setProblem('')
      try{
        await player.setCast(next)
        if(active)setLooks(next)
      } finally{
        working=false
        if(active) {
          wait(false)
          if(requested)void render()
        }
      }
    }
    const redraw=()=>{
      if(!raf && !player.exporting)raf=requestAnimationFrame(()=>{raf=0;void render()})
    }
    const observer=new ResizeObserver(()=>{
      if(!player.exporting&&player.stage.canvas.width!==width()){player.resize(width());redraw()}
    })
    observer.observe(element)
    player.stage.controls.addEventListener('change',redraw)
    actions.current={draw:render,cast,camera:()=>{player.resetCamera();redraw()},player}
    connect?.(player)
    window.kivotosStoryStage={
      status:()=>roles.map((seat,i)=>{
        const actor=player.changes[seat.key]
        const current=player.actors.find(v=>v.role===seat.key)
        const spans=windows.get(seat.key)!
        const state=current??{slot:i+1,role:seat.key,actor:actor?.actor??seat.actor,headActor:actor?.head,headStatus:undefined,
          scene:'timeline/'+entry.id,clip:seat.rig,status:'ready' as const,position:[0,0,0]}
        return {...state,slot:i+1,windows:spans,active:spans.some(([a,b])=>player.time+1e-6>=a && player.time<b)}
      }),
      probe:readStoryProbe,
      cast:changes=>cast({...player.changes,...Object.fromEntries(Object.entries(changes).map(([key,actor])=>[key,{actor}]))}),
    }
    return ()=>{
      active=false
      delete window.kivotosStoryStage
      connect?.(undefined)
      actions.current=null
      cancelAnimationFrame(raf)
      observer.disconnect()
      player.stage.controls.removeEventListener('change',redraw)
      player.dispose()
      busy(key,false)
    }
  },[entry,roles,windows,busy,error,connect])

  useLayoutEffect(()=>{
    clock.current=time
    const current=actions.current!
    if(current.player.exporting)return
    Object.assign(current.player.view,view)
    current.draw()
  },[time,view,entry])
  const chosen=roles.find(s=>s.key===role)
  const take=entry.parts.find(p=>time>=p.start&&time<p.start+p.duration)
  const spans=windows.get(role)??[]
  const offstage=!spans.some(([a,b])=>time+1e-6>=a && time<b)
  const nextWindow=spans.find(([a])=>a>time)??spans[0]
  const partner=roles.length===2 ? roles.find(s=>s.key!==role) : undefined
  function swap() {
    if(!chosen||!partner)return
    const next={...looks,
      [chosen.key]:{...looks[partner.key],actor:looks[partner.key]?.actor||partner.actor},
      [partner.key]:{...looks[chosen.key],actor:looks[chosen.key]?.actor||chosen.actor}}
    void actions.current?.cast(next).catch(e=>setProblem(String(e)))
  }
  function inspect(face:boolean) {
    if (!role || !actions.current?.player.inspect(role,face)) {
      setProblem(l('windowError'))
      return
    }
    jump?.(time)
    setProblem('')
    setView({...view,free:true})
  }
  function editShot() {
    if(!take)return
    const q=new URLSearchParams({recast:take.id,t:String((time-take.start)*take.speed+take.offset),
      play:'0',camera:view.free?'0':'original',background:view.background?'1':'0',effects:view.effects?'1':'0'})
    for(const seat of take.seats){
      const look=looks[seat.key]
      if(!look)continue
      for(const [field,id] of Object.entries(look))if(id)q.set((field==='actor'?'role':field)+'.'+seat.key,id)
    }
    if (role && take.seats.some(s=>s.key===role)) q.set('selected',role)
    jump?.(time)
    window.open(location.pathname+'?'+q, '_blank', 'noopener')
  }
  const controls=<div className="cinema-controls">
    <div className="cast-actions">
      <button aria-pressed={!view.free} onClick={()=>setView({...view,free:false})}>{l('original')}</button>
      <button aria-pressed={view.free} onClick={()=>setView({...view,free:true})}>{l('free')}</button>
      <button disabled={!view.free} onClick={()=>actions.current?.camera()}>{t('resetView')}</button>
    </div>
    <div className="cast-actions">
      <button aria-pressed={view.background} onClick={()=>setView({...view,background:!view.background})}>{t('showSet')}</button>
      <button disabled={!hasEffects} aria-pressed={view.effects} onClick={()=>setView({...view,effects:!view.effects})}>{t('showFx')}</button>
    </div>
    {!hasEffects&&<small>{t('noParticles')}</small>}
    {chosen ? <>
      <div className="cinema-seats" role="group" aria-label={t('castSeats')}>
        {roles.map((seat,i)=>{
          const current=looks[seat.key]?.actor || seat.actor
          return <button key={seat.key} data-seat={seat.key} aria-pressed={role===seat.key}
            title={(i+1)+' · '+label(seat.actor)+' → '+label(current)} onClick={()=>select(seat.key)}>
            <b className="cinema-seat-number">{i+1}</b><PickerFace id={current}/><span>{label(seat.actor)}{current!==seat.actor&&<small> → {label(current)}</small>}</span>
          </button>
        })}
      </div>
      <div className="cast-actions">
        {partner && <button disabled={loading} onClick={swap}>{t('swapCast')}</button>}
        {offstage && nextWindow && jump && <button disabled={loading} onClick={()=>jump(nextWindow[0])}>{l('seek')}</button>}
        {!offstage && take && (take.kind!=='fixed'||Object.values(looks[role]??{}).some(Boolean)) && <>
          <button disabled={loading} onClick={()=>inspect(false)}>{l('full')}</button>
          <button disabled={loading} onClick={()=>inspect(true)}>{l('face')}</button>
        </>}
      </div>
      {take && sceneInfo.has(take.id) && <button className="secondary" disabled={loading} onClick={editShot} title={t('openWindow')}>{t('editShot')} <ExternalLink size={13}/></button>}
      <CastPicker context={entry.id+'/'+chosen.key} seats={roles} seat={chosen} looks={looks} allowed={options} busy={loading}
        change={(next,picked)=>void actions.current?.cast(next).then(()=>{
          if(picked)store.getState().remember(picked)
        },e=>setProblem(String(e)))}/>
    </> : <small>{t('fixedNote')}</small>}
    {problem&&<p role="alert">{problem}</p>}
  </div>
  return <>
    <div className="cinema-host" ref={host} data-scene={entry.id}/>
    {dock ? createPortal(controls,dock) : dock===undefined &&
      <details className="cinema-popover" onClick={e=>e.stopPropagation()}><summary>{t('viewCast')}</summary>{controls}</details>}
    {loading&&<span className="cinema-loading">{t('shotLoading')}</span>}
  </>
}
