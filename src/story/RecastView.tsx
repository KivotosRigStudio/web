import { useLayoutEffect, useRef, useState } from 'react'
import { Dices, RotateCcw, UsersRound, X } from 'lucide-react'
import { SceneManager } from '../engine/SceneManager'
import { useStudioStore as studio } from '../store/useStudioStore'
import { playAction, playLineup } from '../services/recastActions'
import { castSnapshot, recastMany, waitForCast } from '../services/recastStage'
import { readStoryProbe } from '../services/storyDiagnostics'
import { modelLabel, snapshotModels } from '../services/wikiCatalog'
import matrix from '../data/recastCompatibility.json' with {type:'json'}
import type { Loading } from './model'
import type { Take, WebAction } from './timeline'

type Cast=ReturnType<typeof castSnapshot>
type Props={
  take?:Take; preview?:WebAction[]; time:number; playing:boolean; speed:number; revision:number
  busy:Loading; error:(s:string)=>void
}
declare global {
  interface Window {
    kivotosStoryStage?: { status:typeof castSnapshot; probe:typeof readStoryProbe; cast:(changes:Record<string,string>)=>Promise<void> }
  }
}
const families=matrix.actors as Record<string,number[]>
const models=snapshotModels.map(m=>({id:m.id,label:modelLabel(m,'zh'),family:families[m.id]?.[1]}))

function follow(props:Props,jump:boolean) {
  const s=studio.getState()
  const t=props.time
  const playing=props.playing && t<s.timeline.duration
  if (jump || Math.abs(s.timeline.time-t)>(playing ? .1*props.speed : .0001)) {
    s.seek(t)
    studio.getState().setTimeline({playing,speed:props.speed,loop:false})
  } else if (playing!==s.timeline.playing || props.speed!==s.timeline.speed)
    s.setTimeline({playing,speed:props.speed,loop:false})
}

export default function RecastView(props:Props) {
  const {take,preview,busy,error,revision}=props
  const host=useRef<HTMLDivElement>(null)
  const manager=useRef<SceneManager|null>(null)
  const live=useRef(false)
  const previous=useRef(-1)
  const latest=useRef(props)
  const cancel=useRef<AbortController|null>(null)
  const initial=useRef<Record<string,string>>({})
  const actors=useRef<Record<string,string>>({})
  const [seats,setSeats]=useState<Cast>([])
  const [panel,setPanel]=useState(false)
  const [failure,setFailure]=useState('')
  const [loading,setLoading]=useState(true)
  const id=take?.id || preview?.map(a=>a.id).join('|') || ''
  const key='scene:'+id

  useLayoutEffect(()=>{
    const base=studio.getState()
    const resize=()=>{
      const {width,height}=host.current!.getBoundingClientRect()
      studio.setState({viewport:{width,height,dpr:studio.getState().viewport.dpr,safe:{x:0,y:0,width,height}}})
    }
    const observer=new ResizeObserver(resize)
    observer.observe(host.current!)
    resize()
    return ()=>{
      observer.disconnect()
      manager.current?.dispose()
      manager.current?.renderer.forceContextLoss()
      manager.current=null
      studio.setState({slots:base.slots,activeId:base.activeId,runtime:base.runtime,props:base.props,joint:base.joint,
        selectedProp:base.selectedProp,exportSettings:base.exportSettings,camera:base.camera,
        viewport:base.viewport,stage:base.stage,timeline:{...base.timeline,playing:false}})
    }
  },[])

  async function install(changes?:Record<string,string>) {
    cancel.current?.abort()
    const c=new AbortController()
    cancel.current=c
    const {signal}=c
    live.current=false
    busy(key,true)
    setLoading(true)
    setFailure('')
    studio.getState().setTimeline({playing:false})
    try {
      if (changes) {
        recastMany(changes)
        Object.assign(actors.current,changes)
      } else {
        const opts={playing:false,loop:false,camera:'original' as const,background:true,signal}
        if (take) {
          const selected=Object.fromEntries(take.roles.filter(role=>actors.current[role]).map(role=>[role,actors.current[role]]))
          await playAction(take.id,{...opts,actors:selected})
        } else if (preview?.length) {
          await playLineup(preview.map((a,i)=>({key:'seat'+i,action:a.id})),opts)
        } else throw Error('没有适配的演出场次')
        signal.throwIfAborted()
        initial.current=Object.fromEntries(studio.getState().slots.map(s=>[s.recast!.role,s.recast!.originalActor || s.actor]))
      }
      if (!manager.current) manager.current=new SceneManager(host.current!, !!import.meta.env.LOCAL_PLAYER)
      const cast=await waitForCast(signal)
      signal.throwIfAborted()
      setSeats(cast)
      live.current=true
      follow(latest.current,true)
    } catch (e) {
      if (!signal.aborted) {
        const problem=String(e)+(e instanceof Error && e.cause ? ' '+JSON.stringify(e.cause):'')
        setFailure(problem)
        error(problem)
      }
    } finally {
      if (!signal.aborted) {setLoading(false);busy(key,false)}
    }
  }

  useLayoutEffect(()=>{
    window.kivotosStoryStage={status:castSnapshot,probe:readStoryProbe,cast:install}
    void install()
    return ()=>{
      cancel.current?.abort()
      delete window.kivotosStoryStage
      live.current=false
      busy(key,false)
    }
  },[id])
  useLayoutEffect(()=>{
    latest.current=props
    if (live.current) follow(props,previous.current!==revision)
    previous.current=revision
  })
  function random() {
    const choices:Record<string,string>={}
    for (const s of seats) if (s.role) {
      const family=families[initial.current[s.role]]?.[1]
      const pool=models.filter(m=>family!==undefined && m.family===family && m.id!==s.actor && !Object.values(choices).includes(m.id))
      if (pool.length) choices[s.role]=pool[Math.floor(Math.random()*pool.length)].id
    }
    if (Object.keys(choices).length) void install(choices)
  }
  return <div className="scene-background" data-take={id} data-ready={!loading&&!failure} onClick={e=>e.stopPropagation()}>
    <div className="scene-host" ref={host} style={{visibility:failure || loading?'hidden':'visible'}}/>
    {loading && <div className="media-warning">正在载入场景与演员…</div>}
    {failure && <div className="media-warning">{failure}</div>}
    {!take && <span className="preview-note">仅动作预览 · 工作室镜头</span>}
    <button className="cast-toggle" disabled={loading||!seats.length} onClick={()=>setPanel(!panel)}>
      <UsersRound/>换人 · {seats.length}</button>
    {panel && <div className="cast-menu" lang="zh-CN">
      <div><strong>演员席位</strong><button aria-label="关闭换人" onClick={()=>setPanel(false)}><X/></button></div>
      {seats.map(s=>s.role && <label key={s.role}>{s.role}
        <select aria-label={'换人 '+s.role} disabled={loading} value={s.actor}
          onChange={e=>void install({[s.role!]:e.target.value})}>
          {models.map(m=><option value={m.id} key={m.id}>{m.label}</option>)}
        </select></label>)}
      <div>
        <button className="secondary" disabled={loading} onClick={random}><Dices/>同骨架随机</button>
        <button className="secondary" disabled={loading} onClick={()=>void install(initial.current)}><RotateCcw/>原阵容</button>
      </div>
    </div>}
  </div>
}
