import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Box, Pause, Play, RotateCcw, Volume2, VolumeX, StepBack, StepForward, Square, Repeat2, Maximize, Expand } from 'lucide-react'
import { data, seconds } from './model'
import { musicTable, sampleAudio, StoryAudio, timelinePlan, type Music, type TableRow } from './audio'
import { loadTimeline, type Timeline, type Field } from './timeline'
import { cinemaTitle } from './cinemaNames'
import type { Fields, FieldAction } from './MediaLibrary'
import TimelineSurface from './TimelineSurface'
import { usePlayerVolume } from '../store/audioSettings'
import type { CinemaPlayer } from './CinemaView'
import CinemaExport from './CinemaExport'
import { useStudioStore, useText } from '../store/useStudioStore'

type Media={music:Music;calls?:Field[];graph:Timeline;field?:Field;sequence?:FieldAction[]}
type State={id:number; time:number; duration:number; playing:boolean; ready:boolean
  active?:ReturnType<Timeline['sample']>; bgm:number; audio:ReturnType<StoryAudio['snapshot']>}
declare global {
  interface Window {kivotosPerformance?:{ current:()=>State; play:()=>void; pause:()=>void; seek:(n:number)=>void }}
}

function Session({media,director,selectDirector}:{media:Media;director?:number;selectDirector:(d:number)=>void}) {
  const t=useText(),language=useStudioStore(s=>s.language)
  const {graph,music,field,sequence}=media
  const asset=graph.root
  const heading=cinemaTitle(asset,graph.cinema,language)
  const [dock,setDock]=useState<HTMLDivElement|null>(null)
  const [cinema,setCinema]=useState<CinemaPlayer>()
  const [loop,setLoop]=useState(false)
  const [wide,setWide]=useState(false)
  const screen=useRef<HTMLDivElement>(null)
  const [time,setTime]=useState(0)
  const [speed,setSpeed]=useState(1)
  const [volume,setVolume]=usePlayerVolume()
  const [run,setRun]=useState(false)
  const [revision,setRevision]=useState(0)
  const scrubPlaying=useRef(false)
  const [alert,showAlert]=useState('')
  const [waiting,setWaiting]=useState(false)
  const keys=useRef(new Set<string>())
  const clock=useRef(0)
  const plan=useMemo(()=>timelinePlan(graph,speed),[graph,speed])
  const duration=asset.duration
  const playing=run && time<duration
  const mix=sampleAudio(plan,music,time,Infinity)
  const busy=useCallback((key:string,blocked:boolean)=>{
    if (blocked) keys.current.add(key)
    else keys.current.delete(key)
    clock.current=performance.now()
    setWaiting(keys.current.size>0)
  },[])
  const [bus]=useState(()=>new StoryAudio(showAlert,busy))
  function play() {
    bus.unlock()
    if (time>=duration) seek(0)
    setRun(true)
  }
  function seek(n:number) {
    setTime(Math.max(0,Math.min(duration,n)))
    clock.current=performance.now()
    setRevision(r=>r+1)
  }
  useLayoutEffect(()=>{
    bus.sync(mix,playing&&!keys.current.size,speed,volume,revision)
  })
  useEffect(()=>{
    const onHide=()=>{if(document.hidden)setRun(false)}
    document.addEventListener('visibilitychange',onHide)
    return ()=>{
      document.removeEventListener('visibilitychange',onHide)
      bus.dispose()
    }
  },[bus])
  useEffect(()=>{
    if (!playing || waiting) return
    clock.current=performance.now()
    let handle=0
    function tick(now:number) {
      const dt=Math.max(0,now-clock.current)/1000*speed
      clock.current=now
      if (!keys.current.size) setTime(t=>Math.min(duration,t+dt))
      handle=requestAnimationFrame(tick)
    }
    handle=requestAnimationFrame(tick)
    return ()=>cancelAnimationFrame(handle)
  },[duration,playing,waiting,speed])
  useEffect(()=>{
    if (run && time>=duration) {
      if(loop)seek(0)
      else setRun(false)
    }
  },[time,duration,run,loop])
  useLayoutEffect(()=>{
    window.kivotosPerformance={play,pause:()=>setRun(false),seek,current:()=>({
      id:asset.id,time,duration,playing,ready:keys.current.size===0,
      active:graph.sample(time),bgm:mix.id,audio:bus.snapshot(),
    })}
    return ()=>{delete window.kivotosPerformance}
  })
  useEffect(()=>{
    function shortcut(e:KeyboardEvent){
      if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||cinema?.exporting)return
      const target=e.target instanceof HTMLElement?e.target:null
      if(target?.closest('input,select,textarea,dialog,[contenteditable]'))return
      if(e.key===' '&&!target?.closest('button,a,summary')){
        e.preventDefault()
        if(!e.repeat)playing?setRun(false):play()
      }else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        e.preventDefault()
        setRun(false)
        seek(time+(e.key==='ArrowLeft'?-1:1)/(asset.fps||60))
      }
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  })
  const active=graph.sample(time)
  const match=asset.variants[director || asset.directors[0]]
  return <main className={'workspace player'+(wide?' wide':'')}>
    <section className="panel play-pane">
      <div className="play-heading">
        <div><span className="eyebrow">{asset.field.length?t('fieldScenes'):t('navCinema')}</span>
          <h1 title={heading}>{heading}</h1></div>
        <span className="play-status">{waiting?t('buffering'):playing?t('playing'):time>=duration?t('ended'):t('paused')}</span>
      </div>
      <div className="screen" ref={screen}>
        <div className="stage cinema-stage">
          <TimelineSurface graph={graph} time={time} playing={playing} speed={speed} revision={revision}
            busy={busy} error={showAlert} jump={t=>{setRun(false);seek(t)}} dock={dock} connect={setCinema}/>
        </div>
      </div>
      {alert && <div className="alert">{alert}</div>}
      <div className="transport">
        <div className="scrub"><span>{time.toFixed(2)}s</span>
          <input type="range" aria-label={t('sceneTime')} step=".001" min="0" value={time} max={duration}
            onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);scrubPlaying.current=playing;setRun(false)}}
            onLostPointerCapture={()=>{if(scrubPlaying.current)setRun(true);scrubPlaying.current=false}}
            onChange={e=>seek(+e.target.value)}/><span>{duration.toFixed(2)}s</span></div>
        <div className="control-row">
          <button className="icon" aria-label={t('restart')} onClick={()=>{seek(0);play()}}><RotateCcw/></button>
          <button className="icon" aria-label={t('stop')} onClick={()=>{setRun(false);seek(0)}}><Square/></button>
          <button className="primary" onClick={()=>playing?setRun(false):play()}>
            {playing?<><Pause/>{t('pause')}</>:<><Play/>{t('play')}</>}</button>
          <button className="icon" aria-label={t('prev')} onClick={()=>{setRun(false);seek(time-1/(asset.fps||60))}}><StepBack/></button>
          <button className="icon" aria-label={t('next')} onClick={()=>{setRun(false);seek(time+1/(asset.fps||60))}}><StepForward/></button>
          <button className="icon" aria-label={t('loop')} aria-pressed={loop} onClick={()=>setLoop(!loop)}><Repeat2/></button>
          <select aria-label={t('speed')} value={speed} onChange={e=>setSpeed(+e.target.value)}>
            {[.5,1,1.5,2,3,4].map(n=><option key={n} value={n}>{n}×</option>)}</select>
          <span className="audio-controls"><button title={t(volume?'musicMute':'unmute')} onClick={()=>setVolume(volume?0:.7)}>{volume?<Volume2/>:<VolumeX/>}</button>
            <input type="range" min="0" max="1" value={volume} step=".01" aria-label={t('volume')} onChange={e=>setVolume(+e.target.value)}/>
            {!!mix.id && <small>{mix.id===999?t('musicMute'):'BGM '+mix.id}</small>}</span>
          <button className="icon" aria-label={t(wide?'restorePanels':'widen')} title={t(wide?'restorePanels':'widen')} aria-pressed={wide} onClick={()=>setWide(!wide)}><Expand/></button>
          <button className="icon" aria-label={t('fullscreen')} title={t('fullscreen')} onClick={()=>{
            if(document.fullscreenEnabled && screen.current?.requestFullscreen) void screen.current.requestFullscreen()
            else setWide(true)
          }}><Maximize/></button>
        </div>
      </div>
    </section>
    <aside className="panel notes" hidden={wide}>
      <div className="pane-title"><Box/>{t('viewCast')}</div>
      <div className="notes-scroll inspector media-info">
        {asset.id===5026236&&<div className="caution">{t('nightHint')}
          <button className="secondary" onClick={()=>seek(9.2)}>{t('jumpToActor')} · 9.2 s</button></div>}
        {cinema&&<CinemaExport player={cinema} plan={plan} music={music} time={time} speed={speed} volume={volume}
          playing={playing} duration={duration} waiting={waiting} run={setRun}/>}
        <div ref={setDock}/>
        <details><summary>{t('trackDetails')}</summary>
        <p>{asset.name}{asset.id>0 && ' · #'+asset.id}</p>
        <p>{t('tracks')} {asset.track_count} · {t('clips')} {asset.clip_count} · {t('musicMute')} {asset.muted_clips}</p>
        {asset.directors.length>0 && <select aria-label={t('director')} value={director || asset.directors[0]} onChange={e=>selectDirector(+e.target.value)}>
          {asset.directors.map(d=><option value={d} key={d}>#{d} · {asset.variants[d].name}</option>)}</select>}
        {match && <p>{t('trackBindings')} {match.bindings.length} · {t('references')} {match.exposed.length}</p>}
        {asset.fixedCast && <p>{t('fixedCast')} · {asset.fixedCast.actors} {t('instances')}</p>}
        {asset.fixedCast?.field && <p>{asset.fixedCast.field.name} · {t('ambient')}
            {asset.fixedCast.field.renderers>0 ? ' · '+t('meshes')+' '+asset.fixedCast.field.renderers+' · '+t('lightmaps')+' '+asset.fixedCast.field.lightmaps
              : ' · '+t('skipMeshes')}</p>}
        {!field && media.calls?.map((f,i)=>f.timeline_id===asset.id && <a className="secondary" key={i}
          href={'#field/'+(i+1)}>{t('fieldScenes')} · {t('season')} {f.season}</a>)}
        {field && <><strong>{t('fieldCall')} #{field.target_id}</strong>
          <p>{t('season')} {field.season} · {t('interact')} {field.interaction_id}</p>
          {sequence?.map(row=><p key={row.slot}>{row.slot+1} · {row.type==='Scenario'?t('storyLink'):row.type} · {row.target_id}</p>)}</>}
        <strong>{t('directorTime')}</strong>
        {active?.directors.map((d,i)=><p key={i}>#{d.id} · {d.time.toFixed(3)} s</p>)}
        {!!match?.actors.length && <><strong>{t('originalSeats')}</strong><p>{match.actors.map(s=>s.name).join(' · ')}</p></>}
        <strong>{t('activeClips')} · {active?.active.length}</strong>
        {active?.active.map(s=><div key={s.key} className="active-clip">
          <b>{s.label || s.kind}</b><span>{s.local.toFixed(3)}s · {Math.round(s.weight*100)}%</span></div>)}
        <details><summary>{t('allTracks')} · {asset.tracks.length}</summary>
          {asset.tracks.map(track=><p key={track.id}>{track.effective_mute?t('musicMute')+' · ':''}{track.class} · {track.name} · {track.clips.length}</p>)}</details>
        <details><summary>{t('linkedClips')} · {asset.web.length}</summary>{asset.web.map(a=><p key={a.id}>{a.name} · {a.actor || t('unbound')}</p>)}</details>
        <details><summary>{t('trackNotice')} · {graph.issues.length+plan.issues.length}</summary>
          {graph.issues.length+plan.issues.length>0 && <p>{t('trackNote')}</p>}
          {[...graph.issues,...plan.issues].map((issue,i)=><p key={i} className="caution">{issue}</p>)}</details>
        </details>
      </div>
      <div className="source-row">{seconds(time)} / {seconds(duration)}<span>{(asset.fps || 60).toFixed(0)+' FPS'}</span></div>
    </aside>
  </main>
}

export default function MediaPlayer({tab,id}:{tab:string;id:number}) {
  const t=useText()
  const [media,setMedia]=useState<Media>()
  const [director,setDirector]=useState<number>()
  const [error,setError]=useState('')
  useEffect(()=>{
    const c=new AbortController()
    const load=async()=>{
      const table=await data<Record<number,TableRow>>('bgm',c.signal)
      const music=musicTable(table)
      const fields=tab==='field'?await data<Fields>('fields',c.signal):undefined
      const field=fields?.calls[id-1]
      const sequence=field && Object.values(fields!.sequences).find(rows=>rows[0].season===field.season &&
        rows[0].interaction_id===field.interaction_id)
      const graph=await loadTimeline(field?.timeline_id||id,director||field?.director,c.signal)
      if(!graph.root.current || !graph.root.duration || !graph.cinema?.parts.length)
        throw Error(t('notPlayable'))
      const calls=!field&&graph.root.field.length?(await data<Fields>('fields',c.signal)).calls:undefined
      setMedia({music,field,sequence,graph,calls})
    }
    void load().catch(e=>{if(!c.signal.aborted)setError(String(e))})
    return ()=>c.abort()
  },[tab,id,director])
  if (!media || error) return <div className="empty">{error||t('loadingScene')}</div>
  return <Session key={director} media={media} director={director || media.field?.director}
    selectDirector={d=>{setMedia(undefined);setDirector(d)}}/>
}
