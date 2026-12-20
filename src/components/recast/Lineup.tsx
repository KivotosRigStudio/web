import { useEffect, useState } from 'react'
import { ChevronRight, Play, Plus, X } from 'lucide-react'
import { useStudioStore, useText, type Slot } from '../../store/useStudioStore'
import { IconButton, PickerFace } from '../shared'
import { ReuseChoice } from './Browser'
import { useLabels } from './labels'
import { listRecasts, type RecastEntry } from '../../services/recastIndex'
import { cardsFor, carryCast, type Card } from './library'

export interface Part {
  action: string
  title: string
  actor?: string
}

export function currentLineup(slots: Slot[]): Part[] {
  return slots.flatMap(s => {
    const part = s.recast?.parts?.[0]
    return s.recast?.scene === 'group/lineup' && part?.action
      ? [{ action: part.action, title: part.clip.name, actor: s.actor }] : []
  })
}

export function lineupPart(card: Card): Part {
  return { action: card.id, title: card.title + ' · ' + card.names[0], actor: card.actors[0] }
}

export function Lineup({ parts, setParts, pick, play, keep, setKeep, busy }: {
  parts: Part[]
  setParts: (parts: Part[]) => void
  pick: (index: number) => void
  play: () => void
  keep: boolean
  setKeep: (value: boolean) => void
  busy: boolean
}) {
  const l = useLabels(), t = useText()
  const lang = useStudioStore(s => s.language)
  const models = useStudioStore(s => s.models)
  const [rows,setRows] = useState<RecastEntry[]>()
  const hasParts = parts.length > 0
  useEffect(() => {
    if (!hasParts) return
    let live = true
    void listRecasts({source:'motion'}).then(
      items => { if(live)setRows(items) },
      () => { if(live)setRows([]) },
    )
    return () => { live=false }
  }, [hasParts])
  const titles = new Map(cardsFor(rows?.filter(row => parts.some(p => p.action===row.id)) ?? [], 'takes', models, lang)
    .map(c => [c.id, c.title + ' · ' + c.names[0]]))
  const activeId = useStudioStore(s => s.activeId)
  const slots = useStudioStore(s => s.slots)
  const active = slots.find(slot => slot.id === activeId)!.actor
  const seats = parts.map((_, i) => 'seat' + (i + 1))
  const cast = keep ? carryCast(slots, activeId, 'group/lineup', seats) : undefined
  return (
    <div className="rc-lineup">
      <p>{l('mixHint')}</p>
      <ReuseChoice keep={keep} setKeep={setKeep} />
      {hasParts && rows?.length===0 && <small role="status">{l('catalogError')}</small>}
      {parts.map((part, i) => (
        <div className="rc-part" key={i}>
          <button className="rc-entry" onClick={() => pick(i)} title={titles.get(part.action) ?? part.title} disabled={busy}>
            <span>{i + 1}</span>
            <PickerFace id={cast?.actors[seats[i]] ?? part.actor ?? active} />
            <strong>{titles.get(part.action) ?? part.title}</strong>
            <ChevronRight size={14} />
          </button>
          <IconButton label={l('remove') + ' ' + (i + 1)} disabled={busy}
            onClick={() => setParts(parts.filter((_, index) => index !== i))}><X size={15} /></IconButton>
        </div>
      ))}
      {parts.length < 4 && <button className="quiet-button" disabled={busy}
        onClick={() => pick(parts.length)}><Plus size={14} />{l('add')}</button>}
      <button className="primary" disabled={!parts.length || busy} onClick={play}>
        <Play size={15} />{busy ? t('preparing') : l('mix')}
      </button>
    </div>
  )
}
