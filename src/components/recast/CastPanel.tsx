import { ArrowLeft, ArrowLeftRight, UserRoundPen, CornerDownRight, LoaderCircle, RotateCcw } from 'lucide-react'
import { memo, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { roleActive } from '../../engine/RecastTrack'
import { recast } from '../../services/recast'
import { loadNativeCatalog } from '../../services/recastCatalog'
import { knownActor } from '../../services/recastStage'
import { filterCharacters, modelLabel, normalizeSearch } from '../../services/catalogSearch'
import { useActiveSlot, useStudioStore, useText, type Slot } from '../../store/useStudioStore'
import { IconButton, PickerFace, useModelLabel } from '../shared'
import { SearchField } from './Browser'
import { useLabels, type Label } from './labels'
import type { Card } from './library'
import { screenOrder, screenSide } from './positions'
import { ViewControls } from './ViewControls'
import { StudioCast } from './CastPicker'

function Seat({ slot, source, selected, report }: {
  slot: Slot; source: string; selected: number; report: (message?: Label) => void
}) {
  const l = useLabels(), label = useModelLabel()
  const view = useStudioStore(s => s.camera.recastFocus)
  const runtime = useStudioStore(s => s.runtime[slot.id])
  const track = slot.recast!
  const active = useStudioStore(s => roleActive(track, s.timeline.time, s.timeline.duration))
  const side = screenSide(track.scene, track.role)
  const role = side ? l(side) : /^copy\d+$/.test(track.role) ? l('copy') + ' ' + track.role.slice(4)
    : /^partner\d+$/.test(track.role) ? l('partner') + ' ' + track.role.slice(7)
    : track.role === 'rider' ? l('rider') : track.role === 'main' ? l('main') : String(slot.id)
  const name = label(slot.actor)
  const head = slot.headActor && label(slot.headActor)
  const detail = [head && l('head') + ' · ' + head, normalizeSearch(source) !== normalizeSearch(name) && l('source') + ' · ' + source].filter(Boolean).join(' / ')
  const ready = runtime?.status === 'ready' && runtime.headStatus !== 'loading'
  const error = runtime?.status === 'error' || runtime?.headStatus === 'error'
  function select(jump: boolean) {
    report()
    useStudioStore.getState().focusSlot(slot.id)
    try {
      if (jump) recast.seekRole(slot.id)
      if (view && view.slot !== slot.id) recast.frame(slot.id, view.face ? 'face' : 'body')
    } catch {
      if (view) recast.frame()
      report('windowError')
    }
  }
  return (
    <div className="rc-seat" data-seat={track.role} data-selected={slot.id === selected} data-error={!!error}>
      <button className="rc-person" aria-pressed={slot.id === selected} onClick={() => select(false)}
        aria-label={[role, source, name, head].filter(Boolean).join(' · ')} title={[role, name, detail].filter(Boolean).join(' · ')}>
        <span className="rc-mark">{role}</span>
        <PickerFace id={slot.actor} />
        <span className="rc-identity"><strong>{name}</strong>{detail && <small>{detail}</small>}</span>
        {!ready && !error && <LoaderCircle size={13} className="spin" />}
      </button>
      {!active && ready && <IconButton label={l('seek') + ' · ' + name} onClick={() => select(true)}>
        <CornerDownRight size={15} />
      </IconButton>}
      {slot.id !== selected && <IconButton label={l('swap') + ' · ' + name} onClick={() => {
        report()
        recast.swap(selected, slot.id)
      }}><ArrowLeftRight size={15} /></IconButton>}
    </div>
  )
}

const ActorGrid = memo(function ActorGrid({ id, selected, head }: {
  id: number; selected?: string; head: boolean
}) {
  const t = useText(), l = useLabels()
  const models = useStudioStore(s => s.models)
  const lang = useStudioStore(s => s.language)
  const files = useStudioStore(s => s.localFiles)
  const [query, setQuery] = useState('')
  const term = useDeferredValue(query)
  const [combined, setCombined] = useState<Set<string>>()
  // This small hint is optional. Local files, new models and older catalogs
  // are checked against the actual loaded mesh by the engine.
  useEffect(() => {
    if (!head || combined) return
    let active = true
    void loadNativeCatalog().then(rows => {
      if (active) setCombined(new Set(rows.filter(m => m.combinedFace).map(m => m.actor.normalize('NFKC'))))
    }, () => {
      if (active) setCombined(new Set())
    })
    return () => { active = false }
  }, [head, combined])
  const items = useMemo(() => {
    const search = normalizeSearch(term)
    const local = Object.entries(files).filter(([key, file]) => key.startsWith('local:') &&
      !key.startsWith('local:motion:') && normalizeSearch(file.name).includes(search))
    return [
      ...local.map(([id, f]) => ({ id, name: f.name })),
      ...filterCharacters(models, term, 'all', 'all')
        .filter(m => !head || !combined?.has(m.id.normalize('NFKC')))
        .map(m => ({ id: m.id, name: modelLabel(m, lang) })),
    ]
  }, [files, models, term, lang, head, combined])
  return (
    <>
      <SearchField value={query} change={setQuery} actor />
      <div key={term} className="ex-donors rc-actors" aria-busy={query !== term}>
        {items.map(item => (
          <button key={item.id} title={item.name} aria-pressed={selected === item.id} data-actor={item.id}
            onClick={() => head ? recast.head(id, item.id) : recast.cast(id, item.id)}>
            <PickerFace id={item.id} />
            <span>{item.name}</span>
          </button>
        ))}
        {!items.length && <p className="empty-state">{head ? l('noHeads') : t('noModels')}</p>}
      </div>
    </>
  )
})

export function CastPanel({ card, report }: { card?: Card; report: (message?: Label) => void }) {
  const l = useLabels(), t = useText(), label = useModelLabel()
  const slots = useStudioStore(s => s.slots)
  const slot = useActiveSlot()
  const runtime = useStudioStore(s => s.runtime[s.activeId])
  const [head, setHead] = useState(false)
  const [editing, setEditing] = useState(false)
  const track = slot.recast!
  const cast = screenOrder(track.scene, slots.filter(s => s.recast?.scene === track.scene), s => s.recast!.role)
  const original = track.originalActor ?? card?.actors[card.roles.indexOf(track.role)]
  const canRestore = original && slot.actor !== original && knownActor(original)
  return (
    <>
      <ViewControls report={report} edit={import.meta.env.LOCAL_PLAYER ? () => setEditing(true) : undefined} />
      <div className="rc-seats" role="group" aria-label={l('roles')}>
        {cast.map(member => {
          const r = member.recast!
          const name = card?.names[card.roles.indexOf(r.role)] ?? label(r.originalActor ?? member.motion)
          return <Seat key={member.id} slot={member} selected={slot.id} source={name} report={report} />
        })}
      </div>
      {runtime?.headStatus === 'error' && <div className="rc-warning" role="alert">
        {l('headError')}
        {!head && <button className="rc-link" onClick={() => recast.head(slot.id)}>{l('resetHead')}</button>}
      </div>}
      {runtime?.status === 'error' && <small role="alert">{l('actorError')}</small>}
      {import.meta.env.LOCAL_PLAYER ? <>
        <button className="rc-edit-cast" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? <ArrowLeft size={15}/> : <UserRoundPen size={15}/>}
          <b>{editing ? l('resume') : t('recast')}</b>
          <span>{label(slot.actor)}</span>
        </button>
        <StudioCast/>
      </> : <>
      <div className="rc-tools">
        <div className="rc-choice" role="group" aria-label={t('appearance')}>
          <button aria-pressed={!head} onClick={() => setHead(false)}>{l('body')}</button>
          <button aria-pressed={head} onClick={() => setHead(true)}>{l('head')}</button>
        </div>
        <button className="rc-link" disabled={head ? !slot.headActor : !canRestore}
          title={head || !original ? l('restore') : l('restore') + ' · ' + label(original)}
          onClick={() => {
            report()
            if (head) recast.head(slot.id)
            else if (canRestore) recast.cast(slot.id, original)
          }}>
          <RotateCcw size={13} />{l('restore')}
        </button>
      </div>
      {head && runtime?.headAvailable === false && runtime.status === 'ready'
        ? <p className="empty-state" role="status">{l('combinedHead')}</p>
        : <ActorGrid id={slot.id} selected={head ? slot.headActor : slot.actor} head={head} />}
      </>}
    </>
  )
}
