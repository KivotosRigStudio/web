import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowLeft, Box, Moon, Sun } from 'lucide-react'
import { StudioModes } from '../components/StudioModes'
import { useMixer } from '../store/audioSettings'
import { LanguagePicker } from '../components/TopBar'
import { useStudioStore, useText } from '../store/useStudioStore'
import libraryStyles from './story.css?inline'
import playerStyles from './player.css?inline'
import mediaStyles from './media.css?inline'

const MediaLibrary = lazy(()=>import('./MediaLibrary'))
const MediaPlayer = lazy(()=>import('./MediaPlayer'))

function route() {
  const [section,id]=location.hash.slice(1).split('/')
  const tab=section==='field'?'field':'timeline'
  return {tab,id:section===tab?Number(id)||0:0}
}

export default function StoryApp({ integrated=false }:{integrated?:boolean}) {
  const t=useText()
  const [{tab,id},setRoute]=useState(route)
  const theme=useStudioStore(s=>s.theme)
  useEffect(()=>{
    if (!id) return
    useMixer.setState({custom:undefined})
    return ()=>useMixer.setState({custom:undefined})
  },[tab,id])
  useEffect(()=>{
    const onHash=()=>setRoute(route())
    window.addEventListener('hashchange',onHash)
    return ()=>window.removeEventListener('hashchange',onHash)
  },[])
  return <>
    <style>{libraryStyles + playerStyles + mediaStyles}</style>
    <header className="studio-header panel">
      <a className="brand" href={integrated?'#studio':'#timeline'}><img src={import.meta.env.BASE_URL+'halo.svg'} alt=""/>
        <span>KIVOTOS <b>RIG</b><small>STUDIO</small></span></a>
      {integrated ? <StudioModes active={tab}/> : <nav className="studio-modes">
        <a href="#timeline" aria-current="page"><Box/>{t('navCinema')}</a>
      </nav>}
      <div className="story-tools">
        {!!id && <a href="#timeline" className="secondary back" aria-label={t('returnCatalog')}>
          <ArrowLeft/><span>{t('returnCatalog')}</span></a>}
        <LanguagePicker/>
        {integrated && <button className="icon" aria-label={t(theme==='light'?'dark':'light')}
          onClick={()=>useStudioStore.getState().toggleTheme()}>{theme==='light'?<Moon/>:<Sun/>}</button>}
      </div>
    </header>
    <Suspense fallback={<div className="empty">{t('loadingScene')}</div>}>
      <MediaLibrary tab={tab} hidden={!!id}/>
      {!!id && <MediaPlayer key={tab+id} tab={tab} id={id}/>}
    </Suspense>
  </>
}
