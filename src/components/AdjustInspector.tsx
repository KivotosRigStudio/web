import { Crosshair, RotateCcw, ScanFace, Search, X } from 'lucide-react'
import { AxisSliders, ModelSelect } from './InteractionControls'
import { WeaponControls, HaloControls, SceneOutliner } from './PropInspector'
import { lazy, Suspense, useState } from 'react'
import {
  bodyParts,
  canonicalBoneName,
  mirrorBoneName,
  weaponKey,
  weaponSourceKey,
  type BoneOverride,
  type FaceTextureSource,
  type PartSource,
} from '../engine/RigDefinition'
import { useActiveSlot, useStudioStore, useText, type Slot, type SlotRuntime } from '../store/useStudioStore'
import { activeClipName } from '../store/activeClip'
import { exShot } from '../engine/ExSequence'
const StudioCast = lazy(() => import('./recast/CastPicker').then(m=>({default:m.StudioCast})))
import { filterCharacters, modelLabel } from '../services/wikiCatalog'
import { IconButton, Portrait, SelectBox, Toggle, useModelLabel } from './shared'

const sources: PartSource[] = ['motionB', 'actorA', 'rest']
const sourceLabels = { motionB: 'motion', actorA: 'actor', rest: 'restLock' } as const
const faceSources = { actorA: 'actor', motionB: 'motion', donorC: 'faceMotionC', auto: 'faceAuto' } as const

function FaceDonorPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const t = useText()
  const models = useStudioStore(s => s.models)
  const language = useStudioStore(s => s.language)
  const [query, setQuery] = useState('')
  const matches = query.trim() ? filterCharacters(models, query, 'all', 'all') : []
  const choose = (id: string) => {
    onChange(id)
    setQuery('')
  }
  return (
    <div className="face-donor">
      <div className="field-label">{t('faceModelC')}</div>
      <div className="face-choice">
        <Portrait id={value} />
        <ModelSelect label={t('faceModelC')} value={value} onChange={choose} />
      </div>
      <div className="search-field">
        <Search size={15} />
        <input type="search" aria-label={t('faceModelC') + ' · ' + t('search')} placeholder={t('search')}
          value={query} onChange={e => setQuery(e.target.value)} />
        {query && <IconButton label={t('clearSearch')} onClick={() => setQuery('')}><X size={14} /></IconButton>}
      </div>
      {query.trim() && (
        <div className="ex-donors">
          {matches.map(model => (
            <button key={model.id} aria-pressed={model.id === value} onClick={() => choose(model.id)}>
              <Portrait id={model.id} />
              {modelLabel(model, language)}
            </button>
          ))}
          {!matches.length && <p role="status" className="empty-state">{t('noModels')}</p>}
        </div>
      )}
    </div>
  )
}

