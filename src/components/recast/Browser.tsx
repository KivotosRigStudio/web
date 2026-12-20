import { ChevronDown, ChevronRight, Clapperboard, LoaderCircle, Play, Search, X } from 'lucide-react'
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { hideNonBodyLabel } from '../../i18n/nativeActuation'
import { useStudioStore, useText } from '../../store/useStudioStore'
import { IconButton, PickerFace, SelectBox } from '../shared'
import { useLabels } from './labels'
import { motionGroup, motionGroups, type MotionGroup, sectionFor, sections, soloGroups, type Card, type Category } from './library'

export function SearchField({ value, actor, change }: {
  value: string; actor?: boolean; change: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const t = useText(), l = useLabels()
  const label = l(actor ? 'searchCast' : 'search')
  return (
    <div className="search-field">
      <Search size={15} />
      <input type="search" value={value} placeholder={label} aria-label={label} ref={input}
        onChange={e => change(e.target.value)} />
      {value && <IconButton label={t('clearSearch')} onClick={() => {
        change('')
        input.current?.focus()
      }}><X size={14} /></IconButton>}
    </div>
  )
}

export function Preview({ card }: { card: Card }) {
  const i = card.preview
  if (i !== undefined) return (
    <span className="rc-preview" aria-hidden="true" style={{
      backgroundPosition: (i % 6) * 20 + '% ' + Math.floor(i / 6) * 20 + '%',
    }} />
  )
  return card.actors[0] ? <PickerFace id={card.actors[0]} /> :
    <span className="rc-glyph" aria-hidden="true"><Clapperboard size={16} /></span>
}

export function ReuseChoice({ keep, setKeep }: { keep: boolean; setKeep: (keep: boolean) => void }) {
  const l = useLabels()
  return (
    <div className="rc-choice" role="group" aria-label={l('roles')}>
      <button aria-pressed={!keep} onClick={() => setKeep(false)}>{l('origin')}</button>
      <button aria-pressed={keep} title={l('reuseHint')} onClick={() => setKeep(true)}>{l('reuse')}</button>
    </div>
  )
}

interface BrowserProps {
  sceneFilter?: ReactNode
  dedicated?: boolean
  category: Category
  setCategory: (value: Category) => void
  query: string
  setQuery: (value: string) => void
  cards: Card[]
  group?:MotionGroup
  setGroup:(group:MotionGroup)=>void
  source:string
  clearSource:()=>void
  resetSearch:()=>void
  hideNonBody:boolean
  setHideNonBody:(value:boolean)=>void
  hasNonBody:boolean
  pick: (card: Card) => void
  current?: string
  busy?: string
  status?: ReactNode
  keep: boolean
  setKeep: (value: boolean) => void
  composing: boolean
  scroll: { top: number; limit: number; offset: number }
  chain: boolean
  setChain: (value: boolean) => void
}

const batch = 48
export function Browser({ category, setCategory, query, setQuery, cards,
  group, setGroup, source, clearSource, resetSearch, hideNonBody, setHideNonBody, hasNonBody, pick, current, busy, status, sceneFilter,
  dedicated, composing, keep, setKeep, scroll, chain, setChain }: BrowserProps) {
  const l = useLabels(), t = useText()
  const lang = useStudioStore(s => s.language)
  const categoryName = (k: Category) => import.meta.env.LOCAL_PLAYER && !composing && k==='formation'
    ? l('dragPickup') : k==='takes' && lang==='zh' ? '剧情单人动作' : l(k)
  const section = sectionFor(category)
  const [categoriesOpen, setCategoriesOpen] = useState(false)
  const localMotions=import.meta.env.LOCAL_PLAYER && !composing && !dedicated
  const onlyBody=<label className="rc-body-only" title={hideNonBodyLabel(lang)}>
    <input type="checkbox" aria-label={hideNonBodyLabel(lang)} checked={hideNonBody}
      onChange={()=>setHideNonBody(!hideNonBody)}/>{t('bodyClipsOnly')}
  </label>
  const options: readonly Category[] = composing ? soloGroups : !import.meta.env.LOCAL_PLAYER ? sections[section] :
    dedicated ? [] : ['model','nativeCutins','performances','aliases','character','formation','idle','joint','takes','cutins','game','gesture','field',
      'undercover','npc','lobby','cafe','ride','battle']
  const [limit, setLimit] = useState(scroll.limit || batch)
  const list = useRef<HTMLDivElement>(null)
  const canChain = !composing && (category === 'joint' || section === 'actions') &&
    cards.some(c => c.source === 'motion' && /_start(?:_|$)/i.test(c.name))

  useLayoutEffect(() => {
    setLimit(scroll.limit || batch)
    if (list.current) list.current.scrollTop = scroll.top
  }, [scroll, status != null])

  function more() {
    scroll.limit = limit + batch
    setLimit(scroll.limit)
  }

  return (
    <>
      {category === 'nativeCutins' && <small className="rc-drag-hint">{l('nativeHint')}</small>}
      {category === 'formation' && !composing && <small className="rc-drag-hint">{l('dragHint')}</small>}
      <div className="rc-filters" data-motions={localMotions} data-categories={categoriesOpen}>
        {localMotions&&<div className="rc-filter">
          <SearchField value={query} change={setQuery}/>
          {!status&&<span className="counter" aria-live="polite">{cards.length}</span>}
          <button className="motion-categories" aria-expanded={categoriesOpen} aria-label={l('category')}
            onClick={()=>setCategoriesOpen(!categoriesOpen)}>
            <span>{category === 'model' && (!group || group === 'all') && !hideNonBody ? l('category') : categoryName(category)}</span>
            <ChevronDown size={14}/>
          </button>
        </div>}
        <div className="rc-filter">
          {options.length > 0 && options.length <= 4 &&
            <div className="rc-kinds" role="group" aria-label={l('category')}>
              {options.map(k => <button key={k} data-category={k} aria-pressed={k === category}
                onClick={() => setCategory(k)}>{l(k)}</button>)}
            </div>}
          {dedicated ? <SearchField value={query} change={setQuery}/> : <SelectBox className={options.length <= 4 ? 'rc-compact' : undefined}
            aria-label={l('category')} displayLabel={categoryName(category)} value={category}
            onChange={e => setCategory(e.target.value as Category)}>
            {options.map(k => <option key={k} value={k}>{categoryName(k)}</option>)}
          </SelectBox>}
          {localMotions && (hideNonBody || hasNonBody) && onlyBody}
          {!localMotions && !status && <span className="counter" aria-live="polite">{cards.length}</span>}
        </div>
        {sceneFilter}
        {group&&<div className="motion-groups" role="group" aria-label={t('clipFilter')}>
          {motionGroups.map(key=><button key={key} aria-pressed={key===group} onClick={()=>setGroup(key)}>{t(key)}</button>)}
        </div>}
        {!localMotions && (hideNonBody || hasNonBody) && <div className="rc-tools">
          <button className="rc-link" aria-pressed={hideNonBody} onClick={() => setHideNonBody(!hideNonBody)}>{hideNonBodyLabel(lang)}</button>
        </div>}
        {!localMotions && !dedicated && <SearchField value={query} change={setQuery} />}
        {!composing && <div className="rc-tools">
          <ReuseChoice keep={keep} setKeep={setKeep} />
          {canChain && <button className="rc-link" aria-pressed={chain} onClick={() => setChain(!chain)}>
            {t('chain')}
          </button>}
        </div>}
      </div>
      {status ?? <div className="rc-list" ref={list} onScroll={event => {
        const el = event.currentTarget
        scroll.top = el.scrollTop
        if (limit < cards.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 100) more()
      }}>
        {cards.slice(0, limit).map((card,i) => <Fragment key={card.id}>
          {group==='all'&&source&&(!i||motionGroup(card.name)!==motionGroup(cards[i-1].name))&&
            <div className="motion-subhead">{t(motionGroup(card.name))}</div>}
          <button className="rc-entry" data-entry={card.id} disabled={card.missingActor}
            aria-pressed={card.id === current} aria-busy={card.id === busy}
            onClick={() => pick(card)} title={[card.title, card.subtitle, card.name, card.id].filter(Boolean).join(' · ')}>
            {(!source||!group)&&<Preview card={card} />}
            <span className="rc-identity">
              <strong>{card.title}</strong>
              {(!source||!group||card.nativeScope)&&<small>{card.subtitle}</small>}
            </span>
            <span className="rc-tail">
              {card.missingActor ? null : card.id === busy ? <LoaderCircle className="spin" size={15} /> : composing ?
                <ChevronRight size={14} /> : <Play size={13} />}
              {card.duration !== undefined && <time>{card.duration.toFixed(1)} s</time>}
            </span>
          </button>
        </Fragment>)}
        {limit < cards.length && <button className="rc-link rc-more" onClick={more}>{l('more')}</button>}
        {!cards.length && (localMotions ? <div className="actor-empty" role="status">{t(source?'emptyActorSource':'noMatchingMotion')}
          <button onClick={resetSearch}>{t('showAllClips')}</button>{source&&<button onClick={clearSource}>{t('clearActorSource')}</button>}
        </div> : <p className="empty-state">{l('noResults')}</p>)}
      </div>}
    </>
  )
}
