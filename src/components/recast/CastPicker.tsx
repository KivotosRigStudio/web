import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { ChevronRight, Dices, LockKeyhole, LockKeyholeOpen, RotateCcw } from 'lucide-react'
import { emptyActorFilters, matchingActors } from '../../services/catalogSearch'
import { ActorButton } from './ActorPicker'
import { compatibleActors, partCompatibility, pickerFit, rigFamily } from '../../services/recastCompatibility'
import { knownActor, recastRole, setHead } from '../../services/recastStage'
import { useStudioStore as store, useActiveSlot, useText, motionSource, type Slot } from '../../store/useStudioStore'
import { faceSelection } from '../../engine/RigDefinition'
import { defaultHalo, defaultWeapon } from '../../engine/PropTypes'
import { HaloControls, WeaponControls } from '../PropInspector'
import { useModelLabel } from '../shared'
import './castPicker.css'

const fields = ['actor','head','weapon','halo'] as const
type Part = typeof fields[number]
type Look = Partial<Record<Part,string>>
type Looks = Record<string,Look>
type Seat = { key:string; actor:string; locks?:Slot['randomLocks']; scene?:string; family?:number; weapon?:boolean; halo?:boolean }
const pick = (pool:string[]) => pool[Math.floor(Math.random()*pool.length)]
const usable = (grade?:string) => grade === 'A' || grade === 'B'

export function CastPicker({seats,seat,looks,change,busy,allowed,updateLocks,context,adjustments}:{
  adjustments?: { weapon:ReactNode; halo:ReactNode }
  context?:string
  seats:Seat[]; seat:Seat; looks:Looks; change:(next:Looks,picked?:string)=>void; busy?:boolean
  allowed?:(seat:string,field:Part,body:string)=>string[]
  updateLocks?:(locks:NonNullable<Slot['randomLocks']>)=>void
}) {
  const catalog=store(s=>s.models)
  const lang=store(s=>s.language)
  const filters=store(s=>s.ui.actorFilters??emptyActorFilters)
  const models=useMemo(()=>matchingActors(catalog,'',filters),[catalog,filters])
  const label=useModelLabel(),t=useText()
  const parts={actor:t('bodyPart'),head:t('head'),weapon:t('weapon'),halo:t('haloPart')}
  const sourceNames:Record<string,string>={actorA:t('followBody'),motionB:t('followMotion'),hidden:t('hide')}
  const [localLocks,setLocalLocks]=useState<Record<string,NonNullable<Slot['randomLocks']>>>({})
  const locksFor=(item:Seat)=>item.locks??localLocks[item.key]??{}
  const [notice,setNotice]=useState('')
  const current=looks[seat.key]??{}
  const actor=current.actor || seat.actor
  const locks=locksFor(seat)
  function toggleLock(field:Part) {
    const next={...locks,[field]:!locks[field]}
    if(updateLocks)updateLocks(next)
    else setLocalLocks({...localLocks,[seat.key]:next})
  }
  const seatName=t('slot')+' '+(allowed?seats.indexOf(seat)+1:seat.key)

  function apply(next:Looks,picked?:string) {
    setNotice('')
    change(next,picked)
  }
  function choose(field:Part,id?:string) {
    if(field==='head'&&id===actor)id=undefined
    const grade=id && !sourceNames[id] && pickerFit(field,id,actor,seat.scene,seat.actor,seat.family)?.rating
    const next={...current}
    if(!id||field==='actor'&&id===seat.actor||field==='head'&&id===actor) delete next[field]
    else next[field]=id
    const picked=id&&!sourceNames[id]?id:undefined
    apply({...looks,[seat.key]:next},picked)
    if(picked&&!allowed)store.getState().remember(picked,field)
    if(grade && !usable(grade.grade))setNotice(lang==='zh'?grade.detail:t('poseWarning'))
    else if(id && field==='actor' && rigFamily(id)!==undefined && rigFamily(id)!==(seat.family??rigFamily(seat.actor)))
      setNotice(t('differentRig'))
  }

  function random(kind:'mix'|'all'|Part) {
    const allowedIds=new Set(models.map(m=>m.id))
    const result={...looks}
    const used=new Set<string>()
    let changed=false
    for(const item of kind==='all'?seats:[seat]) {
      const look={...looks[item.key]}
      for(const f of kind==='all'?['actor'] as const:kind==='mix'?fields:[kind]) {
        if(locksFor(item)[f])continue
        const body=look.actor||item.actor
        let pool:string[]
        if(allowed)pool=allowed(item.key,f,body)
        else if(f==='actor') {
          const fit=compatibleActors(item.scene??'',{grades:'AB'}).map(v=>v.actor)
          const family=rigFamily(item.actor)
          pool=fit.length?fit:models.filter(m=>family===undefined||rigFamily(m.id)===family).map(m=>m.id)
        } else pool=models.map(m=>m.id)
        const candidates=pool.filter(id=>{
          if(!allowedIds.has(id) || id===body || id===look[f] || used.has(id))return false
          if(f==='actor')return true
          const ability=partCompatibility(f,id,body)
          return usable(ability?.grade)
        })
        if(!candidates.length)continue
        const value=pick(candidates)
        look[f]=value
        if(f==='actor')used.add(value)
        changed=true
      }
      result[item.key]=look
    }
    if(changed)apply(result)
    else setNotice(t('noRandom'))
  }
  return <fieldset className="cast-picker" disabled={busy}>
    <div className="cast-fields">{fields.map(field=>{
      const selected=current[field] || (field==='actor'?actor:undefined)
      const gear=field==='weapon'||field==='halo'
      const selectedName=selected ? sourceNames[selected]??((gear?t('donor')+' · ':'')+label(selected))
        : t(field==='head'?'followBody':'originalSettings')
      const locked=!!locks[field]
      return <Fragment key={field}>
      <div className="cast-row" data-locked={locked}>
        <ActorButton context={context} className="cast-pick" title={seatName+' · '+parts[field]} target={'part-'+field}
          selected={selected} choose={id=>choose(field,id)} includeLocal={!allowed} locked={locked}
          part={field} receiver={actor} seat={seat}
          choices={gear?sourceNames:field==='head'?{'':t('followBody')}:undefined}>
          <b>{parts[field]}</b><span title={selectedName}>{selectedName}</span><ChevronRight size={13}/>
        </ActorButton>
        <button title={t('lockPart')+' '+parts[field]+' · '+t('lockHint')} aria-label={t('lockPart')+' '+parts[field]}
          aria-pressed={locked} onClick={()=>toggleLock(field)}>{locked?<LockKeyhole/>:<LockKeyholeOpen/>}</button>
        <button title={locked?t('lockHint'):t('randomPart')+' '+parts[field]} aria-label={t('randomPart')+' '+parts[field]}
          disabled={locked} onClick={()=>random(field)}><Dices/></button>
        <button title={t('restorePart')+' '+parts[field]} aria-label={t('restorePart')+' '+parts[field]}
          onClick={()=>choose(field)}><RotateCcw/></button>
      </div>
      {gear && adjustments?.[field]}
      </Fragment>
    })}</div>
    <div className="cast-actions">
      <button onClick={()=>random('mix')}>{t('randomMix')}</button>
      {seats.length>1&&<button onClick={()=>random('all')}>{t('randomAll')}</button>}
      <button onClick={()=>apply({})}>{t('resetCast')}</button>
    </div>
    {notice&&<small role="status">{notice}</small>}
  </fieldset>
}

