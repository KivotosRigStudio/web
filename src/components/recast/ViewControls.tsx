import { resumePickup } from '../../services/recastActions'
import { CornerUpLeft, Image, ScanFace, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { recast } from '../../services/recast'
import { hasExLayers, loadExLayers } from '../../engine/ExEffects'
import { exVehicle } from '../../engine/ExPerformance'
import { exPairOptions } from '../../engine/ExSequence'
import { defaultExAudio, exAudioPlan } from '../../engine/ExAudio'
import { useActiveSlot, useStudioStore, useText } from '../../store/useStudioStore'
import { IconButton, SelectBox } from '../shared'
import { useLabels, type Label } from './labels'

export function ViewControls({ report, edit }: { report: (message?: Label) => void; edit?: () => void }) {
  const slot = useActiveSlot()
  const l = useLabels(), t = useText()
  const view = useStudioStore(s => s.camera.recastFocus)
  const count = useStudioStore(s => s.slots.length)
  const main = useStudioStore(s=>s.slots.find(v=>v.recast?.role==='main'&&v.recast.scene.startsWith('ex/')))
  const free = useStudioStore(s=>s.camera.exFree)
  const pair = main ? exPairOptions(main,main.externalClips) : undefined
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

  async function changeEx(rider?:boolean) {
    if (!main?.recast) return
    const shot = main.recast.scene.slice(3)
    const s=useStudioStore.getState()
    const req=new AbortController()
    pending.current=req
    setBusy(true)
    report()
    try {
      if (rider===undefined && main.exCamera) {
        if (!main.exEffects) await loadExLayers(shot)
        if (!req.signal.aborted && useStudioStore.getState().slots.includes(main))
          s.updateSlot(main.id,{exEffects:shot,recast:{...main.recast,exParticles:!main.exEffects || main.recast.exParticles===false}})
      } else {
        const actors:Record<string,string>={},heads:Record<string,string>={}
        for(const member of s.slots) {
          const key=member.recast?.role
          if(!key || (key==='rider' && rider===false))continue
          actors[key]=member.actor
          if(member.headActor)heads[key]=member.headActor
        }
        await recast.play(main.recast.scene,{rider,actors,heads,signal:req.signal,playing:false,loop:s.timeline.loop})
        for(const member of useStudioStore.getState().slots){
          const old=s.slots.find(o=>o.recast?.role===member.recast?.role)
          if(old)s.updateSlot(member.id,{weapon:old.weapon,halo:old.halo,exAudio:old.exAudio,
            recast:{...member.recast!,exParticles:old.recast?.exParticles,exScene:old.recast?.exScene}})
        }
        s.seek(s.timeline.time)
        s.setTimeline({playing:s.timeline.playing})
      }
    } catch { if(!req.signal.aborted)report('playError') }
    finally { if(!req.signal.aborted)setBusy(false) }
  }

  return (
    <>
      {main?.recast && <div className="ex-controls">
        <div className="cast-actions">
          <button aria-pressed={!free&&!view&&!!main.exCamera} disabled={busy} onClick={()=>{
            if(!main.exCamera)void changeEx()
            else recast.frame()
          }}>{l('original')}</button>
          <button aria-pressed={!!free} disabled={!main.exCamera} onClick={()=>useStudioStore.setState(s=>({
            camera:{preset:'front',exFree:true,revision:s.camera.revision+1}
          }))}>{l('free')}</button>
          {main.exEffects&&<button disabled={busy} aria-pressed={main.recast.exScene!==false}
            onClick={()=>useStudioStore.getState().updateSlot(main.id,{recast:{...main.recast!,exScene:main.recast!.exScene===false}})}>{t('showSet')}</button>}
          {hasExLayers(main.recast.scene.slice(3))&&<button disabled={busy} aria-pressed={!!main.exEffects && main.recast.exParticles!==false}
            onClick={()=>void changeEx()}>{t('showFx')}</button>}
        </div>
        {main.recast.scene==='ex/'+exVehicle.id&&<button className="rc-link" disabled={busy} aria-pressed={count>1}
          onClick={()=>void changeEx(count===1)}>{count>1?t('hideCrew'):t('showCrew')}</button>}
        {pair && <SelectBox aria-label={t('battleLink')} value={main.exBattle??''}
          displayLabel={main.exBattle?t('linkBattle')+' '+(pair.battles.findIndex(c=>c.name===main.exBattle)+1):t('onlyEx')}
          onChange={e=>useStudioStore.getState().updateSlot(main.id,{exBattle:e.target.value||undefined})}>
          <option value="">{t('onlyEx')}</option>
          {pair.battles.map((c,i)=><option key={c.name} value={c.name}>{t('linkBattle')} {i+1} · {c.duration.toFixed(1)} s</option>)}
        </SelectBox>}
        <details><summary>{t('exSound')}</summary>
          <div className="cast-actions">
            {(['original','target','off'] as const).map(key=><button key={key}
              disabled={key==='target'&&!exAudioPlan(main,useStudioStore.getState().timeline.duration)?.target}
              aria-pressed={(main.exAudio??defaultExAudio).voice===key}
              onClick={()=>recast.exAudio({voice:key})}>{({original:t('originalVoice'),target:t('recastVoice'),off:t('noVoice')})[key]}</button>)}
          </div>
          <div className="cast-actions">
            <button aria-pressed={(main.exAudio??defaultExAudio).sfx} onClick={()=>recast.exAudio({sfx:!(main.exAudio??defaultExAudio).sfx})}>{t('soundFx')}</button>
            <button aria-pressed={(main.exAudio??defaultExAudio).music!=='off'} onClick={()=>recast.exAudio({music:(main.exAudio??defaultExAudio).music==='off'?'Normal':'off'})}>{t('exMusic')}</button>
          </div>
        </details>
      </div>}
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
          {source.hasBackground && <button className="rc-image" disabled={busy} aria-pressed={background}
            title={t('background')} onClick={() => void change({ background: !background })}>
            <Image size={14} /><span>{t('background')}</span>
          </button>}
        </>}
        {!source && !view && <b>{l('roles')}</b>}
        {edit && !source && !view && <button className="rc-edit-shortcut" onClick={edit}>
          <UserRound size={14}/>{t('recast')}
        </button>}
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
