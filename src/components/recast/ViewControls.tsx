import { resumePickup } from '../../services/recastActions'
import { CornerUpLeft, Image, ScanFace, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { recast } from '../../services/recast'
import { useActiveSlot, useStudioStore, useText } from '../../store/useStudioStore'
import { IconButton, SelectBox } from '../shared'
import { useLabels, type Label } from './labels'

export function ViewControls({ report }: { report: (message?: Label) => void }) {
  const slot = useActiveSlot()
  const l = useLabels(), t = useText()
  const view = useStudioStore(s => s.camera.recastFocus)
  const count = useStudioStore(s => s.slots.length)
  const backdrop = useStudioStore(s => s.stage.background === 'studio' &&
    (!s.ui.rightOpen || s.ui.right !== 'export' || s.exportSettings.background === 'stage'))
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const track = slot.recast
  if (!track) return null
  const source = track.storySource
  const solo = !!track.storyClip && count === 1
  const cameras = [solo ? 'follow' : 'shot', ...((solo || source?.alternate) ? ['original'] as const : []), 'free'] as const
  const mode = !track.camera ? 'free' : track.camera.original && (solo || source?.alternate) ? 'original' : cameras[0]
  const background = !!track.background && backdrop

  async function change(options: Parameters<typeof recast.setStoryView>[0]) {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    report()
    setBusy(true)
    try {
      await recast.setStoryView({ ...options, signal: request.signal })
    } catch (error) {
      if (!request.signal.aborted && (error as Error)?.name !== 'AbortError') report('playError')
    } finally {
      if (!request.signal.aborted) setBusy(false)
    }
  }

  function focus(face: boolean) {
    report()
    try {
      if (view?.slot === slot.id && view.face === face) recast.frame()
      else recast.frame(slot.id, face ? 'face' : 'body')
    } catch {
      report('windowError')
    }
  }

  return (
    <>
      <div className="rc-view">
        {view ? <button className="rc-link" onClick={() => recast.frame()}>
          <CornerUpLeft size={14} />{l('resume')}
        </button> : source && <>
          <SelectBox displayLabel={l(mode)} aria-label={t('camera')} disabled={busy}
            value={mode} onChange={e => {
              const value = e.target.value
              void change({ camera: value === 'original' ? 'original' : value !== 'free' })
            }}>
            {cameras.map(c => <option value={c} key={c}>{l(c)}</option>)}
          </SelectBox>
          <button className="rc-image" disabled={busy} aria-pressed={background}
            title={t('background')} onClick={() => void change({ background: !background })}>
            <Image size={14} /><span>{t('background')}</span>
          </button>
        </>}
        {!source && !view && <b>{l('roles')}</b>}
        <IconButton label={l('full')} aria-pressed={view?.slot === slot.id && !view.face}
          disabled={busy} onClick={() => focus(false)}><UserRound size={15} /></IconButton>
        <IconButton label={l('face')} aria-pressed={view?.slot === slot.id && view.face}
          disabled={busy} onClick={() => focus(true)}><ScanFace size={16} /></IconButton>
      </div>
      {!view && solo && mode === 'original' && <small className="rc-note">{l('rawHint')}</small>}
    </>
  )
}

export function PickupControls({ lift }: { lift: () => void }) {
  const l = useLabels()
  const slot = useActiveSlot()
  const [x, y, z] = slot.position
  if (!slot.recast?.pickup)
    return <><small>{l('dragHint')}</small>
      <button className="rc-link" onClick={() => { if (!resumePickup()) lift() }}>{l('lift')}</button></>
  return (
    <><small>{l('dragHint')}</small><div className="rc-pickup">
      <label>{l('across')}<input type="range" value={x} min={-1} max={1} step={0.01}
        onChange={e => recast.movePickup([e.target.valueAsNumber, y, z])} /></label>
      <label>{l('height')}<input type="range" value={y} min={0} max={0.8} step={0.01}
        onChange={e => recast.movePickup([x, e.target.valueAsNumber, z])} /></label>
      <button className="quiet-button" onClick={() => recast.releasePickup()}>{l('drop')}</button>
    </div></>
  )
}
