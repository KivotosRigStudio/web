import { lazy, Suspense, useLayoutEffect, useRef } from 'react'
import { useText } from '../store/useStudioStore'
import { Box } from 'lucide-react'
import type { Loading } from './model'
import type { Timeline, WebAction } from './timeline'
import type { CinemaPlayer } from './CinemaView'

const RecastView=lazy(()=>import('./RecastView'))
const FixedView=lazy(()=>import('./FixedView'))
const CinemaView=lazy(()=>import('./CinemaView'))

function ModuleWait({busy}:{busy:Loading}) {
  useLayoutEffect(()=>{busy('recast-module',true);return ()=>busy('recast-module',false)},[busy])
  const t=useText()
  return <div className="media-warning">{t('loadingScene')}</div>
}

function actionPreview(graph:Timeline,t:number) {
  const matched:WebAction[]=[]
  let local=0
  if (!graph.root.web.length || !graph.root.current || graph.root.parents.length) return
  for (const tr of graph.root.tracks) {
    if (tr.effective_mute) continue
    for (const motion of tr.motions) {
      const action=graph.root.web.find(a=>a.actor && a.name===motion.name && !matched.some(b=>a.rig===b.rig))
      if (!action) continue
      const clip=tr.clips.find(c=>c.id===motion.clip_id)
      if (clip && (t<clip.start || t>=clip.stop)) continue
      const age=clip?(t-clip.start)*clip.speed+clip.clip_in:t
      if (!matched.length) local=age
      if (Math.abs(age-local)<.001 && matched.length<4) matched.push(action)
    }
  }
  if (matched.length) return {items:matched,time:local}
}

export default function TimelineSurface({graph,time,playing,speed,revision,busy,error,skip,previewOnly,dock,connect,jump}:{
  graph:Timeline; time:number; playing:boolean; speed:number; revision:number
  jump?:(time:number)=>void; dock?:HTMLElement|null; connect?:(player?:CinemaPlayer)=>void
  busy:Loading; error:(s:string)=>void; skip?:()=>void; previewOnly?:boolean
}) {
  const tr=useText()
  const last=useRef(-1)
  const t=Math.min(Math.max(0,graph.root.duration-1e-5),time)
  const stage=graph.stageAt(t)
  const fixed=graph.root.fixedCast && !previewOnly
  const preview=stage||fixed?undefined:actionPreview(graph,t)
  const sample=graph.sample(t)
  useLayoutEffect(()=>()=> {
    const destroyed=graph.release()
    if (destroyed.length) window.dispatchEvent(new CustomEvent('kivotos:timeline',{detail:{
      asset:graph.root.id,created:[],destroyed,fired:[],directors:[],active:[],
    }}))
  },[graph])
  useLayoutEffect(()=>{
    if (last.current<0 && !time && !playing) return
    const changes=graph.update(time,last.current<0 ? time>0 : revision!==last.current)
    if (changes.fired.length || changes.created.length || changes.destroyed.length)
      window.dispatchEvent(new CustomEvent('kivotos:timeline',{detail:{asset:graph.root.id,...changes}}))
    last.current=revision
  },[graph,time,revision,playing])
  const label=tr(!graph.root.current?'archivedAsset':!graph.root.duration?'emptyAsset':
    graph.root.parents.length?'childDirector':'incompleteScene')
  return <>
    {graph.cinema?.parts.length && !previewOnly ? <Suspense fallback={<ModuleWait busy={busy}/>}>
      <CinemaView key={graph.root.id} entry={graph.cinema} time={t} jump={jump} dock={dock} connect={connect} busy={busy} error={error}/>
    </Suspense> : fixed ? <Suspense fallback={<ModuleWait busy={busy}/>}>
      <FixedView key={graph.root.id} id={graph.root.id} time={t} busy={busy} error={error}/>
    </Suspense> : (stage || preview) && graph.root.current && !graph.root.parents.length ? <Suspense fallback={<ModuleWait busy={busy}/>}>
      <RecastView take={stage?.part} preview={preview?.items} time={stage?.time ?? preview!.time}
        playing={playing} speed={speed*(stage?.part.speed||1)} revision={revision} busy={busy} error={error}/>
    </Suspense> : <div className="track-inspect">
      <Box/><strong>{label} · {tr('trackDetails')}</strong><p>{graph.root.name}</p>
      <span>{tr('director')} {sample.directors.length} · {tr('activeClips')} {sample.active.length}</span>
      {sample.active.slice(0,5).map(a=><code key={a.key}>{a.kind} / {a.label || '#'+a.clip} · {a.local.toFixed(3)}s</code>)}
    </div>}
    {skip && <button className="skip-media" onClick={e=>{e.stopPropagation();skip()}}>{tr('skipScene')}</button>}
  </>
}