function FaceTextureControls({ slot, runtime }: { slot: Slot; runtime?: SlotRuntime }) {
  const t = useText()
  const update = useStudioStore(s => s.setSlotRig)
  const label = useModelLabel()
  const phase = useStudioStore(activeClipName)
  const shot = exShot(slot, runtime?.clips.find(clip => clip.name === slot.clip)?.duration)
  if (!shot || phase !== slot.clip || shot.id !== slot.exCamera) {
    return <p className="mixer-hint">{t('faceCutinOnly')}</p>
  }
  const { eyeSource, mouthSource, faceDonor, mouthDonor } = slot.rig
  const available = runtime?.status === 'ready' ? runtime.faceTextures : undefined
  const receivesFace = available?.actor?.receive
  const failed = [
    available?.eyeFailed && t('eyeTextureSource')+' · '+label(faceDonor),
    available?.mouthFailed && t('mouthTextureSource')+' · '+label(mouthDonor??faceDonor),
  ].filter(Boolean).join(' / ')
  const eyes = eyeSource === 'donorC', mouth = mouthSource === 'donorC'
  const shared = mouthDonor === undefined
  const usesC = eyes || mouth
  const names = import.meta.env.LOCAL_PLAYER ? { ...faceSources, donorC: 'donor' as const } : faceSources
  const unavailable = receivesFace === false ||
    (eyeSource === 'motionB' && available?.motion?.eyes === false) ||
    (mouthSource === 'motionB' && available?.motion?.mouth === false) ||
    (eyeSource === 'donorC' && available?.donor?.eyes === false) ||
    (mouth && available?.mouthDonor?.mouth === false)
  const motionLabel = (supported?: boolean) => t('motion') + (supported === false ? ' · ' + t('faceTextureMissing') : '')
  return (
    <>
      <label className="select-row" data-source={eyeSource}>
        {t('eyeTextureSource')}
        <SelectBox value={eyeSource} displayLabel={t(names[eyeSource])} disabled={receivesFace === false}
          onChange={e => update(slot.id, { eyeSource: e.target.value as FaceTextureSource })}>
          <option value="actorA">{t('actor')}</option>
          <option value="motionB" disabled={available?.motion?.eyes === false}>{motionLabel(available?.motion?.eyes)}</option>
          <option value="donorC">{t(names.donorC)}</option>
        </SelectBox>
      </label>
      <label className="select-row" data-source={mouthSource}>
        {t('mouthTextureSource')}
        <SelectBox value={mouthSource} displayLabel={t(names[mouthSource])} disabled={receivesFace === false}
          onChange={e => update(slot.id, { mouthSource: e.target.value as Slot['rig']['mouthSource'] })}>
          <option value="auto">{t('faceAuto')}</option>
          <option value="actorA">{t('actor')}</option>
          <option value="motionB" disabled={available?.motion?.mouth === false}>{motionLabel(available?.motion?.mouth)}</option>
          <option value="donorC">{t(names.donorC)}</option>
        </SelectBox>
      </label>
      {usesC && (
        <>
          {import.meta.env.LOCAL_PLAYER ? <div className="face-donor">
            {eyes && mouth && <Toggle label={t('sharedFace')} checked={shared}
              onChange={()=>update(slot.id,{mouthDonor:shared ? faceDonor : undefined})}/>}
            {(eyes || shared) && <>
              <div className="field-label">{t(eyes && mouth && shared ? 'faceBorrow' : eyes ? 'eyeModel' : 'mouthModel')}</div>
              <ModelSelect target={eyes?'face-eye':'face-mouth'} value={faceDonor}
                label={t(eyes && mouth && shared ? 'faceBorrow' : eyes ? 'eyeModel' : 'mouthModel')}
                onChange={value=>update(slot.id,{faceDonor:value})}/>
            </>}
            {mouth && !shared && <>
              <div className="field-label">{t('mouthModel')}</div>
              <ModelSelect target="face-mouth" value={mouthDonor} label={t('mouthModel')}
                onChange={value=>update(slot.id,{mouthDonor:value})}/>
            </>}
          </div> : <FaceDonorPicker key={slot.id} value={faceDonor} onChange={value => update(slot.id, { faceDonor: value })} />}
          {available?.donorStatus === 'loading' && <small role="status">{t('loading')}</small>}
          {available?.donorStatus === 'error' && <small role="alert">
            {failed ? t('slot')+' '+slot.id+' · '+failed+' · '+t('faceFallback')+' '+label(slot.headActor??slot.actor) : t('faceModelFailed')}
          </small>}
        </>
      )}
      {unavailable && <p className="mixer-hint" role="status">{t(receivesFace===false?'faceNotSupported':'motionFaceUnavailable')}</p>}
    </>
  )
}