function originalActor(slot:Slot) {
  const id=motionSource(slot)
  return knownActor(id)?id:slot.actor
}

export function StudioCast() {
  const slots=store(s=>s.slots),active=useActiveSlot()
  const seats=slots.map(slot=>({key:String(slot.id),actor:originalActor(slot),scene:slot.recast?.scene,locks:slot.randomLocks}))
  const looks=Object.fromEntries(slots.map(slot=>[slot.id,{actor:slot.actor,head:slot.headActor,
    weapon:slot.weapon.source==='donorC'?slot.weapon.donor:slot.weapon.source,
    halo:slot.halo.source==='donorC'?slot.halo.donor:slot.halo.source}]))
  function change(next:Looks) {
    const initial = store.getState().joint.original
    const reset = !Object.keys(next).length
    if (reset && initial) {
      const missing = initial.filter(s=>!slots.some(item=>item.id===s.id))
      if (missing.length) {
        const restored = missing.map(slot=>({...slot,actor:originalActor(slot),headActor:undefined}))
        store.setState({slots:[...slots,...restored].sort((a,b)=>a.id-b.id)})
      }
    }
    for(const slot of slots){
      const template = initial?.find(item => item.id===slot.id)
      if (reset && initial && !template) continue
      const look=next[slot.id]??{}
      if(look===looks[slot.id])continue
      const actor=look.actor||originalActor(slot)
      if(actor!==slot.actor)recastRole(slot.id,actor)
      if(look.head!==slot.headActor)setHead(slot.id,look.head)
      const weapon=look.weapon||template?.weapon.source||slot.recast?.initialWeapon||'actorA'
      const halo=look.halo||template?.halo.source||'actorA'
      const patch:Partial<Slot>={}
      if(weapon!==looks[slot.id].weapon || !next[slot.id])patch.weapon=weapon==='actorA'||weapon==='motionB'||weapon==='hidden'?
        {...(reset?defaultWeapon():slot.weapon),source:weapon}:{...slot.weapon,source:'donorC',donor:weapon,attach:slot.weapon.donor?slot.weapon.attach:'rightHand'}
      if(halo!==looks[slot.id].halo || !next[slot.id])patch.halo=halo==='actorA'||halo==='motionB'||halo==='hidden'?
        {...(reset?defaultHalo():slot.halo),source:halo}:{...slot.halo,source:'donorC',donor:halo}
      if (reset && template) {
        patch.weapon=template.weapon
        patch.halo=template.halo
        patch.rig={...store.getState().slots.find(s=>s.id===slot.id)!.rig,...faceSelection(template.rig)}
        if(template.socket && !slot.socket)patch.socket=template.socket
      }
      if(patch.weapon?.source==='actorA' && !slot.rig.showActorWeapon)
        patch.rig={...(patch.rig??store.getState().slots.find(s=>s.id===slot.id)!.rig),showActorWeapon:true}
      if(patch.weapon||patch.halo)store.getState().updateSlot(slot.id,patch)
    }
  }
  return <CastPicker seats={seats} seat={seats.find(s=>s.key===String(active.id))!} looks={looks} change={change}
    adjustments={{weapon:<WeaponControls/>,halo:<HaloControls/>}}
    updateLocks={randomLocks=>store.getState().updateSlot(active.id,{randomLocks})}/>
}
