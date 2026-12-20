import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Box, ChevronRight, Search } from 'lucide-react'
import { data } from './model'
import { cinemaFor, cinemaScenes, standaloneCuts, type AssetHeader, type Field, type TimelineCatalog } from './timeline'
import { useStudioStore, useText } from '../store/useStudioStore'
import { useModelLabel } from '../components/shared'
import { sceneInfo } from '../components/recast/sceneLabels'
import { cinemaTitle, cinemaCover } from './cinemaNames'

export type FieldAction={slot:number;type:string;target_id:number;season:number;interaction_id:number;condition:string}
export type Fields={calls:Field[];sequences:Record<number,FieldAction[]>}

export default function MediaLibrary({tab,hidden}:{tab:string;hidden:boolean}) {
  const [assets,setAssets]=useState<AssetHeader[]>([])
  const [scenes,setScenes]=useState<Awaited<ReturnType<typeof cinemaScenes>>>()
  const label=useModelLabel(),lang=useStudioStore(s=>s.language),tr=useText()
  const categories={field:tr('fieldScenes'),story:tr('storyScenes'),recast:tr('canRecast'),fixed:tr('fixedCast'),segment:tr('standalone')}
  type Category=keyof typeof categories
  const [word,setWord]=useState('')
  const [type,setType]=useState<Category|''>(tab==='field'?'field':'')
  const [error,setError]=useState('')
  const [page,setPage]=useState(0)
  useEffect(()=>{
    const c=new AbortController()
    const fetchItems=async()=>{
      const [catalog,entries,cuts]=await Promise.all([data<TimelineCatalog>('timelines',c.signal),cinemaScenes(),standaloneCuts()])
      if(c.signal.aborted)return
      setScenes(entries)
      setAssets([...catalog.assets,...cuts])
    }
    void fetchItems().catch(e=>{if(!c.signal.aborted)setError(String(e))})
    return ()=>c.abort()
  },[])
  useEffect(()=>{
    if(hidden)return
    function shortcut(e:KeyboardEvent){
      if(e.key!=='/'||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||
        (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,dialog,[contenteditable]')))return
      e.preventDefault()
      const input=document.querySelector<HTMLInputElement>('.media-library input[type=search]')
      input?.focus()
      input?.select()
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[hidden])
  const title=tr('navCinema')
  const rows=useMemo(()=>{
    if(!scenes)return []
    return assets.flatMap(t=>{
      if(!t.current||!t.duration)return []
      const entry=cinemaFor(t,scenes)
      if(!entry?.parts.length)return []
      const roles=[...new Set(entry.parts.flatMap(p=>p.seats.map(s=>s.actor)))]
      const actors=[...new Set([...roles,...t.web.flatMap(p=>p.actor?[p.actor]:[])])]
      const tag:Category=roles.length?'recast':'fixed'
      const name=cinemaTitle(t,entry,lang)
      const segment=!scenes.has(t.id)
      const cover=cinemaCover(t.id,sceneInfo.get(entry.parts[0].id)?.index)
      return [{id:t.id,title:name,tag,cover,
        text:[t.id,name,cinemaTitle(t,entry),t.name,...actors,...actors.map(label),...t.stages.flatMap(p=>[p.id,...p.roles]),
          ...t.web.map(p=>p.name),...t.stories.map(s=>s.group_id),...t.field.map(f=>f.target_id),
          /highlander/i.test(t.name)?'海兰德 海兰达 光 望 双子 CH0242 CH0243':''].join(' '),
        line:[t.duration.toFixed(2)+' s',t.id===5026236?tr('nightHint'):'',
          actors.map(label).join(' / ')].filter(Boolean).join(' · '),
        badges:[...(t.stories.length?['story']:[]),...(t.field.length?['field']:[]),...(segment?['segment']:[])] as Category[],
        order:/highlander/i.test(t.name)?0:segment?4:/ScCutScene|Rakshir/i.test(t.name)?1:roles.length?2:3}]
    }).sort((a,b)=>a.order-b.order||a.id-b.id)
  },[assets,scenes,label,lang])
  const counts=useMemo(()=>{
    const map=new Map<Category,number>()
    for(const row of rows) for(const k of [row.tag,...row.badges])map.set(k,(map.get(k)||0)+1)
    return map
  },[rows])
  const query=word.toLowerCase().trim().split(/\s+/)
  const matching=rows.filter(r=>(!type||type===r.tag||r.badges.includes(type)) && query.every(q=>r.text.toLowerCase().includes(q)))
  const change=(k:Category|'')=>{setPage(0);setType(k)}
  const pages=Math.ceil(matching.length/48)
  return <main hidden={hidden} className="workspace media-library">
    <aside className="categories panel">
      <div className="pane-title"><Box/>{title}</div>
      <div className="type-list">
        <button aria-pressed={!type} onClick={()=>change('')}>{tr('allScenes')}<small>{rows.length}</small></button>
        {[...counts].map(([k,n])=><button key={k} aria-pressed={type===k} onClick={()=>change(k)}>{categories[k]}<small>{n}</small></button>)}
      </div>
    </aside>
    <section className="catalog panel">
      <div className="searchbar"><h1>{type ? categories[type] : title}<small>{matching.length}</small></h1>
        <label className="search"><Search/><input type="search" placeholder={tr('nameQuery')} aria-label={tr('nameQuery')}
          value={word} onChange={e=>{setPage(0);setWord(e.target.value)}}/></label></div>
      <div className="media-list" key={page+word+type}>
        {!matching.length && <div className="empty">{error || (rows.length?tr('noMatch'):tr('readingCatalog'))}
          {type && word && rows.length>0 && <button className="secondary" onClick={()=>change('')}>{tr('searchAll')}</button>}
        </div>}
        {matching.slice(page*48,(page+1)*48).map(v=><a key={v.id} href={'#timeline/'+v.id} className="media-item">
          {v.cover?<span className={'cinema-cover '+v.cover.sheet} style={{backgroundPosition:v.cover.position}}/>:
            <span className="category-icon"><Box/></span>}
          <span className="row-main"><strong>{v.title}</strong><span className="subtle" title={v.line}>{v.line}</span></span>
          <span className="tags">{v.badges.map(b=><span key={b}>{categories[b]}</span>)}<span>{categories[v.tag]}</span></span>
          <ChevronRight/>
        </a>)}
      </div>
      <footer className="pagination"><span>{matching.length} {tr('records')}</span>
        <button className="icon" aria-label={tr('prevPage')} disabled={page===0} onClick={()=>setPage(page-1)}><ArrowLeft/></button>
        {pages?page+1:0} / {pages}
        <button className="icon" aria-label={tr('nextPage')} disabled={page+1>=pages} onClick={()=>setPage(page+1)}><ArrowRight/></button>
      </footer>
    </section>
  </main>
}
