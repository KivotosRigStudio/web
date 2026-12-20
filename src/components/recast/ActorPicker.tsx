import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check, ChevronRight, Dices, Search, SlidersHorizontal, Star, TriangleAlert, X } from 'lucide-react'
import { schoolLabels } from '../../i18n/schools'
import { exDonorForMotion } from '../../engine/jpRoster'
import { emptyActorFilters, extraOutfitTags, matchingActors, modelLabel, normalizeSearch, variantLabel, type ActorFilters } from '../../services/catalogSearch'
import { donorPartAvailable, type BorrowedPart } from '../../services/donorParts'
import { useStudioStore as store, useText } from '../../store/useStudioStore'
import { PickerFace, useModelLabel } from '../shared'
import './actorPicker.css'

type Scope = 'all' | 'latest' | 'favorites'
type Group = keyof ActorFilters
type View = { query:string; scope:Scope; top:number; limit:number; onlyAvailable:boolean; filters:ActorFilters }
type PickerProps = {
  target: string
  context?: string
  selected?: string
  choose: (id:string)=>void
  quickMotion?: (id:string)=>(()=>void) | undefined
  available?: ReadonlySet<string>
  includeLocal?: boolean
  part?: BorrowedPart | 'head' | 'actor'
  receiver?: string
  seat?: {actor:string; scene?:string; family?:number}
  locked?: boolean
  hint?: string
  choices?: Record<string,string>
  inputRef?: RefObject<HTMLInputElement | null>
  close?: ()=>void
}

// Each purpose remembers its search and scroll. The facet selections and favorites are shared.
const views = new Map<string,View>()
const batch = 48
const tabs = ['all','latest','favorites'] as const
const groups = ['schools','outfits','types','abilities'] as const

