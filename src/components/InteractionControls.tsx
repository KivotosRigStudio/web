import { droppedFiles } from '../services/furniturePack'
import { useRef, useState } from 'react'
import { useStudioStore, useText, type Slot } from '../store/useStudioStore'
import { modelLabel } from '../services/wikiCatalog'
import type { Vec3 } from '../engine/RigDefinition'
import { canonicalBoneName } from '../engine/RigDefinition'
import type { MessageKey } from '../i18n'
import { ActorButton } from './recast/ActorPicker'
import { SelectBox } from './shared'
import { donorPartAvailable, type BorrowedPart } from '../services/donorParts'

export function ModelSelect({
  value,
  onChange,
  label,
  part,
  target,
}: {
  target?: string
  part?: BorrowedPart
  value: string
  onChange: (id: string) => void
  label: string
}) {
  const models = useStudioStore((s) => s.models),
    lang = useStudioStore((s) => s.language),
    t = useText()
  const files = useStudioStore((s) => s.localFiles)
  if (import.meta.env.LOCAL_PLAYER) return <div className="model-chooser">
    <ActorButton title={label} target={target??part??'cast'} selected={value} part={part} choose={id=>{
      onChange(id)
      useStudioStore.getState().remember(id,target==='face-eye'||target==='face-mouth'?target:part)
    }}/>
  </div>
  const model = models.find(m => m.id === value)
  return (
    <label className="model-select" title={label}>
      <SelectBox
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        displayLabel={model ? modelLabel(model, lang) : (files[value]?.name ?? t('choose'))}
      >
        {!files[value] && !model && <option value={value}>{t('choose')}</option>}
        {Object.entries(files)
          .filter(([id]) => id.startsWith('local:') && (!id.startsWith('local:motion:') || id === value))
          .map(([id, file]) => <option key={id} value={id}>{file.name}</option>)}
        {models.map(m => {
          const missing = part && donorPartAvailable(part, m.id, m.url) === false
          return <option key={m.id} value={m.id} disabled={!!missing}>
            {modelLabel(m, lang)}{missing ? ' · ' + t(part === 'weapon' ? 'noSeparateWeapon' : 'noSeparateHalo') : ''}
          </option>
        })}
      </SelectBox>
    </label>
  )
}
export function CastSelect({ slot }: { slot: Slot }) {
  const t = useText(),
    s = useStudioStore.getState()
  return (
    <ModelSelect
      value={slot.actor}
      label={t('cast') + ' · ' + t('slot') + ' ' + slot.id}
      onChange={(id) => {
        s.focusSlot(slot.id)
        s.assign('actor', id)
      }}
    />
  )
}
export function DropFiles({
  text,
  accept,
  load,
  disabled,
}: {
  text: string
  accept: string
  load: (files: File[]) => void
  disabled?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div
      className="drop-zone"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        if (!disabled) void droppedFiles(e.dataTransfer).then(load, () => load([]))
      }}
    >
      <button type="button" disabled={disabled} onClick={() => ref.current?.click()}>
        {text}
      </button>
      <input
        hidden
        type="file"
        multiple
        ref={ref}
        accept={accept}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          if (files.length) load(files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
function AxisNumber({ label, value, step, limit, unit, change }: {
  label: string
  value: number
  step: number
  limit?: number
  unit?: string
  change: (value: number) => void
}) {
  // Keep incomplete numbers editable while the slider tracks valid input.
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      type="number"
      aria-label={label}
      title={unit ? label + ' (' + unit + ')' : label}
      min={limit === undefined ? undefined : -limit}
      max={limit}
      step={step}
      value={draft ?? Number(value.toFixed(3))}
      onChange={(event) => {
        const input = event.currentTarget
        setDraft(input.value)
        if (Number.isFinite(input.valueAsNumber) && (limit === undefined || Math.abs(input.valueAsNumber) <= limit))
          change(input.valueAsNumber)
      }}
      onBlur={(event) => {
        const number = event.currentTarget.valueAsNumber
        if (limit !== undefined && Number.isFinite(number) && Math.abs(number) > limit)
          change(Math.sign(number) * limit)
        setDraft(null)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

export function AxisSliders({
  label,
  value,
  limit,
  step,
  onChange,
  bounded = false,
  unit,
}: {
  bounded?: boolean
  unit?: string
  label: string
  value: Vec3
  limit: number
  step: number
  onChange: (v: Vec3) => void
}) {
  return (
    <fieldset className="axis-controls" aria-label={label}>
      {!bounded && <legend>{label}</legend>}
      {(['X', 'Y', 'Z'] as const).map((axis, i) => {
        const update = (n: number) => {
          const next: Vec3 = [...value]
          next[i] = n
          onChange(next)
        }
        return (
          <label className="slider-row" key={axis}>
            <span>{axis}</span>
            <input
              type="range"
              aria-label={label + ' ' + axis}
              min={Math.min(-limit, value[i])}
              max={Math.max(limit, value[i])}
              step={step}
              value={value[i]}
              onChange={(e) => update(+e.target.value)}
            />
            <AxisNumber
              label={label + ' ' + axis}
              unit={unit}
              value={value[i]}
              limit={bounded ? limit : undefined}
              step={step}
              change={update}
            />
          </label>
        )
      })}
    </fieldset>
  )
}

const boneKeys: Record<string, MessageKey> = {
  bip001_weapon: 'weapon',
  bip001_r_hand: 'rightHand',
  bip001_l_hand: 'leftHand',
  bip001_head: 'head',
  bip001_spine1: 'spine',
  bip001_pelvis: 'pelvis',
}
export function BoneSelect({
  slotId,
  bone,
  change,
}: {
  slotId: number | null
  bone: string
  change: (slotId: number | null, bone: string) => void
}) {
  const slots = useStudioStore((s) => s.slots),
    runtime = useStudioStore((s) => s.runtime),
    t = useText()
  function boneLabel(name: string) {
    const key = boneKeys[canonicalBoneName(name)]
    return key ? t(key) + ' · ' + name : name
  }
  return (
    <label className="select-row">
      {t('attachment')}
      <SelectBox
        value={slotId === null ? 'world' : slotId + '/' + bone}
        displayLabel={slotId === null ? t('worldOrigin') : boneLabel(bone)}
        onChange={(e) => {
          const value = e.target.value,
            i = value.indexOf('/')
          if (i < 0) change(null, 'world')
          else change(+value.slice(0, i), value.slice(i + 1))
        }}
      >
        <option value="world">{t('worldOrigin')}</option>
        {slots.map((slot) => (
          <optgroup key={slot.id} label={t('slot') + ' ' + slot.id}>
            {(runtime[slot.id]?.attachmentNames ?? []).map((name) => (
              <option key={name} value={slot.id + '/' + name}>
                {boneLabel(name)}
              </option>
            ))}
          </optgroup>
        ))}
      </SelectBox>
    </label>
  )
}
