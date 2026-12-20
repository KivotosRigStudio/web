import { loadNativeCatalog, type NativeClip } from '../services/recastCatalog'
import { nativeActuation } from '../services/nativeActuation'
import { actionLabel } from './recast/motionLabels'
import { hideNonBodyLabel, motionLabel } from '../i18n/nativeActuation'
import { ActorList } from './recast/ActorPicker'
import { CafeLibrary } from './CafeLibrary'
import { JointLibrary } from './JointLibrary'
import { PropLibrary } from './PropLibrary'
import {
  Archive,
  Check,
  RotateCcw,
  History,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Plus,
  Link2,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Search,
  X,
} from 'lucide-react'
import { lazy, Suspense, memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { exDonorForMotion } from '../engine/jpRoster'
import { translate, type Language } from '../i18n'
import { extraOutfitTags, filterCharacters, variantLabel, modelLabel, type CatalogModel } from '../services/wikiCatalog'
import { useLabels } from './recast/labels'
import { seatLabel } from './recast/positions'
import { activeClipName } from '../store/activeClip'
import { knownActor } from '../services/recastStage'
import { motionSource, useStudioStore, useText, useActiveSlot, type AssignmentTarget, type Slot } from '../store/useStudioStore'
import { schoolNames, schoolLabels, type School } from '../i18n/schools'
import { hasExLayers, loadExLayers } from '../engine/ExEffects'
import { JpExLibrary } from './JpExLibrary'
import { exPairOptions, linkedExBattle } from '../engine/ExSequence'
import { exShot, loadExShot } from '../engine/ExCamera'
import { clipSequence, describeClip, sequenceDuration, type ClipCategory, type ClipInfo } from '../engine/AnimationUtils'
import { PickerFace, IconButton, Portrait, SelectBox, Tabs, useModelLabel } from './shared'

const RecastLibrary = lazy(() => import('./recast/RecastLibrary'))

const featuredTags = ['NPC', 'Default', 'Swimsuit', 'Dress', 'Band', 'Maid']
function selectModel(target: AssignmentTarget, id: string) {
  useStudioStore.getState().assign(target, id)
}
const CharacterCard = memo(function CharacterCard({
  model,
  actor,
  motion,
  target,
  lang,
}: {
  model: CatalogModel
  target: AssignmentTarget
  actor: boolean
  motion: boolean
  lang: Language
}) {
  const hasEx = !!exDonorForMotion(model.id)
  const outfit = model.tags.map((tag) => variantLabel(tag, lang)).join(' / ')
  return (
    <button
      type="button"
      className={'character-card' + (actor || motion ? ' assigned' : '')}
      aria-label={modelLabel(model, lang) + (hasEx ? ' · ' + translate(lang, 'hasEx') : '')}
      aria-pressed={target === 'actor' ? actor : motion}
      title={modelLabel(model, lang)}
      onClick={() => selectModel(target, model.id)}
    >
      <PickerFace id={model.id} />
      <span className="card-identity">
        <strong>{model.names[lang]}</strong>
        <small title={model.student + ' · ' + outfit}>
          {lang !== 'en' && model.student + ' · '}
          {outfit}
        </small>
      </span>
      {(hasEx || actor || motion) && <span className="picker-flags">
        {hasEx && <span title={translate(lang, 'hasEx')}>EX</span>}
        {(actor || motion) && <Check size={12} />}
      </span>}
    </button>
  )
})
function ShotToggle({ slot, duration }: { slot: ReturnType<typeof useActiveSlot>; duration?: number }) {
  const t = useText()
  const shot = exShot(slot, duration)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [layerState, setLayerState] = useState<'idle' | 'loading' | 'failed'>('idle')
  if (!shot) return null
  const active = slot.exCamera === shot.id
  async function toggle() {
    if (!shot) return
    const store = useStudioStore.getState()
    if (active) return store.updateSlot(slot.id, { exCamera: undefined })
    setLoading(true)
    setFailed(false)
    try {
      await loadExShot(shot)
      const current = useStudioStore.getState().slots.find((s) => s.id === slot.id)
      if (current && exShot(current, duration) === shot) store.updateSlot(slot.id, { exCamera: shot.id })
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }
  async function toggleLayers() {
    if (!shot) return
    const s = useStudioStore.getState()
    if (slot.exEffects === shot.id) return s.updateSlot(slot.id, { exEffects: undefined })
    setLayerState('loading')
    try {
      await loadExLayers(shot.id)
      const current = useStudioStore.getState().slots.find((item) => item.id === slot.id)
      if (current?.exCamera === shot.id && exShot(current, duration) === shot)
        s.updateSlot(slot.id, { exEffects: shot.id })
      setLayerState('idle')
    } catch {
      setLayerState('failed')
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={toggle}
        disabled={loading}
        aria-busy={loading}
        aria-pressed={active}
        className={active ? 'active' : ''}
      >
        {t(failed ? 'exCameraFailed' : 'exCamera')}
        {loading && '…'}
      </button>
      {active && hasExLayers(shot.id) && (
        <button
          type="button"
          onClick={toggleLayers}
          aria-pressed={slot.exEffects === shot.id}
          disabled={layerState === 'loading'}
        >
          {t(layerState === 'failed' ? 'exLayersFailed' : 'exLayers')}
          {layerState === 'loading' && '…'}
        </button>
      )}
    </>
  )
}

function ExSequenceControl({ slot, clips }: { slot: ReturnType<typeof useActiveSlot>; clips: ClipInfo[] }) {
  const t = useText()
  const options = exPairOptions(slot, clips)
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!options) return null
  const { cutin, shot, battles } = options
  const linked = linkedExBattle(slot, clips)
  const selectedPhase = linked ?? battles.find((clip) => clip.name === (choice || slot.clip)) ?? battles[0]
  const selected = selectedPhase.name

  const battleLabel = (clip: (typeof battles)[number]) =>
    t('skillPhase') + ' ' + (battles.indexOf(clip) + 1) + ' · ' + clip.duration.toFixed(2) + ' s'
  async function toggle() {
    const state = useStudioStore.getState()
    if (linked) {
      state.updateSlot(slot.id, { exBattle: undefined })
      return
    }
    setBusy(true)
    setFailed(false)
    try {
      await loadExShot(shot)
      let effects: string | undefined
      if (slot.exCamera !== shot.id && hasExLayers(shot.id)) {
        try {
          await loadExLayers(shot.id)
          effects = shot.id
        } catch {
          // Optional layers can be retried separately from the motion sequence.
        }
      }
      const latest = useStudioStore.getState()
      const current = latest.slots.find((item) => item.id === slot.id)
      const pair = current && exPairOptions(current, latest.runtime[slot.id]?.clips ?? [])
      if (
        latest.activeId === slot.id && current?.clip === slot.clip &&
        current.clipSelectionRevision === slot.clipSelectionRevision &&
        current.externalClips === slot.externalClips &&
        pair?.shot === shot &&
        pair.battles.some((c) => c.name === selected)
      ) {
        if (slot.jpEx && slot.clip !== cutin.name) {
          latest.setStage({ background: 'studio' })
          latest.setExport({ background: 'stage' })
        }
        latest.updateSlot(slot.id, {
          clip: cutin.name,
          exCamera: shot.id,
          exBattle: selected,
          ...(effects && { exEffects: effects }),
        })
      }
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button type="button" onClick={toggle} disabled={busy} aria-busy={busy} aria-pressed={!!linked}>
        {t(failed ? 'exCameraFailed' : 'exSequence')}
        {busy && '…'}
      </button>
      {battles.length > 1 && (
        <SelectBox
          title={selected}
          displayLabel={battleLabel(selectedPhase)}
          value={selected}
          disabled={busy}
          aria-label={t('exBattlePhase')}
          onChange={(event) => {
            setChoice(event.target.value)
            if (linked) useStudioStore.getState().updateSlot(slot.id, { exBattle: event.target.value })
          }}
        >
          {battles.map((c) => (
            <option key={c.name} value={c.name} title={c.name}>
              {battleLabel(c)}
            </option>
          ))}
        </SelectBox>
      )}
    </>
  )
}

function ClipPicker({ native, playScene }: { native?: NativeClip[]; playScene?: (scene: string) => void }) {
  const t = useText(),
    slot = useActiveSlot(),
    runtime = useStudioStore((s) => s.runtime[s.activeId]),
    setClip = useStudioStore((s) => s.setClip)
  const open = useStudioStore((s) => s.ui.clipsOpen) ??
    (typeof window === 'undefined' || (window.innerWidth > 640 && window.innerHeight >= 700))
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | ClipCategory>('all')
  const chain = useStudioStore((s) => s.timeline.chainStartEnd)
  const [importing, setImporting] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState(false)
  async function importMotion(input: File) {
    const target = slot
    setImportError(false)
    setImporting(true)
    try {
      const { ModelLoader } = await import('../engine/ModelLoader')
      const model = await new ModelLoader(1).load(input)
      try {
        if (!model.animations.length) throw new Error('empty_clips')
        const state = useStudioStore.getState()
        const current = state.slots.find((s) => s.id === target.id)
        if (current?.motion === target.motion && current.externalClips === target.externalClips)
          state.applyExternalClips(target.id, model.animations)
      } finally {
        model.dispose()
      }
    } catch {
      setImportError(true)
    } finally {
      setImporting(false)
    }
  }
  const lang = useStudioStore(s => s.language)
  const source = motionSource(slot)
  const sourceUrl = useStudioStore(s => s.models.find(m => m.id === source)?.url)
  const hideNonBody = useStudioStore(s => s.ui.bodyClipsOnly)
  const loaded = runtime?.clips ?? []
  const imported = new Set(slot.externalClips.map(c => c.name))
  const named = new Set(native?.map(c => c.name))
  const extras = native ? loaded.filter(c => !named.has(c.name) || imported.has(c.name)) : []
  const clips = native ? native.map(describeClip) : loaded
  const duplicated = (clip: ClipInfo) => !!native && named.size < native.length &&
    clips.some(c => c !== clip && c.name === clip.name)
  const scopes = clips.map((c, i) => nativeActuation(source, native?.[i] ?? c, sourceUrl))
  const current = slot.recast?.nativeClip
  const selected = native && current ? native.findIndex(c => c.index === current.index)
    : native && imported.has(slot.clip) ? -1 : clips.findIndex(c => c.name === slot.clip)
  const selectedScope = scopes[selected]
  const caption = (name:string) => import.meta.env.LOCAL_PLAYER && (native || !imported.has(name)) && sourceUrl
    ? actionLabel(name,lang) : name
  const term = query.trim().toLowerCase()
  const matches = (clip: ClipInfo) => (filter === 'all' || clip.category === filter) &&
    (clip.name.toLowerCase().includes(term) || caption(clip.name).toLowerCase().includes(term))
  const filtered = clips.filter((clip, i) => (!hideNonBody || !scopes[i]) && matches(clip))
  const extraMatches = extras.filter(matches)
  function chooseClip(clip: ClipInfo) {
    const entry = native?.[clips.indexOf(clip)]
    if (entry && playScene && (slot.jpEx || slot.motion !== source || duplicated(clip) || imported.has(clip.name) ||
        !loaded.some(c => c.name === clip.name && Math.abs(c.duration - clip.duration) < .001))) {
      playScene('model/' + encodeURIComponent(source) + '/' + entry.index)
    } else setClip(clip.name)
  }
  return (
    <section className={'clip-picker' + (open ? ' open' : '')}>
      <div className="clip-header">
        <button id="clip-heading" className="section-heading clip-heading" aria-expanded={open}
          onClick={() => useStudioStore.getState().updateUI({ clipsOpen: !open })}>
          <Clapperboard size={16} />
          <b>{t('clips')}</b>
          <span className="counter" title={t('clipCountHint')}>{filtered.length}</span>
          {open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
        <IconButton
          label={t(importing ? 'loadingClips' : 'importClips')}
          disabled={importing}
          onClick={() => file.current?.click()}
        >
          <Plus size={15} />
        </IconButton>
      </div>
      <input
        hidden
        ref={file}
        type="file"
        accept=".glb"
        onChange={(e) => {
          const input = e.target.files?.[0]
          if (input) void importMotion(input)
          e.target.value = ''
        }}
      />
      {importError && <small role="alert">{t('importError')}</small>}
      {open && (
        <>
          {!slot.recast && <div className="chips ex-playback-controls">
            <ExSequenceControl key={slot.motion + '/' + slot.clip + '/sequence'} slot={slot} clips={loaded} />
            <ShotToggle
              key={slot.motion + '/' + slot.clip}
              slot={slot}
              duration={loaded.find((c) => c.name === slot.clip)?.duration}
            />
          </div>}
          <label className="search-field clip-search">
            <Search size={13} />
            <input type="search" aria-label={t('clipSearch')} placeholder={t('clipSearch')} value={query}
              onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="chips clip-chips" aria-label={t('clipFilter')}>
            {(['all', 'cafe', 'interact', 'victory', 'exs', 'combat', 'vehicle', 'other'] as const).map(
              (k) => (
                <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {t(k)}
                </button>
              ),
            )}
            {scopes.some(Boolean) && <button data-native-hide="" aria-pressed={hideNonBody}
              aria-label={hideNonBodyLabel(lang)} onClick={() => useStudioStore.getState().updateUI({ bodyClipsOnly: !hideNonBody })}>{hideNonBodyLabel(lang)}</button>}
          </div>
          {selectedScope && <small className="native-clip-notice" role="status">{motionLabel(lang, selectedScope, true)}</small>}
          <div className="clip-list">
            {filtered.map((c) => {
              const index = clips.indexOf(c)
              const scope = scopes[index]
              const take = native?.[index]
              const battle = !imported.has(c.name) && slot.clip === c.name ? linkedExBattle(slot, loaded) : undefined
              const parts = battle ? [c, battle] : c.chain === 'start' ? clipSequence(clips, c.name, true) : [c]
              return (
                <button
                  className="clip"
                  key={take?.index ?? c.name}
                  aria-pressed={index === selected}
                  onClick={() => chooseClip(c)}
                  data-native-scope={scope}
                  title={parts.map((p) => p.name).join(' → ') + (scope ? ' · ' + motionLabel(lang, scope, true) : '')}
                >
                  <i />
                  <span>{caption(c.name)}{take && duplicated(c) && ' · #' + take.index}{scope && <small> · {motionLabel(lang, scope)}</small>}</span>
                  {parts.length > 1 ? (
                    <Link2 size={12} aria-label={t('chain')} />
                  ) : (
                    c.chain && <small>{t(c.chain)}</small>
                  )}
                  <time>{(chain || battle ? sequenceDuration(parts) : c.duration).toFixed(2)} s</time>
                </button>
              )
            })}
            {!!extraMatches.length && <>
              <small className="clip-extras">{t('extraTracks')} · {extraMatches.length}</small>
              {extraMatches.map(c => <button className="clip" key={c.name} title={c.name}
                aria-pressed={slot.clip === c.name} onClick={() => setClip(c.name)}>
                <i /><span>{c.name}</span><time>{c.duration.toFixed(2)} s</time>
              </button>)}
            </>}
            {!filtered.length && !extraMatches.length && (
              <p className="empty-state">{t(runtime?.status === 'loading' ? 'loadingClips' : 'noClips')}</p>
            )}
          </div>
        </>
      )}
    </section>
  )
}
function isEx(slot: Slot) {
  return !!(slot.recast?.scene.startsWith('ex/') || slot.exCamera)
}

function PairBar() {
  const t = useText(), l = useLabels(), label = useModelLabel(), slot = useActiveSlot()
  const slots = useStudioStore(s => s.slots)
  const lang = useStudioStore(s => s.language)
  const phase = useStudioStore(activeClipName)
  const source = motionSource(slot)
  const role = slots.length > 1 ? seatLabel(slot, slots.indexOf(slot), l) : ''
  const ex = isEx(slot)
  const clip = ex ? phase === slot.exBattle ? t('skillPhase') : 'EX'
    : slot.recast?.scene.startsWith('formation/') ? l(slot.recast.scene.endsWith('-pickup') ? 'formation' : 'idle')
    : phase && (!slot.recast && slot.externalClips.some(c => c.name === phase) ? phase : actionLabel(phase, lang))
  const changed = (ex ? slots : [slot]).filter(s => s.actor !== motionSource(s) && knownActor(motionSource(s)))
  const browse = (mode: string) => {
    if (location.hash !== '#' + mode) location.hash = mode
    else useStudioStore.getState().updateUI(mode === 'studio' ? { clipsOpen: false } : { clipBrowser: slot.id })
  }
  const modelTitle = t('pairModel') + (role ? ' · ' + role : '')
  const motionTitle = t('pairMotion') + (clip ? ' · ' + clip : '')
  return <div className="pair-bar" role="group" aria-label={t('pairLabel')}>
    <button className="pair-model" aria-label={modelTitle + ' · ' + label(slot.actor)}
      title={modelTitle + ' · ' + label(slot.actor)} onClick={() => browse('studio')}>
      <PickerFace id={slot.actor} />
      <span>
        <small className={role ? 'pair-seat' : undefined} data-slot={slot.id}>
          {t('pairModel')}{role && <span className="seat-name"> · {role}</span>}
        </small>
        <strong>{label(slot.actor)}</strong>
      </span>
    </button>
    <button className="pair-motion" title={motionTitle + ' · ' + label(source)} onClick={() => browse(ex ? 'ex' : 'motion')}>
      <PickerFace id={source} />
      <span><small>{motionTitle}</small><strong>{label(source)}</strong></span>
    </button>
    {!!changed.length && <IconButton label={t('restoreOriginal')} onClick={() => {
      const s = useStudioStore.getState()
      for (const member of changed) s.castActor(member.id, motionSource(member))
    }}><RotateCcw size={15} /></IconButton>}
  </div>
}

function StudioCharacters({ input }: { input: RefObject<HTMLInputElement | null> }) {
  const l = useLabels(), slot = useActiveSlot()
  const pending = useRef<AbortController | null>(null)
  const [failed, setFailed] = useState(false)
  // The EX driver may only expose its own tracks. Use the same native clips as
  // the motion list, also to distinguish models that have no default motion.
  const [catalog, setCatalog] = useState<Map<string, NativeClip[]> | null>()
  useEffect(() => {
    void loadNativeCatalog().then(models => setCatalog(new Map(models.map(m => [m.actor, m.clips]))),
      () => setCatalog(null))
  }, [])
  useEffect(() => () => pending.current?.abort(), [slot.id])
  function quickMotion(id: string) {
    const shot = isEx(slot) && exDonorForMotion(id)?.cutins[0]?.shot.id
    if (shot) return () => void playScene('ex/' + shot)
    if (!catalog?.has(id)) return
    return () => {
      pending.current?.abort()
      setFailed(false)
      useStudioStore.getState().playModelDefault(id)
      location.hash = 'motion'
    }
  }
  async function playScene(scene: string) {
    pending.current?.abort()
    setFailed(false)
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    try {
      const [{ recast }, { carryCast }] = await Promise.all([import('../services/recast'), import('./recast/library')])
      const roles = scene.startsWith('ex/') ? (await recast.exRoles(scene.slice(3))).map(r => r.key) : ['main']
      if (signal.aborted) return
      const s = useStudioStore.getState()
      const cast = carryCast(s.slots, s.activeId, scene, roles, true)
      await recast.play(scene, { ...cast, signal, playing: true })
      if (!signal.aborted && useStudioStore.getState().slots.some(m => m.exCamera || m.recast?.background)) {
        s.setStage({ background: 'studio' })
        s.setExport({ background: 'stage' })
      }
    } catch (error) {
      if (!signal.aborted && (error as Error).name !== 'AbortError') setFailed(true)
    }
  }
  return <div className="character-pane">
    {failed && <small role="alert">{l('playError')}</small>}
    {catalog === null && <small role="alert">{l('catalogError')}</small>}
    <ActorList key={slot.id} inputRef={input} target="actor" selected={slot.actor} part="actor"
      locked={slot.randomLocks?.actor} quickMotion={quickMotion} choose={id => {
        pending.current?.abort()
        setFailed(false)
        useStudioStore.getState().pickCharacter(id, catalog?.has(id))
      }}/>
    <ClipPicker key={slot.id+slot.motion} native={catalog?.get(motionSource(slot))} playScene={playScene}/>
  </div>
}

function Characters({ input }: { input: RefObject<HTMLInputElement | null> }) {
  const t = useText(),
    slot = useActiveSlot(),
    models = useStudioStore((s) => s.models),
    lang = useStudioStore((s) => s.language)
  const [search, setSearch] = useState(''),
    [tag, setTag] = useState('all'),
    [more, setMore] = useState(false)
  const [school, setSchool] = useState<School | 'all'>('all')
  const target = useStudioStore((s) => s.ui.target)
  const recent = useStudioStore((s) => s.recentPicks)
  const label = useModelLabel()
  const scroll = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const extraTags = useMemo(() => extraOutfitTags(models, featuredTags), [models])
  const filtered = useMemo(() => filterCharacters(models,search,school,tag),[models,search,school,tag])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
    if (scroll.current) scroll.current.scrollTop = 0
  }, [search, school, tag])
  const filterLabel = (key: string) =>
    key === 'all' || key === 'hasProps' || key === 'hasEx' ? t(key) : variantLabel(key, lang)
  const inMore = tag === 'hasProps' || tag === 'hasEx' || extraTags.includes(tag)
  function chip(key: string) {
    return (
      <button key={key} aria-pressed={tag === key} onClick={() => setTag(key)}>
        {filterLabel(key)}
      </button>
    )
  }
  return (
    <div className="character-pane">
      <div className="character-scroll" ref={scroll}>
        <div className="browser-controls">
          <div className="target-switch">
            {(['actor', 'motion'] as const).map((role) => (
              <button
                key={role}
                aria-pressed={target === role}
                title={label(slot[role])}
                onClick={() => useStudioStore.getState().updateUI({ target: role })}
              >
                <b>{t(role)}</b>
                <span>{label(slot[role])}</span>
              </button>
            ))}
          </div>
          <div className="search-field">
            <Search size={15} />
            <input
              ref={input}
              type="search"
              value={search}
              placeholder={t('search')}
              aria-label={t('search')}
              aria-keyshortcuts="/"
              onChange={(e) => setSearch(e.target.value)}
            />
            {search ? (
              <IconButton
                label={t('clearSearch')}
                onClick={() => {
                  setSearch('')
                  input.current?.focus()
                }}
              >
                <X size={13} />
              </IconButton>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
          <label className="school-select">
            <span>{t('school')}</span>
            <SelectBox
              value={school}
              displayLabel={school === 'all' ? t('allSchools') : schoolLabels[school][lang]}
              onChange={(e) => setSchool(e.target.value as School | 'all')}
            >
              <option value="all">{t('allSchools')}</option>
              {(Object.keys(schoolNames) as School[]).map((key) => (
                <option key={key} value={key} title={schoolNames[key][lang]}>
                  {schoolLabels[key][lang]}
                </option>
              ))}
            </SelectBox>
          </label>
          <div className="quick-filters">
            <div className="chips scroll-chips" onWheel={(event) => {
              if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
              const row = event.currentTarget
              const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? row.clientWidth : 1
              row.scrollLeft += event.deltaY * unit
            }}>
              {['all', ...featuredTags, 'hasProps', 'hasEx'].map(chip)}
            </div>
            <button className="more-filter" aria-expanded={more} onClick={() => setMore(!more)}>
              {!more && inMore ? filterLabel(tag) : t('more')} <ChevronDown size={11} />
            </button>
          </div>
          {more && <div className="chips extra-tags">{['hasProps', 'hasEx', ...extraTags].map(chip)}</div>}
          {recent.length > 0 && (
            <div className="recent-picks" role="group" aria-label={t('recent')}>
              <History size={14} aria-hidden="true" />
              {recent.slice(0,5).map((id) => (
                <button
                  key={id}
                  title={label(id)}
                  aria-label={label(id)}
                  onClick={() => useStudioStore.getState().assign(target, id)}
                >
                  <Portrait id={id} />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="card-scroll" ref={list}>
          <div className="cards">
            {filtered.map((m) => (
              <CharacterCard
                key={m.id}
                lang={lang}
                model={m}
                target={target}
                actor={slot.actor === m.id}
                motion={slot.motion === m.id}
              />
            ))}
          </div>
          {!filtered.length && <p className="empty-state">{t('noModels')}</p>}
        </div>
      </div>
      <ClipPicker key={slot.id + slot.motion} />
    </div>
  )
}
export function LeftDrawer() {
  const t = useText(),
    ui = useStudioStore((s) => s.ui),
    setUI = useStudioStore((s) => s.updateUI)
  const slot = useActiveSlot()
  const count = useStudioStore((s) => s.models.length)
  const local = import.meta.env.LOCAL_PLAYER
  const multi = ui.left === 'joint' || ui.left === 'recast' && (ui.recastBrowse === 'lineup' || ui.recastBrowse === 'groups')
  const furniture = ui.left === 'props' || ui.left === 'recast' && ui.recastBrowse === 'furniture'
  const section = ui.left === 'recast' ? ui.recastBrowse : ui.left
  const title = section === 'performances' ? t('navCinema') : multi ? t('lineupEditor') : furniture ? t('navProps') : section === 'ex' ? t('navEx') :
    ui.left === 'cafe' ? t('cafeInteractions') : ui.left === 'characters' ? t('actorLibrary') : t('motionLibrary')
  const tabs = multi ? [['lineup',t('customLineup')],['groups',t('jointLineup')],['joint',t('localImport')]] as const :
    furniture ? [['furniture',t('furnitureScenes')],['props',t('equipment')]] as const : []
  const input = useRef<HTMLInputElement>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.key !== '/' ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.isComposing ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest('input, textarea, select, dialog')))
      )
        return
      e.preventDefault()
      setUI({ left: local ? ui.left : 'characters', leftOpen: true })
      setFocusRequest((n) => n + 1)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [setUI,ui.left])
  useEffect(() => {
    if (focusRequest) {
      const search = input.current ?? document.querySelector<HTMLInputElement>('.library-panel input[type=search]')
      if (search?.offsetWidth) {
        search.focus()
        search.select()
      } else {
        if (ui.left === 'recast') {
          setUI({ clipBrowser: slot.id })
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.rc-filters input[type=search]')?.focus())
        } else {
          setUI({ left:'characters', leftOpen:true, clipsOpen:false })
          requestAnimationFrame(() => input.current?.focus())
        }
      }
    }
  }, [focusRequest])
  return (
    <>
      {!ui.leftOpen && (
        <IconButton
          className="reopen left glass"
          label={t('showLibrary')}
          onClick={() => setUI({ leftOpen: true })}
        >
          <PanelLeftOpen size={19} />
        </IconButton>
      )}
      <aside className="panel glass library-panel" aria-label={t('library')}
        style={ui.leftOpen ? undefined : { display: 'none' }}>
        <div className="panel-header">
          <span className="panel-icon">
            <Archive size={18} />
          </span>
          <h2>{local ? title : t('library')}</h2>
          {!local && <span className="counter">{count}</span>}
          <IconButton className="drawer-switch" label={t('showInspector')} onClick={() => setUI({ rightOpen: true })}>
            <SlidersHorizontal size={18} />
          </IconButton>
          <IconButton label={t('collapse')} onClick={() => setUI({ leftOpen: false })}>
            <PanelLeftClose size={16} />
          </IconButton>
        </div>
        {local && (section === 'characters' || section === 'model' || section === 'ex') && <PairBar />}
        {local && tabs.length>0 && <div className="panel-tabs" role="group" aria-label={title}>
          {tabs.map(([key,name])=><button key={key} aria-pressed={section===key}
            onClick={()=>setUI(key==='joint'||key==='props' ? {left:key,recastBrowse:undefined} :
              {left:'recast',recastBrowse:key})}>{name}</button>)}
        </div>}
        {!local && <Tabs
          keys={['characters', 'jpLibrary', 'recast', 'cafe', 'joint', 'props'] as const}
          value={ui.left}
          onChange={(left) => setUI({ left, recastBrowse: undefined })}
          label={t('library')}
        />}
        {ui.leftOpen && ui.left === 'characters' && (local ? <StudioCharacters input={input}/> : <Characters input={input} />)}
        {/* Closing a drawer to view the stage must not cancel a pending EX. */}
        {!local && ui.left === 'jpLibrary' && <JpExLibrary key={slot.id} />}
        {ui.left === 'recast' && (
          <Suspense fallback={<p className="empty-state" role="status">{t('preparing')}</p>}>
            <RecastLibrary key={ui.recastBrowse} />
          </Suspense>
        )}
        {/* Keep the preview alive when the mobile drawer closes to show the stage. */}
        {(!local || ui.left === 'cafe') && <CafeLibrary hidden={ui.left !== 'cafe'} />}
        {ui.leftOpen && ui.left === 'joint' && <JointLibrary />}
        {ui.leftOpen && ui.left === 'props' && <PropLibrary />}
      </aside>
    </>
  )
}
