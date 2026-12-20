import { ArrowLeft, ChevronLeft, ChevronRight, Clapperboard, LoaderCircle, RotateCcw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { storyTime } from '../../engine/RecastTrack'
import { exDonorForMotion } from '../../engine/jpRoster'
import { recast } from '../../services/recast'
import type { RecastEntry } from '../../services/recastIndex'
import { useActiveSlot, useStudioStore as store, useText } from '../../store/useStudioStore'
import { IconButton, SelectBox, useModelLabel } from '../shared'
import { ActorButton } from './ActorPicker'
import { Browser, Preview } from './Browser'
import { emptyActorFilters, matchingActors } from '../../services/catalogSearch'
import { nativeActuation } from '../../services/nativeActuation'
import { motionLabel } from '../../i18n/nativeActuation'
import { CastPanel } from './CastPanel'
import { Lineup, currentLineup, lineupPart } from './Lineup'
import { PickupControls } from './ViewControls'
import { useLabels, type Label } from './labels'
import { actionLabel } from './motionLabels'
import { cardsFor, carryCast, categoryFor, inMotionGroup, loadEntries, matches, motionGroup, sectionFor, sections, type MotionGroup,
  type Card, type Category, type Section } from './library'
import './recast.css'

type MotionView = {
  category: Category; group: MotionGroup; query: string; source: string; hideNonBody: boolean
  director: string; browsing: boolean; scroll: {top:number;limit:number;offset:number}
}
let lastMotionView: MotionView | undefined
type Page = 'browse' | 'stage' | 'lineup' | 'pick'
type Load = { key: string; entries?: RecastEntry[]; failed?: boolean }

function useCatalog(category: Category, enabled: boolean, composing: boolean) {
  const models = store(s => s.models), lang = store(s => s.language)
  const [result, setResult] = useState<Load>()
  const [revision, reload] = useState(0)
  const key = [category, lang, revision, composing].join('/')
  useEffect(() => {
    if (!enabled) return
    let live = true
    void loadEntries(category, composing).then(
      entries => { if (live) setResult({ key, entries }) },
      () => { if (live) setResult({ key, failed: true }) },
    )
    return () => { live = false }
  }, [enabled, category, key, composing])
  const entries = result?.key === key ? result.entries : undefined
  const cards = useMemo(() => entries ? cardsFor(entries, category, models, lang) : [], [entries, models, lang, category])
  return { cards, loading: enabled && key !== result?.key, failed: key === result?.key && result.failed,
    retry: () => reload(n => n + 1) }
}

function Loading() {
  const l = useLabels()
  return <p role="status" className="rc-loading"><LoaderCircle size={15} className="spin" />{l('loading')}</p>
}

export default function RecastLibrary() {
  const startup = store(s => s.slots[0]?.jpStartup)
  return (
    <section className="rc-library">
      {startup === 'loading' ? <Loading /> : <Workspace linkFailed={startup === 'failed'} />}
    </section>
  )
}

function Workspace({ linkFailed }: { linkFailed: boolean }) {
  const t = useText(), l = useLabels()
  const slot = useActiveSlot()
  const scene = slot.recast?.scene
  const [seed, setSeed] = useState('')
  const [trial, setTrial] = useState(false)
  const [trialMotion, setTrialMotion] = useState(false)
  const [matrix, setMatrix] = useState<typeof import('../../services/recastCompatibility')>()
  const native = scene?.startsWith('model/') === true
  useEffect(() => {
    if (native) void recast.compatibility().then(setMatrix, () => report('catalogError'))
  }, [native])
  const rating = native && scene ? matrix?.compatibility(scene, slot.actor) : undefined
  const jump = store(s => s.ui.recastBrowse)
  const local = import.meta.env.LOCAL_PLAYER
  const dedicated = local && (jump === 'ex' || jump === 'furniture' || jump === 'groups')
  const label = useModelLabel()
  const [previous] = useState(()=>local && jump==='model' ? lastMotionView : undefined)
  const [hideNonBody,setHideNonBody] = useState(previous?.hideNonBody??false)
  const [group,setGroup] = useState<MotionGroup>(previous?.group??'all')
  const [source,setSource] = useState(previous?.source??'')
  const [solo,setSolo] = useState<{scene:string; rig:string; id:string; category:Category; time:number; query:string; source:string}>()
  const [size,setSize] = useState('all')
  const [page, setPage] = useState<Page>(() => previous?.browsing ? 'browse' : jump === 'lineup' ? 'lineup' : scene && (!jump || (categoryFor(slot)===jump && scene!=='group/lineup') ||
    jump==='model' && !['groups','ex','furniture','performances'].includes(categoryFor(slot))) ? 'stage' : 'browse')
  const [category, setCategory] = useState<Category>(() => page==='stage' ? categoryFor(slot) : previous?.category ?? (jump === 'lineup' ? 'model' : jump ?? categoryFor(slot)))
  const draft = store(s => s.ui.lineupDraft)
  const parts = draft ?? currentLineup(store.getState().slots)
  const setParts = (lineupDraft: typeof parts) => store.getState().updateUI({ lineupDraft })
  const [part, setPart] = useState(0)
  const [query, setQuery] = useState(previous?.query??'')
  const [director, setDirector] = useState(previous?.director??'')
  const [keep, setKeep] = useState(jump === 'formation' || jump === 'model')
  const clipBrowser = store(s => s.ui.clipBrowser)
  useEffect(() => {
    if (!clipBrowser) return
    setPage(scene==='group/lineup' && jump==='lineup' ? 'lineup' : 'browse')
    store.getState().updateUI({clipBrowser:undefined})
  }, [clipBrowser,scene,jump])
  const [chain, setChain] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, report] = useState<Label | undefined>(linkFailed ? 'linkError' : undefined)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const stage = page === 'stage' && !!scene
  useEffect(() => {
    if (page === 'stage' && !scene) setPage('browse')
  }, [page, scene])
  const mixed = scene === 'group/lineup'
  const composing = page === 'pick'
  const section = composing || page === 'lineup' ? 'lineup' : sectionFor(category)
  const catalog = useCatalog(category, page !== 'lineup' && !(stage && mixed), composing)
  const lang = store(s => s.language)
  const choices = useMemo(() => {
    const choices = new Map<string, string>()
    for (const c of catalog.cards) for (const d of c.directors ?? []) {
      if (choices.has(d.name)) continue
      const name = actionLabel(local && lang==='zh' ? d.name : d.name.replace(/^Timeline_/i, '').replace(/^(CH\d+)_/i, '$1 '), lang)
      choices.set(d.name, d.duration.toFixed(2) + ' s · ' + name)
    }
    return choices
  }, [catalog.cards, lang, local])
  const filter = category === 'cutins' ? director : ''
  const sources = useMemo(()=>new Set(catalog.cards.flatMap(c=>c.actors[0]?[c.actors[0]]:[])),[catalog.cards])
  const matched = useMemo(() => matches(catalog.cards, query, filter).filter(c =>
    (!source || c.actors[0]===source) && (size==='all' || (size==='solo')===(c.roles.length===1))),
    [catalog.cards, query, filter, source, size])
  const modelView=local && category==='model' && !composing
  const results = useMemo(()=>{
    const rows=matched.filter(c=>(!hideNonBody || !c.nativeScope) && (!modelView || inMotionGroup(c.name,group)))
    if (source && modelView && group==='all') rows.sort((a,b)=>motionGroup(a.name).localeCompare(motionGroup(b.name)))
    return rows
  },[matched,hideNonBody,modelView,source,group])
  const container = useRef<HTMLDivElement>(null)
  const scroll = useMemo(() => previous && previous.category===category && previous.query===query &&
    previous.group===group && previous.source===source && previous.director===director && previous.hideNonBody===hideNonBody
    ? previous.scroll : { top:0, limit:0, offset:0 }, [previous,category,query,director,source,size,hideNonBody,group])
  useLayoutEffect(()=>{
    if(local && jump==='model' && (page==='browse'||page==='stage'))
      lastMotionView={category,query,source,director,group,hideNonBody,scroll,browsing:page==='browse'}
  },[local,jump,category,query,source,director,group,hideNonBody,scroll,page])
  useLayoutEffect(() => {
    if (container.current) container.current.scrollTop = stage ? 0 : scroll.offset
  }, [stage, page, scene, scroll, catalog.loading])
  const sourceUrl = store(s => s.models.find(m => m.id === slot.motion)?.url)
  const nativeScope = native && slot.recast?.nativeClip ? nativeActuation(slot.motion, slot.recast.nativeClip, sourceUrl) : undefined
  const donor = jump === 'ex' && !stage ? exDonorForMotion(slot.motion) : undefined
  const fromMotion = donor && catalog.cards.find(c => c.id === 'ex/' + donor.cutins[0]?.shot.id)
  const sourceShot=source && !dedicated && exDonorForMotion(source)?.cutins[0]?.shot.id
  const currentB=slot.recast?.originalActor??slot.motion
  const card = stage ? catalog.cards.find(c => c.id === scene) : undefined
  const playable = stage ? results.filter(c => !c.missingActor) : []
  const index = stage ? playable.findIndex(c => c.id === scene) : -1

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setBusy('')
    report(undefined)
  }
  function browse(next: Category, picking = false) {
    cancel()
    if (category !== next && (!local || picking)) setQuery('')
    setCategory(next)
    setPage(picking ? 'pick' : 'browse')
  }
  function detail() {
    cancel()
    const next = categoryFor(slot)
    if (category !== next && !local) setQuery('')
    setCategory(next)
    setPage('stage')
  }
  function editLineup() {
    cancel()
    setQuery('')
    setPage('lineup')
  }

  async function perform(id: string, start: (signal: AbortSignal) => ReturnType<typeof recast.play>,
    next?: Category, focus?: string) {
    cancel()
    const control = new AbortController()
    pending.current = control
    setBusy(id)
    try {
      const seats = await start(control.signal)
      if (control.signal.aborted) return
      const s = store.getState()
      if (s.slots.some(m => m.recast?.background || m.exCamera)) {
        s.setStage({ background: 'studio' })
        s.setExport({ background: 'stage' })
      }
      const target = focus && seats.find(seat => seat.role === focus)
      if (target) s.focusSlot(target.slot)
      if (local && jump==='model' && id.startsWith('ex/')) {
        location.hash='ex'
        return
      }
      if (next === 'model') next = categoryFor(s.slots[0])
      if (next && next !== category) {
        setCategory(next)
        setSource(solo?.id===id ? solo.source : '')
        setQuery(solo?.id===id ? solo.query : '')
      }
      setPage('stage')
    } catch (e) {
      if (!control.signal.aborted && (e as Error)?.name !== 'AbortError') report('playError')
    } finally {
      if (pending.current === control) {
        pending.current = null
        setBusy('')
      }
    }
  }

  function open(row: Card, preserve = keep) {
    const s = store.getState()
    const cast = preserve ? carryCast(s.slots, s.activeId, row.id, row.roles, local) : {}
    const comparing = local && (row.source==='model' || row.source==='motion') && row.roles.length===1
    return perform(row.id, signal => category === 'formation'
      ? recast.pickup(row.id, undefined, { ...cast, signal })
      : recast.play(row.id, { ...cast, signal, playing: comparing ? s.timeline.playing : true, chain: chain && row.source === 'motion' }))
  }

  function openSourceEx(shot:string) {
    const id='ex/'+shot
    void perform(id,async signal=>{
      const seats=await recast.exRoles(shot)
      const s=store.getState()
      const actors=carryCast(s.slots,s.activeId,id,seats.map(v=>v.key),true)
      return recast.play(id,{...actors,signal})
    })
  }
  function pick(row: Card) {
    if (!composing) {
      void open(row)
      return
    }
    const updated = [...parts]
    updated[part] = lineupPart(row)
    setParts(updated)
    editLineup()
  }
  function playLineup() {
    const members = parts.map((p, i) => ({ key: 'seat' + (i + 1), action: p.action }))
    const s = store.getState()
    const cast = keep ? carryCast(s.slots, s.activeId, 'group/lineup', members.map(m => m.key), local) : {}
    void perform('group/lineup', signal => recast.lineup(members, { ...cast, signal }))
  }
  function followClip(id: string, next: Category, actor: number, role: string, time: number) {
    const s = store.getState()
    const cast = carryCast(s.slots, actor, id, [role], local)
    void perform(id, async signal => {
      const seats = await recast.play(id, { signal, ...cast, playing:false })
      if (!signal.aborted) {
        recast.seek(time)
        if (s.timeline.playing) recast.setPlaying(true)
      }
      return seats
    }, next, role)
  }
  function linked(id: string, rig: string) {
    const time = store.getState().timeline.time
    if (scene) setSolo({scene:id,rig,id:scene,category,time,query,source})
    followClip(id, 'performances', slot.id, rig, storyTime(slot.recast?.storyClip, time))
  }
  function returnToSolo() {
    if (!solo) return
    const actor = store.getState().slots.find(v=>v.recast?.role===solo.rig) ?? slot
    followClip(solo.id, solo.category, actor.id, 'main', solo.time)
  }

  function draw(kind: 'pair' | 'actor' | 'action' | 'head' | 'weapon' | 'halo') {
    if (!matrix || !scene) return
    const value = seed === '' ? Math.floor(Math.random() * 4294967296) : Number(seed)
    const state=store.getState()
    const models=state.models.map(m=>m.id)
    const filtered=matchingActors(state.models,'',state.ui.actorFilters??emptyActorFilters).map(m=>m.id)
    report(undefined)
    try {
      if (kind === 'head' || kind === 'weapon' || kind === 'halo') {
        const { donor } = matrix.randomPart(value, kind, slot.actor, filtered, trial ? 'ABCD' : 'AB')
        if (kind === 'head') recast.head(slot.id, donor)
        else store.getState().updateSlot(slot.id, { [kind]: { ...slot[kind], source: 'donorC', donor } })
      } else {
        const pair = matrix.randomPair(value, models, kind === 'action' ? slot.actor : undefined,
          kind === 'actor' ? scene : undefined, trialMotion ? 'ABCD' : 'AB', local ? {
            actors:kind==='action'?undefined:new Set(filtered),
            motions:kind==='actor'?new Set([scene]):new Set(playable.map(c=>c.id)),
          } : undefined)
        if (kind === 'actor') recast.cast(slot.id, pair.actor)
        else {
          const cast = local ? carryCast([slot], slot.id, pair.id, ['main'], true) : undefined
          void perform(pair.id, signal => recast.play(pair.id, {
            ...cast, signal, actors: { main: pair.actor }, playing: local ? store.getState().timeline.playing : true,
          }), 'model')
        }
      }
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'no_compatible_pair') throw error
      report('noPair')
    }
  }

  const status = catalog.loading ? <Loading /> : catalog.failed ?
    <div className="rc-warning" role="alert">{l('catalogError')}
      <button className="rc-link" onClick={catalog.retry}>{t('retry')}</button>
    </div> : undefined
  return (
    <div className="rc-work" ref={container} data-page={stage ? 'stage' : page} onScroll={event => {
      if (!stage && !catalog.loading && page !== 'lineup') scroll.offset = event.currentTarget.scrollTop
    }}>
      {stage ? (
        <div className="rc-bar">
          <button className="rc-link" onClick={() => mixed ? editLineup() : browse(category)}>
            <ArrowLeft size={15} />{mixed ? l('edit') : l('back')}
          </button>
          {index !== -1 && playable.length > 1 && <>
            <IconButton label={l('previous')} disabled={index === 0 || !!busy}
              onClick={() => void open(playable[index - 1])}><ChevronLeft size={16} /></IconButton>
            <span>{index + 1} / {playable.length}</span>
            <IconButton label={l('next')} disabled={index === playable.length - 1 || !!busy}
              onClick={() => void open(playable[index + 1])}><ChevronRight size={16} /></IconButton>
          </>}
        </div>
      ) : composing ?
        <button className="rc-link rc-back" onClick={editLineup}>
          <ArrowLeft size={15} />{l('edit')} · {t('slot')} {part + 1}
        </button> : local ? null :
        <div className="rc-switch" role="group" aria-label={t('recast')}>
          {(['story', 'victory', 'actions', 'lineup'] as const).map(key => (
            <button key={key} aria-pressed={section === key} onClick={() => key === 'lineup'
              ? editLineup() : browse(sections[key as Section][0])}>{l(key)}</button>
          ))}
        </div>}
      {error && <div className="rc-warning" role="alert">{l(error)}
        <IconButton label={t('hide')} onClick={() => report(undefined)}><X size={14} /></IconButton>
      </div>}
      {busy && <div className="rc-busy"><Loading />
        <button className="rc-link" onClick={cancel}>{t('cancel')}</button></div>}
      {stage ? <>
        {status}
        <div className="rc-now">
          {card ? <Preview card={card} /> : <Clapperboard size={18} />}
          <div className="rc-identity" title={card?.name ?? slot.clip}>
            <strong>{card?.title ?? (mixed ? l('mixed') : slot.clip)}</strong>
            {card && <small>{card.subtitle}</small>}
          </div>
          <IconButton label={l('again')} onClick={() => {
            const { trimStart, duration } = recast.timeline()
            recast.seek(trimStart * duration)
            recast.setPlaying(true)
          }}><RotateCcw size={14} /></IconButton>
        </div>
        {solo && solo.scene===scene && <button className="rc-link rc-related" disabled={!!busy}
          onClick={returnToSolo}><ArrowLeft size={13}/>{l('returnSolo')}</button>}
        {card?.stage && card.rig && <button className="rc-link rc-related" disabled={!!busy}
          onClick={() => linked(card.stage!, card.rig!)}>{l('sameStage')}<ChevronRight size={13} /></button>}
        {card?.directors?.map(d => d.stage && d.rig && (!filter || filter === d.name) &&
          <button key={d.stage} className="rc-link rc-related" disabled={!!busy} title={d.name}
            onClick={() => linked(d.stage!, d.rig!)}>{l('sameStage')} · {choices.get(d.name)}<ChevronRight size={13} /></button>)}
        {card && category === 'formation' && <PickupControls lift={() => void open(card, true)} />}
        {native && /fo(?:r)?mation.*pick_?up/i.test(slot.clip) &&
          <button className="rc-link" onClick={() => { setSource(slot.motion); setKeep(true); setPage('browse'); setCategory('formation'); setQuery('') }}>
            {l('dragPickup')}<ChevronRight size={13}/>
          </button>}
        {category === 'nativeCutins' && <small className="native-clip-notice">{l('nativeHint')}</small>}
        {nativeScope && <small className="native-clip-notice" data-native-scope={nativeScope} role="status">{motionLabel(lang, nativeScope, true)}</small>}
        {native && <div className="rc-tools">
          {rating ? <details className="rc-random">
            <summary>{['A','B'].includes(rating.grade) ? l('compatible') : t('poseWarning')}</summary>
            <small>{l('staticGrade')} · {rating.grade} · {lang === 'zh' ? rating.detail : rating.reason}</small>
          </details> : <span>{l('ungraded')}</span>}
          <button className="rc-link" disabled={!!busy || !matrix || slot.randomLocks?.actor} onClick={() => draw('pair')}>{lang==='zh'?'随机角色与动作':l('randomPair')}</button>
        </div>}
        {native && matrix && <details className="rc-random">
          <summary>{l('randomOptions')}</summary>
          <label>{l('seed')} <input type="text" inputMode="numeric" value={seed} placeholder="0–4294967295"
            onChange={e => {
              const v = e.target.value
              if (/^\d{0,10}$/.test(v) && Number(v) <= 4294967295) setSeed(v)
            }} /></label>
          <div className="rc-tools">
            <button className="rc-link" disabled={!!busy || slot.randomLocks?.actor} onClick={() => draw('actor')}>{l('body')}</button>
            <button className="rc-link" disabled={!!busy} onClick={() => draw('action')}>{l('actions')}</button>
            <button className="rc-link" disabled={!!busy || slot.randomLocks?.head} onClick={() => draw('head')}>{t('head')}</button>
            <button className="rc-link" disabled={!!busy || slot.randomLocks?.weapon} onClick={() => draw('weapon')}>{t('weapon')}</button>
            <button className="rc-link" disabled={!!busy || slot.randomLocks?.halo} onClick={() => draw('halo')}>{t('haloSource')}</button>
          </div>
          <label><input type="checkbox" checked={trialMotion} onChange={e=>setTrialMotion(e.target.checked)} /> {l('trialMotion')}</label>
          <label><input type="checkbox" checked={trial} onChange={e => setTrial(e.target.checked)} /> {l('trialParts')}</label>
        </details>}
        {native && matrix && (slot.headActor || slot.weapon.source==='donorC' || slot.halo.source==='donorC') &&
        <details className="rc-random">
          <summary>{lang==='zh'?'部件适配说明':l('staticGrade')}</summary>
          {(['head', 'weapon', 'halo'] as const).map(kind => {
          const donor = kind === 'head' ? slot.headActor : slot[kind].source === 'donorC' ? slot[kind].donor : undefined
          if (!donor) return null
          const part = matrix.partCompatibility(kind, donor, slot.actor)
          return <small key={kind}>
            {t(kind === 'halo' ? 'haloSource' : kind)} · {part ? lang==='zh'?part.detail:part.reason : l('ungraded')}
          </small>
          })}
        </details>}
        <CastPanel key={scene} card={card} report={report} />
      </> : <>
        {scene && !composing && (!local || (jump==='lineup' ? mixed : !mixed && (jump==='model' ? !['ex','groups','furniture'].includes(categoryFor(slot)) : categoryFor(slot)===jump))) && <button className="rc-return" aria-label={l('current')} title={l('current')} onClick={detail}>
          <Clapperboard size={15} /><span>{l('current')}</span><ChevronRight size={14} />
        </button>}
        {jump==='ex' && page==='browse' && !status && !fromMotion && <small>{t('jpNoCutin')}</small>}
        {fromMotion && page==='browse' && <button className="rc-return rc-ex-shortcut" disabled={!!busy}
          onClick={()=>{setKeep(true);setQuery('');setSize('all');void open(fromMotion,true)}}>
          <Clapperboard size={14}/><span>{t('playMotionEx')} · {label(slot.motion)}</span><ChevronRight size={14}/>
        </button>}
        {local && page==='browse' && dedicated && jump!=='groups' && <div className="rc-switch" role="group" aria-label={t('castSize')}>
          {(['all','solo','multiple'] as const).map(key=><button key={key} aria-pressed={size===key} onClick={()=>setSize(key)}>{t(key)}</button>)}
        </div>}
        {local && page==='browse' && !dedicated && <>
          <div className="target-switch motion-targets">
            <ActorButton title={t('chooseBody')} target="motion-actor" part="actor" selected={slot.actor}
              locked={slot.randomLocks?.actor} className="motion-actor" choose={id=>{store.getState().assign('actor',id);setKeep(true)}}>
              <b>{t('actorA')}</b><span>{label(slot.actor)}</span>
            </ActorButton>
            <button title={t('showCurrentB')+' · '+label(currentB)} disabled={!sources.has(currentB)}
              onClick={()=>setSource(currentB)}><b>{t('liveMotion')}</b><span>{label(currentB)}</span></button>
          </div>
          <div className="motion-scope">
            <ActorButton title={t('searchDriver')} target="browse-source" className="motion-source" selected={source}
              available={sources} includeLocal={false} choose={setSource} hint={t('sourceHint')} choices={{'':t('allSources')}}>
              <b>{t('browsingSource')}</b><span>{source?label(source):t('allSources')}</span><ChevronRight size={15}/>
            </ActorButton>
            {source && <IconButton label={t('clearActorSource')} onClick={()=>setSource('')}><X size={14}/></IconButton>}
          </div>
          {sourceShot&&<button className="rc-link rc-source-ex" disabled={!!busy} onClick={()=>openSourceEx(sourceShot)}>
            <Clapperboard size={14}/>{t('viewSourceEx')}<ChevronRight size={14}/>
          </button>}
        </>}
        {page === 'lineup' ?
          <Lineup parts={parts} setParts={setParts} busy={!!busy} keep={keep} setKeep={setKeep}
            pick={i => { setPart(i); browse('takes', true) }} play={playLineup} /> :
          <Browser key={category} cards={results} category={category}
            hideNonBody={hideNonBody} hasNonBody={matched.some(c=>c.nativeScope)} setHideNonBody={setHideNonBody}
            group={modelView?group:undefined} setGroup={setGroup}
            source={source} clearSource={()=>setSource('')} resetSearch={()=>{setQuery('');setDirector('');setHideNonBody(false);setGroup('all');setCategory('model')}} dedicated={dedicated} setCategory={c => browse(c, composing)}
            sceneFilter={category === 'cutins' && choices.size > 0 && <SelectBox className="rc-directors"
              aria-label={l('director')} value={filter} onChange={e => setDirector(e.target.value)}
              displayLabel={filter === '-' ? l('unlinked') : filter && choices.has(filter)
                ? l('fullLength') + ' ' + choices.get(filter) : l('allDirectors') + ' (' + choices.size + ')'}>
              <option value="">{l('allDirectors')} ({choices.size})</option>
              {[...choices].map(([name, label]) => <option value={name} key={name}>{label}</option>)}
              <option value="-">{l('unlinked')}</option>
            </SelectBox>}
            query={query} setQuery={setQuery} keep={keep} setKeep={setKeep} chain={chain} setChain={setChain}
            current={composing ? parts[part]?.action : scene} scroll={scroll} status={status}
            composing={composing} pick={pick} busy={busy} />}
      </>}
    </div>
  )
}
