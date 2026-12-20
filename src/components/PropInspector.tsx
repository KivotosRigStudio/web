import { embeddedPartVisible } from '../engine/EmbeddedPropDefaults'
import type { ReactNode } from 'react'
import type { BorrowedPart } from '../services/donorParts'
import { meshLabel } from '../i18n/meshLabels'
import { Box, Crosshair, Layers3, RotateCcw, Trash2 } from 'lucide-react'
import { identityTransform, type HaloSettings, type MountedProp, type WeaponSettings } from '../engine/PropTypes'
import { useActiveSlot, useStudioStore, useText } from '../store/useStudioStore'
import { AxisSliders, BoneSelect } from './InteractionControls'
import { Toggle, IconButton, SelectBox, useModelLabel } from './shared'

function MountedList() {
  const t = useText(),
    label = useModelLabel(),
    props = useStudioStore((s) => s.props),
    selected = useStudioStore((s) => s.selectedProp)
  const s = useStudioStore.getState()
  const edit = (prop: MountedProp, change: Partial<MountedProp>) => s.upsertProp({ ...prop, ...change })
  return (
    <section>
      <h3 className="work-heading">
        <Box size={15} />
        {t('mounted')}
        <span className="counter">{props.length}</span>
      </h3>
      {!props.length && <small>{t('emptyMounted')}</small>}
      {props.map((p) => (
        <article className="asset-row mounted-row" data-active={selected === p.id} key={p.id}>
          <div className="mount-title">
            <button className="asset-title" onClick={() => s.selectProp(p.id)}>
              <Crosshair size={14} />
              <b>{p.name ?? label(p.modelId)}</b>
            </button>
            <IconButton label={t('deleteProp')} onClick={() => s.removeProp(p.id)}>
              <Trash2 size={13} />
            </IconButton>
          </div>
          {p.subset !== 'whole' && <small>{p.subset === 'weapon' ? t('weapon') : p.subset}</small>}
          {p.status !== 'ready' && (
            <small role="status">{t(p.status === 'error' ? 'propFailed' : 'loading')}</small>
          )}
          {selected === p.id && (
            <div className="asset-detail">
              <Toggle
                label={t('visible')}
                checked={p.visible}
                onChange={() => edit(p, { visible: !p.visible })}
              />
              <BoneSelect
                slotId={p.slotId}
                bone={p.bone}
                change={(slotId, bone) => edit(p, { slotId, bone })}
              />
              {p.clips.length > 0 && (
                <>
                  <Toggle
                    label={t('syncAnimation')}
                    checked={p.syncAnimation}
                    onChange={() => edit(p, { syncAnimation: !p.syncAnimation })}
                  />
                  <label className="select-row">
                    {t('clips')}
                    <SelectBox
                      value={p.clip}
                      displayLabel={p.clip}
                      onChange={(e) => edit(p, { clip: e.target.value })}
                    >
                      {p.clips.map((c) => (
                        <option key={c.name}>{c.name}</option>
                      ))}
                    </SelectBox>
                  </label>
                </>
              )}
              <AxisSliders
                label={t('position')}
                value={p.position}
                limit={3}
                step={0.01}
                onChange={(position) => edit(p, { position })}
              />
              <AxisSliders
                label={t('rotation')}
                value={p.rotation}
                limit={180}
                step={1}
                onChange={(rotation) => edit(p, { rotation })}
              />
              <AxisSliders
                label={t('scale')}
                value={p.scale}
                limit={3}
                step={0.01}
                onChange={(scale) => edit(p, { scale: scale.map((v) => v || 0.001) as typeof scale })}
              />
              <button className="rig-reset" onClick={() => edit(p, identityTransform())}>
                <RotateCcw size={12} />
                {t('zeroOffset')}
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  )
}
function SourceControls({
  offsetLabel, value, part, change, error, children,
}: {
  offsetLabel: string
  value: HaloSettings
  part: BorrowedPart
  change: (change: Partial<HaloSettings>) => void
  error?: string
  children?: ReactNode
}) {
  const t = useText()
  return (
    <>
      {value.source === 'donorC' && error && <small role="alert">{error}</small>}
      <details className="disclosure grip-offset" data-part={part}>
        <summary>{offsetLabel} · GLB</summary>
        <label className="local-donor">
          {t('openGlb')}
          <input type="file" accept=".glb" onChange={e => {
            const file = e.target.files?.[0]
            if (file) {
              const state = useStudioStore.getState()
              const donor = state.registerFile(file)
              change({ source: 'donorC', donor })
              state.remember(donor, part)
            }
            e.target.value = ''
          }}/>
        </label>
        {value.source !== 'hidden' && <>
          {children}
          <AxisSliders
            label={t('rootOffset')}
            value={value.position}
            onChange={(position) => change({ position })}
            limit={1}
            step={0.005}
          />
          <AxisSliders
            label={t('rotationOffset')}
            value={value.rotation}
            onChange={(rotation) => change({ rotation })}
            limit={180}
            step={1}
          />
          <label className="slider-row">
            <span>{t('scale')}</span>
            <input
              type="range"
              min=".01"
              max="4"
              step=".01"
              value={value.scale}
              onChange={(e) => change({ scale: +e.target.value })}
            />
            <code>{value.scale.toFixed(2)}×</code>
          </label>
          <button
            className="rig-reset"
            onClick={() => change({ position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 })}
          >
            <RotateCcw size={12} />
            {t('zeroOffset')}
          </button>
        </>}
      </details>
    </>
  )
}

export function EmbeddedProps() {
  const t = useText(), slot = useActiveSlot()
  const runtime = useStudioStore(s => s.runtime[slot.id])
  const s = useStudioStore.getState()
  if (!runtime?.propGroups.length) return null
  return (
    <section className="control-section">
      <h3 className="work-heading">
        <Layers3 size={15} />
        {t('embeddedProps')}
      </h3>
      {runtime?.propGroups.map((name, i) => {
        const checked = embeddedPartVisible(slot, name, !!runtime.crossProps, !!runtime.propHeadwear?.has(name))
        return (
          <Toggle key={name} title={name} label={meshLabel(name, i, t)} checked={checked}
            onChange={() => s.updateSlot(slot.id, { embedded: { ...slot.embedded, [name]: !checked } })} />
        )
      })}
    </section>
  )
}

export function WeaponControls() {
  const t = useText(),
    slot = useActiveSlot(),
    runtime = useStudioStore((s) => s.runtime[s.activeId])
  const s = useStudioStore.getState(),
    w = slot.weapon
  function weapon(change: Partial<WeaponSettings>) {
    s.updateSlot(slot.id, {
      weapon: { ...w, ...(import.meta.env.LOCAL_PLAYER && change.source==='donorC' && !w.donor && {attach:'rightHand'}), ...change },
      ...(change.source === 'actorA' ? { rig: { ...slot.rig, showActorWeapon: true } } : {}),
    })
  }
  return (
    <SourceControls
      part="weapon"
      offsetLabel={t('gripOffset')}
      value={w}
      change={weapon}
      error={runtime?.donorError ? t('propFailed') : undefined}
    >
      <label className="select-row">
        {t('attachMode')}
        <SelectBox
          value={w.attach}
          displayLabel={t(w.attach === 'weaponTrack' ? 'followWeapon' : 'snapHand')}
          onChange={(e) => weapon({ attach: e.target.value as WeaponSettings['attach'] })}
        >
          <option value="weaponTrack">{t('followWeapon')}</option>
          <option value="rightHand">{t('snapHand')}</option>
        </SelectBox>
      </label>
    </SourceControls>
  )
}
export function HaloControls() {
  const t = useText()
  const slot = useActiveSlot()
  const failed = useStudioStore((s) => s.runtime[slot.id]?.haloDonorError)
  const updateSlot = useStudioStore((s) => s.updateSlot)
  return (
    <SourceControls
      part="halo"
      offsetLabel={t('haloOffset')}
      value={slot.halo}
      change={(patch) => updateSlot(slot.id, { halo: { ...slot.halo, ...patch } })}
      error={failed ? t('haloFailed') : undefined}
    />
  )
}

export function SceneOutliner() {
  const t = useText(),
    label = useModelLabel(),
    slots = useStudioStore((s) => s.slots)
  const active = useStudioStore((s) => s.activeId),
    selected = useStudioStore((s) => s.selectedProp),
    s = useStudioStore.getState()
  return (
    <>
      <h3 className="work-heading">
        <Layers3 size={15} />
        {t('outliner')}
      </h3>
      {s.joint.original && <button className="rig-reset" onClick={() => {
        for (const member of s.joint.original ?? []) {
          if (slots.some(v=>v.id===member.id && v.recast?.scene===member.recast?.scene))
            s.transformSlot(member.id,{position:member.position,rotation:member.rotation,scale:member.scale})
        }
      }}><RotateCcw size={12}/>{t('restorePositions')}</button>}
      {slots.map((slot) => (
        <article className="asset-row" key={slot.id} data-active={active === slot.id && !selected}>
          <button className="asset-title" onClick={() => s.focusSlot(slot.id)}>
            <Crosshair size={14} />
            <small>
              {t('slot')} {slot.id}
            </small>
            <b>{label(slot.actor)}</b>
          </button>
          {active === slot.id && !selected && (
            <div className="asset-detail">
              <AxisSliders
                label={t('position')}
                value={slot.position}
                limit={4}
                step={0.01}
                onChange={(position) => s.transformSlot(slot.id, { position })}
              />
              <AxisSliders
                label={t('rotation')}
                value={slot.rotation}
                limit={180}
                step={1}
                onChange={(rotation) => s.transformSlot(slot.id, { rotation })}
              />
              <div className="slot-actions">
                <button className="rig-reset" onClick={() => s.transformSlot(slot.id, identityTransform())}>
                  <RotateCcw size={12} />
                  {t('zeroOffset')}
                </button>
                {slots.length > 1 && <button onClick={() => s.removeSlot(slot.id)}>{t('removeSlot')}</button>}
              </div>
            </div>
          )}
        </article>
      ))}
      <MountedList />
    </>
  )
}