export function ActorList({target,context,selected,choose,quickMotion,available,includeLocal=true,part,receiver,seat,locked,hint,choices,inputRef,close}:PickerProps) {
  const t=useText(), lang=store(s=>s.language), currentPicker=store(s=>s.ui.actorPicker)
  const models=store(s=>s.models), files=store(s=>s.localFiles)
  const favorites=store(s=>s.favorites), recent=store(s=>s.recentPicks)
  const filters=store(s=>s.ui.actorFilters??emptyActorFilters)
  const actor=store(s=>s.slots.find(m=>m.id===s.activeId))
  const body=receiver??actor?.actor??''
  const scene=seat?seat.scene:actor?.recast?.scene
  const original=seat?.actor??actor?.recast?.originalActor??actor?.motion
  const grade=!!part&&(part!=='actor'||!!scene?.startsWith('model/')||seat?.family!==undefined)
  const [matrix,setMatrix]=useState<typeof import('../../services/recastCompatibility')|null>()
  useEffect(()=>{
    if(grade)void import('../../services/recastCompatibility').then(setMatrix,()=>setMatrix(null))
  },[grade])
  const ref=useRef<HTMLInputElement>(null), input=inputRef??ref
  const grid=useRef<HTMLDivElement>(null)
  const [expanded,expand]=useState(false)
  const memory=target+'/'+(context??actor?.id??'')
  const [view,setView]=useState<View>(()=>views.get(memory)??{
    query:'',scope:'all',top:0,limit:batch,onlyAvailable:false,filters,
  })
  const {query,scope,onlyAvailable}=view
  const patch=(values:Partial<View>)=>{
    const next={...view,top:0,limit:batch,filters,...values}
    views.set(memory,next)
    setView(next)
  }
  const setFilters=(filters:ActorFilters,extra:Partial<View>={})=>{
    store.getState().updateUI({actorFilters:filters})
    patch({...extra,filters})
  }
  const clear=()=>setFilters(emptyActorFilters,{query:'',scope:'all',onlyAvailable:false})
  useLayoutEffect(()=>{
    if (grid.current) grid.current.scrollTop=view.filters===filters?view.top:0
  },[query,scope,filters,onlyAvailable,matrix])
  useLayoutEffect(()=>{
    if (close && !window.matchMedia('(pointer: coarse)').matches) {
      input.current?.focus({preventScroll:true})
      input.current?.select()
    }
  },[])
  useLayoutEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if(e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented||!grid.current?.offsetWidth||
          document.querySelector('dialog[open]')||(!close&&currentPicker))return
      if(e.key==='Escape' && (expanded||close)){
        e.preventDefault()
        e.stopPropagation()
        if(expanded)expand(false)
        else close?.()
      }
      if(e.key==='/' && !(e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,textarea,select')))){
        e.preventDefault()
        e.stopPropagation()
        input.current?.focus()
        input.current?.select()
      }
    }
    document.addEventListener('keydown',onKey,true)
    return ()=>document.removeEventListener('keydown',onKey,true)
  },[close,expanded,input,currentPicker])

  const byId=useMemo(()=>new Map(models.map(m=>[m.id,m])),[models])
  const tags=useMemo(()=>extraOutfitTags(models,['NPC']),[models])
  const local=useMemo(()=>includeLocal ? Object.keys(files).filter(id=>id.startsWith('local:')&&!id.startsWith('local:motion:')) : [],[files,includeLocal])
  const total=available?models.filter(m=>available.has(m.id)).length:models.length+local.length
  const ids=useMemo(()=>{
    const found=matchingActors(models,query,filters).filter(m=>!available||available.has(m.id)).map(m=>m.id)
    if(!available&&!filters.schools.length&&!filters.outfits.length&&!filters.abilities.length&&
        (!filters.types.length||filters.types.includes('local'))){
      const words=normalizeSearch(query).split(' ')
      for(const id of local) if(words.every(w=>normalizeSearch(files[id].name).includes(w)))found.unshift(id)
    }
    if(scope==='all')return found
    const matches=new Set(found)
    return (scope==='favorites'?favorites:recent).filter(id=>matches.has(id))
  },[models,query,filters,available,local,files,scope,favorites,recent])

  const candidates=ids.map(id=>{
    const model=byId.get(id)
    const gear=part==='weapon'||part==='halo'
    const support=gear?donorPartAvailable(part,id,model?.url):undefined
    const fit=grade && part && (!gear||support!==undefined) ? matrix?.pickerFit(part,id,body,scene,original,seat?.family) : undefined
    const reason=support===false ? t(part==='weapon'?'noSeparateWeapon':'noSeparateHalo')
      : fit?.blocked ? t(part==='actor'?'unsupportedActor':'unsupportedPart') : ''
    const untested=(gear&&support===undefined)||(grade&&matrix===null)
    const warning=reason || (fit?.risk?t('previewRisk'):untested?t('unknownFit'):'')
    const rating=fit?.rating
    const detail=rating && (rating.grade+' · '+(lang==='zh'?rating.detail:rating.reason))
    return {id,model,reason,warning,detail,risk:fit?.risk&&!reason}
  })
  const restrict=grade
  const visible=onlyAvailable&&restrict?candidates.filter(c=>!c.reason):candidates
  const pool=visible.filter(c=>c.id!==selected&&!c.reason&&!c.warning)
  const headers={schools:t('school'),outfits:t('filterOutfits'),types:t('filterTypes'),abilities:t('filterAssets')}
  const options:Record<Group, Record<string,string>>={
    schools:Object.fromEntries(Object.entries(schoolLabels).map(([k,v])=>[k,v[lang]])),
    outfits:Object.fromEntries(tags.map(tag=>[tag,variantLabel(tag,lang)])),
    types:{ student:t('studentType'),npc:variantLabel('NPC',lang),...(local.length||filters.types.includes('local')?{local:t('localType')}:{}) },
    abilities:{ex:t('hasEx'),weapon:t('separateWeapon'),halo:t('separateHalo'),props:t('hasProps')},
  }
  const chips=groups.flatMap(group=>filters[group].map(key=>({group,key,name:options[group][key]??key})))
  const count=chips.length+Number(onlyAvailable&&restrict)
  const toggle=(group:Group,key:string)=>{
    const selected=filters[group]
    setFilters({...filters,[group]:selected.includes(key)?selected.filter(k=>k!==key):[...selected,key]})
  }
  const reset=()=>setFilters(emptyActorFilters,{onlyAvailable:false})
  const pick=(id:string)=>{
    input.current?.blur()
    choose(id)
    close?.()
  }
  return <div className="actor-list" data-target={target}>
    {hint&&<small className="actor-hint">{hint}</small>}
    {grade&&matrix===null&&<small role="alert" className="actor-hint">{t('fitUnavailable')}</small>}
    {choices&&<div className="actor-choices">{Object.entries(choices).map(([k,name])=>
      <button key={k} data-source={k} aria-pressed={selected===k} onClick={()=>pick(k)}>{name}</button>)}</div>}
    <div className="actor-tools">
      <label className="cast-search"><Search size={15}/>
        <input ref={input} type="search" value={query} placeholder={t('castQuery')} aria-label={t('findActor')}
          aria-keyshortcuts="/" onChange={e=>patch({query:e.target.value})}/>
        {query?<button type="button" aria-label={t('clearSearch')} onClick={()=>{patch({query:''});input.current?.focus()}}><X size={14}/></button>:<kbd>/</kbd>}
      </label>
      <button className="actor-filter-button" aria-expanded={expanded} aria-label={t('actorFilters')} data-active={!!count}
        onClick={()=>{input.current?.blur(); expand(!expanded)}}><SlidersHorizontal size={15}/>{t('actorFilters')}{count>0&&<b>{count}</b>}</button>
    </div>
    <div className="actor-tabs">
      {tabs.map(key=><button key={key} aria-pressed={scope===key} onClick={()=>patch({scope:key})}>{t(key)}</button>)}
      <span aria-live="polite" aria-label={t('actorCount')}>{visible.length}{visible.length!==total&&<small> / {total}</small>}</span>
      <button className="actor-random" disabled={locked||!pool.length||(grade&&!matrix)}
        title={locked?t('lockHint'):pool.length?t('randomActor'):t('noRandom')} aria-label={t('randomActor')}
        onClick={()=>pick(pool[Math.floor(Math.random()*pool.length)].id)}><Dices size={16}/></button>
    </div>
    {count>0&&!expanded&&<div className="actor-tags">
      {chips.slice(0,2).map(({group,key,name})=><button key={group+key} title={name} onClick={()=>toggle(group,key)}><span>{name}</span><X size={12}/></button>)}
      {onlyAvailable&&restrict&&chips.length<2&&<button onClick={()=>patch({onlyAvailable:false})}><span>{t('onlyAvailable')}</span><X size={12}/></button>}
      {count>2&&<button onClick={()=>expand(true)}>+{count-2}</button>}
      <button aria-label={t('filterDefault')} title={t('filterDefault')} onClick={reset}><X size={15}/></button>
    </div>}
    <div className="actor-results">
      <div className="cast-grid" ref={grid} aria-hidden={expanded||undefined} onScroll={e=>{
        const el=e.currentTarget
        const next={...view,filters,top:el.scrollTop}
        if(view.limit<visible.length&&el.scrollTop+el.clientHeight>=el.scrollHeight-96){
          next.limit+=batch
          setView(next)
        }
        views.set(memory,next)
      }}>
        {grade&&matrix===undefined?<small role="status">{t('loading')}</small>:visible.slice(0,view.limit).map(({id,model,reason,warning,detail,risk})=>{
          const name=model?.names[lang]??files[id]?.name??id
          const outfit=model?model.tags.map(v=>variantLabel(v,lang)).join(' / '):t('localType')
          const ex=!!model && !!exDonorForMotion(id)
          const play=quickMotion?.(id)
          const full=model?modelLabel(model,lang):name
          const title=[full,model?.names.en,id,ex?t('hasEx'):'',warning,detail].filter(Boolean)
          return <div key={id} className="actor-item">
            <button type="button" className="actor-card" data-actor={id} aria-pressed={selected===id} disabled={!!reason}
              aria-label={full+(warning?' · '+warning:'')} title={[...new Set(title)].join(' · ')} onClick={()=>pick(id)}>
              <PickerFace id={id}/>
              <span className="actor-name"><strong>{name}</strong><small data-warning={!!warning&&!risk}>
                {risk&&<TriangleAlert size={12} aria-label={warning}/>}{risk?outfit:warning||outfit}
              </small></span>
              {selected===id?<Check className="actor-marker" size={12}/>:ex&&<b className="actor-ex">EX</b>}
            </button>
            {play&&<button type="button" className="actor-quick-motion" data-motion={id}
              title={t('quickMotion')+' · '+full} aria-label={t('pairMotion')+' · '+full}
              onClick={()=>{input.current?.blur();play()}}>{t('pairMotion')}</button>}
            {model&&<button type="button" className="cast-star" title={t('favorites')+' · '+full} aria-label={t('favorites')+' '+full}
              aria-pressed={favorites.includes(id)} onClick={()=>store.getState().favorite(id)}><Star size={13} fill={favorites.includes(id)?'currentColor':'none'}/></button>}
          </div>
        })}
        {(!grade||matrix!==undefined)&&!visible.length&&<div className="actor-empty" role="status">{t('noModels')}
          <button onClick={clear}>{t('clearConditions')}</button></div>}
      </div>
      {expanded&&<div className="actor-filter">
        <div className="actor-facets">
          {groups.map(group=><section key={group}><strong>{headers[group]}</strong>
            <div>{Object.entries(options[group]).map(([key,name])=><button key={key} aria-pressed={filters[group].includes(key)}
              onClick={()=>toggle(group,key)}>{name}</button>)}</div>
          </section>)}
          {restrict&&<label><input type="checkbox" checked={onlyAvailable} onChange={e=>patch({onlyAvailable:e.target.checked})}/>{t('onlyAvailable')}</label>}
        </div>
        <div className="actor-filter-foot"><button disabled={!count} onClick={reset}>{t('filterDefault')}</button>
          <button onClick={()=>expand(false)}>{t('filterResults')} · {visible.length}</button></div>
      </div>}
    </div>
    {!expanded&&visible.slice(0,view.limit).some(c=>c.risk)&&<small className="actor-legend">
      <TriangleAlert size={12} aria-hidden="true"/>{t('riskLegend')}
    </small>}
  </div>
}

