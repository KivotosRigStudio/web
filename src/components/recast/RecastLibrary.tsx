import { ArrowLeft, ChevronLeft, ChevronRight, Clapperboard, LoaderCircle, RotateCcw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { recast } from '../../services/recast'
import type { RecastEntry } from '../../services/recastIndex'
import { useActiveSlot, useStudioStore as store, useText } from '../../store/useStudioStore'
import { IconButton } from '../shared'
import { Browser, Preview } from './Browser'
import { CastPanel } from './CastPanel'
import { Lineup, currentLineup, lineupPart } from './Lineup'
import { PickupControls } from './ViewControls'
import { useLabels, type Label } from './labels'
import { cardsFor, carryCast, categoryFor, loadEntries, matches, sectionFor, sections,
  type Card, type Category, type Section } from './library'
import './recast.css'

type Page = 'browse' | 'stage' | 'lineup' | 'pick'
type Load = { key: string; entries?: RecastEntry[]; failed?: boolean }

function useCatalog(category: Category, enabled: boolean) {
  const models = store(s => s.models), lang = store(s => s.language)
  const [result, setResult] = useState<Load>()
  const [revision, reload] = useState(0)
  const key = [category, lang, revision].join('/')
  useEffect(() => {
    if (!enabled) return
    let live = true
    void loadEntries(category).then(
      entries => { if (live) setResult({ key, entries }) },
      () => { if (live) setResult({ key, failed: true }) },
    )
    return () => { live = false }
  }, [enabled, category, key])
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
  const jump = store(s => s.ui.recastBrowse)
  const [page, setPage] = useState<Page>(() => scene && !jump ? 'stage' : 'browse')
  const [category, setCategory] = useState<Category>(() => jump ?? categoryFor(slot))
  const [parts, setParts] = useState(() => currentLineup(store.getState().slots))
  const [part, setPart] = useState(0)
  const [query, setQuery] = useState('')
  const [keep, setKeep] = useState(jump === 'formation')
  const [chain, setChain] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, report] = useState<Label | undefined>(linkFailed ? 'linkError' : undefined)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const stage = page === 'stage' && !!scene
  const mixed = scene === 'group/lineup'
  const composing = page === 'pick'
  const section = composing || page === 'lineup' ? 'lineup' : sectionFor(category)
  const catalog = useCatalog(category, page !== 'lineup' && !(stage && mixed))
  const results = useMemo(() => matches(catalog.cards, query), [catalog.cards, query])
  const container = useRef<HTMLDivElement>(null)
  const scroll = useMemo(() => ({ top: 0, limit: 0, offset: 0 }), [category, query])
  useLayoutEffect(() => {
    if (container.current) container.current.scrollTop = stage ? 0 : scroll.offset
  }, [stage, page, scene, scroll, catalog.loading])
  const card = stage ? catalog.cards.find(c => c.id === scene) : undefined
  const index = stage ? results.findIndex(c => c.id === scene) : -1

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setBusy('')
    report(undefined)
  }
  function browse(next: Category, picking = false) {
    cancel()
    if (category !== next) setQuery('')
    setCategory(next)
    setPage(picking ? 'pick' : 'browse')
  }
  function detail() {
    cancel()
    const next = categoryFor(slot)
    if (category !== next) setQuery('')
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
      if (next && next !== category) {
        setCategory(next)
        setQuery('')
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
    const cast = preserve ? carryCast(s.slots, s.activeId, row.id, row.roles) : {}
    return perform(row.id, signal => category === 'formation'
      ? recast.pickup(row.id, undefined, { ...cast, signal })
      : recast.play(row.id, { ...cast, signal, chain: chain && row.source === 'motion' }))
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
    const cast = keep ? carryCast(s.slots, s.activeId, 'group/lineup', members.map(m => m.key)) : {}
    void perform('group/lineup', signal => recast.lineup(members, { ...cast, signal }))
  }
  function linked(id: string, rig: string) {
    void perform(id, signal => recast.play(id, { signal, actors: { [rig]: slot.actor },
      heads: slot.headActor ? { [rig]: slot.headActor } : undefined }), 'performances', rig)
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
          {index !== -1 && results.length > 1 && <>
            <IconButton label={l('previous')} disabled={index === 0 || !!busy}
              onClick={() => void open(results[index - 1])}><ChevronLeft size={16} /></IconButton>
            <span>{index + 1} / {results.length}</span>
            <IconButton label={l('next')} disabled={index === results.length - 1 || !!busy}
              onClick={() => void open(results[index + 1])}><ChevronRight size={16} /></IconButton>
          </>}
        </div>
      ) : composing ?
        <button className="rc-link rc-back" onClick={editLineup}>
          <ArrowLeft size={15} />{l('edit')} · {t('slot')} {part + 1}
        </button> :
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
        {card?.stage && card.rig && <button className="rc-link rc-related" disabled={!!busy}
          onClick={() => linked(card.stage!, card.rig!)}>{l('sameStage')}<ChevronRight size={13} /></button>}
        {card && category === 'formation' && <PickupControls lift={() => void open(card, true)} />}
        <CastPanel key={scene} card={card} report={report} />
      </> : <>
        {scene && !composing && <button className="rc-return" aria-label={l('current')} title={l('current')} onClick={detail}>
          <Clapperboard size={15} /><span>{l('current')}</span><ChevronRight size={14} />
        </button>}
        {page === 'lineup' ?
          <Lineup parts={parts} setParts={setParts} busy={!!busy} keep={keep} setKeep={setKeep}
            pick={i => { setPart(i); browse('takes', true) }} play={playLineup} /> :
          <Browser key={category} cards={results} category={category} setCategory={c => browse(c, composing)}
            query={query} setQuery={setQuery} keep={keep} setKeep={setKeep} chain={chain} setChain={setChain}
            current={composing ? parts[part]?.action : scene} scroll={scroll} status={status}
            composing={composing} pick={pick} busy={busy} />}
      </>}
    </div>
  )
}
