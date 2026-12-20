import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExportControls } from '../components/ExportInspector'
import { ExportModal } from '../components/ExportModal'
import { closeExport, startExport } from '../store/exportSession'
import { useStudioStore, useText } from '../store/useStudioStore'
import { timelineAudioCues, type AudioPlan, type Music } from './audio'
import type { CinemaPlayer } from './CinemaView'
import { cropRect, outputSize, clipTiming, type ExportSettings, type ExportFormat } from '../engine/exportSpec'

export default function CinemaExport({player,plan,music,time,speed,volume,playing,duration,waiting,run}:{
  player:CinemaPlayer;plan:AudioPlan;music:Music;time:number;speed:number;volume:number
  playing:boolean;duration:number;waiting:boolean;run:(value:boolean)=>void
}){
  const t=useText()
  const [open,setOpen]=useState(false)
  const [settings,configure]=useState<ExportSettings>(()=>({...useStudioStore.getState().exportSettings,
    aspect:'16:9',resolution:1920,fps:30,audio:true,effects:true,background:'stage',showViewfinder:false}))
  const [bounds,trim]=useState({trimStart:0,trimEnd:1})
  const viewport=useStudioStore(s=>s.viewport)
  const crop=cropRect(viewport,settings.aspect)
  const timeline={duration,speed,loop:true,...bounds}
  const spec={settings,crop,speed,clipDuration:duration,...outputSize(crop,settings.resolution),...clipTiming(timeline,settings.fps)}
  const [problem,report]=useState('')
  const live=useRef(true)
  useEffect(()=>{
    live.current=true
    return ()=>{live.current=false;closeExport()}
  },[])
  async function capture(format:ExportFormat){
    if(player.exporting || waiting)return
    run(false)
    report('')
    player.exporting=true
    const {canvas}=player.stage
    const preview=canvas.width
    const s=useStudioStore.getState()
    const {background,effects}=player.view
    const renderWidth=settings.resolution==='original'?preview:16*Math.ceil(spec.width*viewport.width/crop.width/16)
    let pending:Promise<void>|undefined
    try{
      await startExport(format,{
        scene:{
          canvas, resetCapturePose:()=>player.stage.resetCapturePose(), sampleDeterministic:t=>player.frame(t),
          sampleDeterministicAsync:t=>pending=player.seek(t),
          beginCapture:()=>{
            player.view.background=background && settings.background==='stage'
            player.view.effects=effects && settings.effects!==false
            player.resize(renderWidth)
            return ()=>{if(live.current)player.resize(preview)}
          },
        },
        input:{
          theme:s.theme,stage:{...s.stage,background:background?'studio':'transparent'},settings,springs:false,stillTime:time,
          timeline,viewport,
          extraAudio:settings.audio && volume && (format==='mp4'||format==='webm')
            ? timelineAudioCues(plan,music,spec.start,spec.end,speed,volume) : undefined,
        },
      })
      await pending
    } catch(e) {if(live.current)report(String(e))}
    finally {
      Object.assign(player.view,{background,effects})
      player.exporting=false
      if(live.current){
        try{await player.seek(time);run(playing)}catch(e){report(String(e))}
      }
    }
  }
  return <>
    {(open||settings.showViewfinder) && player.stage.canvas.parentElement && createPortal(
      <div className="cinema-crop" style={{
        left:crop.x/viewport.width*100+'%',width:crop.width/viewport.width*100+'%',
        top:crop.y/viewport.height*100+'%',height:crop.height/viewport.height*100+'%',
      }}>
        <span>{spec.width} × {spec.height}</span>
      </div>,player.stage.canvas.parentElement)}
    <details className="cinema-export" onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary>{t('cinemaExport')}</summary>
      <ExportControls spec={spec} set={patch=>configure(v=>({...v,...patch}))}
        ready={!waiting && spec.frames>0} transparentStage={!player.view.background}
        capture={capture} trim={patch=>trim(v=>({...v,...patch}))}/>
      {problem&&<p role="alert">{problem}</p>}
    </details>
    <ExportModal/>
  </>
}
