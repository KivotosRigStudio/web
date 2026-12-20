import { ArrowLeftRight, CornerDownRight, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { roleActive } from '../../engine/RecastTrack'
import { recast } from '../../services/recast'
import { motionSource, useActiveSlot, useStudioStore, type Slot } from '../../store/useStudioStore'
import { IconButton, PickerFace, useModelLabel } from '../shared'
import { useLabels, type Label } from './labels'
import { screenOrder, seatLabel } from './positions'
import { StudioCast } from './CastPicker'

function Seat({ slot, index, selected, report }: {
  slot: Slot; index: number; selected: number; report: (message?: Label) => void
}) {
  const l = useLabels(), label = useModelLabel()
  const view = useStudioStore(s => s.camera.recastFocus)
  const runtime = useStudioStore(s => s.runtime[slot.id])
  const track = slot.recast
  const active = useStudioStore(s => !track || roleActive(track, s.timeline.time, s.timeline.duration))
  const role = seatLabel(slot, index, l)
  const source = label(motionSource(slot))
  const name = label(slot.actor)
  const head = slot.headActor && label(slot.headActor)
  const detail = [head && l('head') + ' · ' + head, source !== name && l('source') + ' · ' + source].filter(Boolean).join(' / ')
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
    <div className="rc-seat" data-seat={track?.role ?? slot.id} data-selected={slot.id === selected} data-error={!!error}>
      <button className="rc-person" aria-pressed={slot.id === selected} onClick={() => select(false)}
        aria-label={[role, name, detail].filter(Boolean).join(' · ')} title={[role, name, detail].filter(Boolean).join(' · ')}>
        <PickerFace id={slot.actor} />
        <span className="rc-mark">{role}</span>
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

export default function CastPanel() {
  const l = useLabels()
  const slots = useStudioStore(s => s.slots)
  const slot = useActiveSlot()
  const runtime = useStudioStore(s => s.runtime[slot.id])
  const [error, report] = useState<Label>()
  const cast = screenOrder(slot.recast?.scene ?? '', slots, s => s.recast?.role ?? '')
  return (
    <>
      {cast.length > 1 && <div className="rc-seats" role="group" aria-label={l('roles')}>
        {cast.map((member, index) =>
          <Seat key={member.id} slot={member} index={index} selected={slot.id} report={report} />)}
      </div>}
      {error && <small role="alert">{l(error)}</small>}
      {runtime?.headStatus === 'error' && <small role="alert">
        {l('headError')} <button className="rig-reset" onClick={() => recast.head(slot.id)}>{l('resetHead')}</button>
      </small>}
      {runtime?.status === 'error' && <small role="alert">{l('actorError')}</small>}
      <StudioCast />
    </>
  )
}