export function ActorButton({title,children,className='model-trigger',disabled,pressed,...props}:PickerProps & {
  title:string;children?:ReactNode;className?:string;disabled?:boolean;pressed?:boolean
}) {
  const id=useId(), t=useText(), label=useModelLabel()
  const trigger=useRef<HTMLButtonElement>(null)
  const active=store(s=>s.activeId)
  const multi=store(s=>s.slots.length>1)
  const heading=multi&&!props.seat&&(props.part||props.target.startsWith('face-'))?t('slot')+' '+active+' · '+title:title
  const scene=store(s=>s.slots.find(v=>v.id===active)?.recast?.scene)
  const context=props.context??[scene,active].join('/')
  const identity=id+'/'+props.target+'/'+context
  const open=store(s=>s.ui.actorPicker===identity)
  function close() {
    store.getState().updateUI({actorPicker:undefined})
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}))
  }
  useLayoutEffect(()=>()=> {
    if(store.getState().ui.actorPicker===identity)store.getState().updateUI({actorPicker:undefined})
  },[identity])
  const panel=open && trigger.current?.closest('.panel')
  const current=props.choices?.[props.selected??'']??(props.selected&&label(props.selected))
  return <>
    <button ref={trigger} type="button" className={className} data-picker={props.target} title={title+(current?' · '+current:'')}
      disabled={disabled} aria-label={title} aria-expanded={open} aria-pressed={pressed} onClick={()=>{
        if(open)close()
        else store.getState().updateUI({actorPicker:identity})
      }}>
      {children??<>{props.selected&&!props.choices?.[props.selected]&&<PickerFace id={props.selected}/>}
        <span>{current||t('choose')}</span><ChevronRight size={15}/></>}
    </button>
    {panel&&createPortal(<div className="actor-sheet" role="region" aria-label={heading}>
      <header><button aria-label={t('actorBack')} onClick={close}><ArrowLeft size={18}/></button>
        <div><b title={heading}>{heading}</b><small>{current||t('selectOutfit')}</small></div>
        <button aria-label={t('cancel')} onClick={close}><X size={17}/></button>
      </header>
      <ActorList key={identity} {...props} context={context} close={close}/>
    </div>,panel)}
  </>
}