export function AdjustInspector() {
  const slot = useActiveSlot(),
    { rig } = slot,
    t = useText()
  const runtime = useStudioStore((s) => s.runtime[slot.id])
  const ui = useStudioStore((s) => s.ui)
  const setUI = useStudioStore((s) => s.updateUI)
  const slots = useStudioStore((s) => s.slots.length)
  const mounted = useStudioStore((s) => s.props.length)
  const update = useStudioStore((s) => s.setSlotRig)
  const set = (value: Partial<typeof rig>) => update(slot.id, value)
  const [search, setSearch] = useState('')
  const names = runtime?.sourceNames ?? [],
    targets = runtime?.targetNames ?? []
  const selected = targets.includes(rig.selectedBone) ? rig.selectedBone : ''
  const override = rig.overrides[selected] ?? {}
  const edit = (patch: BoneOverride) => {
    const overrides = { ...rig.overrides },
      value = { ...override, ...patch }
    if (!value.muted && !value.source && !value.rotation?.some(Boolean)) delete overrides[selected]
    else overrides[selected] = value
    set({ overrides })
  }
  const mapping = new Map(names.map((name) => [canonicalBoneName(name), name]))
  const auto = (name: string) => {
    if (runtime?.manualOnlyTargets?.has(name)) return undefined
    const key = canonicalBoneName(name)
    if (weaponKey.test(key)) {
      const source = weaponSourceKey(key, rig.mirror, mapping)
      return source && mapping.get(source)
    }
    return mapping.get(rig.mirror ? mirrorBoneName(key) : key)
  }
  const filtered = targets.filter((name) => name.toLowerCase().includes(search.trim().toLowerCase()))
  const actorClips = runtime?.actorClips ?? []
  const activeSecondaryClip = actorClips.some((c) => c.name === rig.secondaryClip)
    ? rig.secondaryClip
    : (actorClips[0]?.name ?? '')
  const autoMappingLabel = t('autoMapping') + ' · ' + (auto(selected) ?? '—')
  const [castOpen,setCastOpen]=useState(false)
  return (
    <div className="inspector-scroll adjust-inspector">
      {import.meta.env.LOCAL_PLAYER && (!slot.recast || ui.left !== 'recast' || !ui.leftOpen) &&
        <details className="control-section cast-section" onToggle={e=>setCastOpen(e.currentTarget.open)}>
          <summary>{t('castEditor')}</summary>
          {castOpen&&<Suspense fallback={<small>{t('castLoading')}</small>}><StudioCast/></Suspense>}
        </details>}
      <section className="control-section face-controls">
        <h3><ScanFace />{t('faceControls')}</h3>
        <Toggle
          label={t('expressionSync')}
          checked={rig.expressionSync}
          onChange={() => set({ expressionSync: !rig.expressionSync })}
        />
        {slot.jpEx ? <FaceTextureControls slot={slot} runtime={runtime} /> : import.meta.env.LOCAL_PLAYER && <p className="mixer-hint">{t('useFaceInEx')}</p>}
      </section>
      <WeaponControls />
      <HaloControls />
      <section className="control-section">
        <h3>
          <Crosshair />
          {t('rootMode')}
        </h3>
        <div className="rig-segment">
          {(['ground-scaled', 'prop-locked'] as const).map((mode) => (
            <button key={mode} aria-pressed={rig.rootMode === mode} onClick={() => set({ rootMode: mode })}>
              {t(mode === 'ground-scaled' ? 'groundScaled' : 'propLocked')}
            </button>
          ))}
        </div>
        <Toggle
          label={t('hairPhysics')}
          checked={rig.spring.enabled}
          onChange={() => set({ spring: { ...rig.spring, enabled: !rig.spring.enabled } })}
        />
        <Toggle label={t('mirror')} checked={rig.mirror} onChange={() => set({ mirror: !rig.mirror })} />
      </section>
      <details className="disclosure">
        <summary>{t('bodyMixer')}</summary>
        <p className="mixer-hint">{t('cycleSource')}</p>
        <div className="part-mixer">
          {bodyParts.map((part) => {
            const mode = rig.mixer[part]
            return (
              <button
                key={part}
                data-source={mode}
                aria-label={t(part) + ' · ' + t(sourceLabels[mode])}
                onClick={() =>
                  set({
                    mixer: { ...rig.mixer, [part]: sources[(sources.indexOf(mode) + 1) % sources.length] },
                  })
                }
              >
                <strong>{t(part)}</strong>
                <span>{t(sourceLabels[mode])}</span>
              </button>
            )
          })}
        </div>
        {Object.values(rig.mixer).includes('actorA') && (
          <label className="rig-select">
            {t('secondaryClip')}
            <SelectBox
              value={activeSecondaryClip}
              displayLabel={activeSecondaryClip}
              disabled={!actorClips.length}
              onChange={(e) => set({ secondaryClip: e.target.value })}
            >
              {actorClips.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </SelectBox>
          </label>
        )}
      </details>
      <details className="disclosure">
        <summary>{t('rootTuning')}</summary>
        <div className="rig-subheading">
          <span>{t('rootOffset')}</span>
          <button className="rig-reset" onClick={() => set({ offset: [0, 0, 0], armSpread: 0 })}>
            <RotateCcw size={12} />
            {t('zeroOffset')}
          </button>
        </div>
        <AxisSliders bounded
          label={t('rootOffset')}
          value={rig.offset}
          limit={0.5}
          step={0.001}
          unit="m"
          onChange={(offset) => set({ offset })}
        />
        <label className="slider-row">
          <span>{t('armSpread')}</span>
          <input
            type="range"
            min="0"
            max="30"
            step="0.5"
            value={rig.armSpread}
            onChange={(e) => set({ armSpread: Number(e.target.value) })}
          />
          <code>{rig.armSpread.toFixed(1)}°</code>
        </label>
        {rig.spring.enabled &&
          (['stiffness', 'damping', 'wind'] as const).map((key) => (
            <label className="slider-row" key={key}>
              <span>{t(key)}</span>
              <input
                type="range"
                min="0"
                max="1"
                step=".01"
                value={rig.spring[key]}
                onChange={(e) => set({ spring: { ...rig.spring, [key]: Number(e.target.value) } })}
              />
              <code>{Math.round(100 * rig.spring[key])}%</code>
            </label>
          ))}
      </details>
      <details className="disclosure remapper">
        <summary>{t('mappingSkeleton')}</summary>
        <Toggle
          label={t('skeleton')}
          checked={ui.skeleton}
          onChange={() => setUI({ skeleton: !ui.skeleton })}
        />
        <label className="search-field">
          <Search size={14} />
          <input
            type="search"
            aria-label={t('boneSearch')}
            placeholder={t('boneSearch')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="bone-list">
          {filtered.map((name) => {
            const src = rig.overrides[name]?.source ?? auto(name) ?? '—'
            return (
              <button
                key={name}
                title={name + ' ← ' + src}
                aria-pressed={selected === name}
                onClick={() => {
                  set({ selectedBone: name })
                  useStudioStore.getState().updateUI({ skeleton: true })
                }}
              >
                <span>{name}</span>
                <small>← {src}</small>
              </button>
            )
          })}
          {!filtered.length && (
            <p className="empty-state">{t(runtime?.status === 'ready' && !targets.length ? 'noTargetRig' : 'noBones')}</p>
          )}
        </div>
        {selected && (
          <>
            <label className="rig-select">
              {t('sourceBone')}
              <SelectBox
                value={override.source ?? ''}
                displayLabel={override.source ?? autoMappingLabel}
                onChange={(e) => edit({ source: e.target.value || undefined })}
              >
                <option value="">{autoMappingLabel}</option>
                {names.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </SelectBox>
            </label>
            <Toggle
              label={t('restLock')}
              checked={!!override.muted}
              onChange={() => edit({ muted: !override.muted })}
            />
            <div className="field-label">{t('rotationOffset')}</div>
            <AxisSliders bounded
              label={t('rotationOffset')}
              value={override.rotation ?? [0, 0, 0]}
              limit={180}
              step={1}
              unit="°"
              onChange={(rotation) => edit({ rotation })}
            />
          </>
        )}
        <button
          className="rig-reset"
          disabled={!Object.keys(rig.overrides).length}
          onClick={() => set({ overrides: {} })}
        >
          <RotateCcw size={12} />
          {t('resetMapping')}
        </button>
      </details>
      <details className="disclosure">
        <summary>
          {t('sceneSlots')}
          {(slots > 1 || mounted > 0) && <span className="counter">{slots + mounted}</span>}
        </summary>
        <div className="field-label">{t('gizmo')}</div>
        <div className="weapon-options" role="group" aria-label={t('gizmo')}>
          {(['off', 'move', 'rotate', 'scale'] as const).map((gizmo) => (
            <button key={gizmo} aria-pressed={ui.gizmo === gizmo} onClick={() => setUI({ gizmo })}>
              {t(gizmo)}
            </button>
          ))}
        </div>
        <SceneOutliner />
      </details>
    </div>
  )
}
