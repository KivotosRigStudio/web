import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Music2, Pause, Play, Search, Volume2, VolumeX, X } from 'lucide-react'
import { data, mediaURL, seconds } from '../story/model'
import { musicTable, type TableRow } from '../story/audio'
import { loopRegion, type BgmConfig } from '../engine/StoryBgm'
import { setLevels, useMixer } from '../store/audioSettings'
import { useText } from '../store/useStudioStore'
import './music.css'

const levels=[['master','soundMaster'],['bgm','soundBgm'],['voice','soundVoice'],['sfx','soundFx']] as const
type Song=BgmConfig & {ids:number[]}

function MusicPanel({close}:{close:()=>void}) {
  const t=useText()
  const dialog=useRef<HTMLDialogElement>(null)
  const audio=useRef<HTMLAudioElement>(null)
  const [songs,setSongs]=useState<Song[]>([])
  const [current,select]=useState<Song>()
  const [playing,setPlaying]=useState(false)
  const [loop,setLoop]=useState(true)
  const [word,setWord]=useState('')
  const [error,report]=useState('')
  const mix=useMixer()
  useEffect(()=>{
    const element=dialog.current!, player=audio.current!
    element.showModal()
    const c=new AbortController()
    data<Record<number,TableRow>>('bgm',c.signal).then(rows=>{
      const files=new Map<string,Song>()
      for(const track of Object.values(musicTable(rows))){
        if(!track.path)continue
        const existing=files.get(track.path)
        if(existing)existing.ids.push(track.id)
        else files.set(track.path,{...track,ids:[track.id]})
      }
      const items=[...files.values()]
      setSongs(items)
      select(items.find(item=>item.path===useMixer.getState().custom?.path)??items[0])
    }).catch(e=>{if(!c.signal.aborted)report(String(e))})
    return ()=>{
      c.abort()
      player.pause()
      player.removeAttribute('src')
      player.load()
      useMixer.setState({audition:false})
      element.close()
    }
  },[])
  useEffect(()=>{
    audio.current!.volume=mix.muted?0:Math.min(1,mix.master*mix.bgm*(current?.volume??1))
  },[mix,current])
  const matches=useMemo(()=>{
    const token=word.trim().toLowerCase()
    return songs.filter(song=>(song.ids.join(' ')+' '+song.name).toLowerCase().includes(token))
  },[songs,word])
  function listen(song:Song){
    const player=audio.current!
    report('')
    if(song===current&&playing){player.pause();return}
    if(song!==current||!player.getAttribute('src')){
      select(song)
      player.src=mediaURL(song.path)
      player.currentTime=song.offsetSeconds
    }
    void player.play().catch(e=>{if(e.name!=='AbortError')report(t('songError')+' '+song.name+' · '+e.message)})
  }
  return createPortal(<dialog className="music-panel" ref={dialog} aria-label={t('musicPanel')} onCancel={close}>
    <header><Music2/><strong>{t('musicPanel')}</strong><button aria-label={t('musicClose')} onClick={close}><X/></button></header>
    <div className="music-body">
      <aside>
        <button className="music-mute" aria-pressed={mix.muted} onClick={()=>setLevels({muted:!mix.muted})}>
          {mix.muted?<VolumeX/>:<Volume2/>}{mix.muted?t('unmute'):t('musicMute')}</button>
        {levels.map(([key,title])=><label key={key}>{t(title)}<output>{Math.round(mix[key]*100)}%</output>
          <input type="range" aria-label={t(title)} min={0} max={1} step={.01} value={mix[key]} onChange={e=>setLevels({[key]:+e.target.value})}/>
        </label>)}
        <div className="music-current">{t('currentMusic')}<strong>{mix.custom ? '#'+mix.custom.id+' · '+mix.custom.name : t('originalMusic')}</strong></div>
        <button className="music-reset" disabled={!mix.custom} onClick={()=>useMixer.setState({custom:undefined})}>{t('resetMusic')}</button>
        <small>{t('musicHint')}</small>
      </aside>
      <section>
        <div className="music-search"><Search/><input type="search" placeholder={t('findMusic')} aria-label={t('findMusic')}
          value={word} onChange={e=>setWord(e.target.value)}/><span>{matches.length} {t('tracksUnit')}</span></div>
        <div className="music-list">
          {matches.map(song=><button key={song.path} aria-pressed={current===song} onClick={()=>listen(song)}>
            {current===song&&playing?<Pause/>:<Play/>}<span>{song.ids.join(' / ')}</span>
            <b>{song.name.replace(/\.ogg$/i,'')}</b><time>{seconds(song.duration)}</time>
          </button>)}
          {songs.length>0&&!matches.length&&<p>{t('noSong')}</p>}
        </div>
        {error&&<p role="alert">{error}</p>}
        <div className="music-preview">
          <strong>{current && '#'+current.id+' · '+current.name}</strong>
          <label><input type="checkbox" checked={loop} onChange={e=>setLoop(e.target.checked)}/> {t('loop')}</label>
          <button disabled={!current} onClick={()=>{
            if(!current)return
            useMixer.setState({custom:{...current,manualLoop:loop&&current.manualLoop,sourceLoop:loop},audition:false})
            close()
          }}>{t('setMusic')}</button>
        </div>
        <audio ref={audio} controls preload="none" loop={loop} onPlay={()=>{setPlaying(true);useMixer.setState({audition:true})}}
          onPause={()=>{setPlaying(false);useMixer.setState({audition:false})}}
          onTimeUpdate={e=>{
            const region=loop&&current&&loopRegion(current)
            if(region&&region.manual&&e.currentTarget.currentTime>=region.end)e.currentTarget.currentTime=region.begin
          }}/>
      </section>
    </div>
  </dialog>,document.body)
}

export function MusicButton(){
  const t=useText()
  const [open,setOpen]=useState(false)
  const active=useMixer(m=>m.custom)
  useEffect(()=>{
    const hide=()=>{setOpen(false);useMixer.setState({audition:false})}
    window.addEventListener('hashchange',hide)
    return ()=>window.removeEventListener('hashchange',hide)
  },[])
  return <>
    <button className="studio-music" title={active ? '#'+active.id+' · '+active.name : t('musicPanel')} aria-label={t('musicLibrary')} aria-pressed={!!active} onClick={()=>setOpen(true)}>
      <Music2 size={16}/><span>{t('navMusic')}</span>
    </button>
    {open&&<MusicPanel close={()=>setOpen(false)}/>}
  </>
}
