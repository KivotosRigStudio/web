import { ChevronRight, Clapperboard, LoaderCircle, Play, Search, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useText } from '../../store/useStudioStore'
import { IconButton, PickerFace, SelectBox } from '../shared'
import { useLabels } from './labels'
import { sectionFor, sections, soloGroups, type Card, type Category } from './library'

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
  category: Category
  setCategory: (value: Category) => void
  query: string
  setQuery: (value: string) => void
  cards: Card[]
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
export function Browser({ category, setCategory, query, setQuery, cards, pick, current, busy, status,
  composing, keep, setKeep, scroll, chain, setChain }: BrowserProps) {
  const l = useLabels(), t = useText()
  const section = sectionFor(category)
  const options = composing ? soloGroups : sections[section]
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
      {category === 'formation' && !composing && <small className="rc-drag-hint">{l('dragHint')}</small>}
      <div className="rc-filters">
        <div className="rc-filter">
          {options.length <= 3 &&
            <div className="rc-kinds" role="group" aria-label={l('category')}>
              {options.map(k => <button key={k} aria-pressed={k === category}
                onClick={() => setCategory(k)}>{l(k)}</button>)}
            </div>}
          <SelectBox className={options.length <= 3 ? 'rc-compact' : undefined}
            aria-label={l('category')} displayLabel={l(category)} value={category}
            onChange={e => setCategory(e.target.value as Category)}>
            {options.map(k => <option key={k} value={k}>{l(k)}</option>)}
          </SelectBox>
          {!status && <span className="counter" aria-live="polite">{cards.length}</span>}
        </div>
        <SearchField value={query} change={setQuery} />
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
        {cards.slice(0, limit).map(card => (
          <button key={card.id} className="rc-entry" data-entry={card.id}
            aria-pressed={card.id === current} aria-busy={card.id === busy}
            onClick={() => pick(card)} title={[card.title, card.subtitle, card.name].join(' · ')}>
            <Preview card={card} />
            <span className="rc-identity">
              <strong>{card.title}</strong>
              <small>{card.subtitle}</small>
            </span>
            <span className="rc-tail">
              {card.id === busy ? <LoaderCircle className="spin" size={15} /> : composing ?
                <ChevronRight size={14} /> : <Play size={13} />}
              {card.duration !== undefined && <time>{card.duration.toFixed(1)} s</time>}
            </span>
          </button>
        ))}
        {limit < cards.length && <button className="rc-link rc-more" onClick={more}>{l('more')}</button>}
        {!cards.length && <p className="empty-state">{l('noResults')}</p>}
      </div>}
    </>
  )
}
