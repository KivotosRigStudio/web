import { useEffect, useMemo, useRef, useState } from 'react'
import { Armchair, Coffee, Play } from 'lucide-react'
import { cafeGroupFor, cafeGroups } from '../data/cafeFurnitureGroups'
import { cafePresets } from '../data/cafePresets'
import { cafeCamera, cafeModelURL, cafeName, cafePartnerTracks, loadCafeCatalog, loadCafeInteraction, loadCafePartners, type CafeEntry } from '../services/cafeCatalog'
import { mountFurniture, parseFurnitureFiles, type FurniturePack } from '../services/furniturePack'
import { useActiveSlot, useStudioStore, useText } from '../store/useStudioStore'
import { DropFiles, ModelSelect } from './InteractionControls'
import { SelectBox, useModelLabel } from './shared'

import { recastRole } from '../services/recastStage'
import { jpStudent } from '../engine/jpRoster'

type Slot = ReturnType<typeof useActiveSlot>
type Position = Pick<Slot, 'position' | 'rotation' | 'yaw'>
type Partner = { id: number; motion: string }
type Mounted = { partners: Partner[]; propId: string; origin: Position; applied: Position; motion: string; clip: string }

const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i])
const positionOf = (slot: Slot): Position => ({
  position: [...slot.position],
  rotation: [...slot.rotation],
  yaw: slot.yaw,
})

function removePartners(partners: Partner[]) {
  for (const partner of partners) {
    const state = useStudioStore.getState()
    if (state.slots.some((slot) => slot.id === partner.id && slot.motion === partner.motion))
      state.removeSlot(partner.id)
  }
}

function FurniturePreview({ model, name }: { model:string; name:string }) {
  const t = useText()
  const [open, setOpen] = useState(false)
  const [image, setImage] = useState<string|null>()
  useEffect(() => {
    if (!open || image !== undefined) return
    const controller = new AbortController()
    const render = async () => {
      const { ModelLoader } = await import('../engine/ModelLoader')
      const { Box3, Vector3, Scene, WebGLRenderer, OrthographicCamera } = await import('three')
      const prop = await new ModelLoader(1).load(cafeModelURL(model).href, undefined, controller.signal)
      try {
        controller.signal.throwIfAborted()
        prop.setShading('unlit')
        const scene = new Scene()
        scene.add(prop.root)
        // Measure the silhouette from the preview angle before fitting the 3:2 frame.
        scene.rotation.set(.45, -.6, 0)
        scene.updateMatrixWorld(true)
        const bounds = new Box3().setFromObject(prop.root, true)
        const center = bounds.getCenter(new Vector3())
        const size = bounds.getSize(new Vector3())
        const half = Math.max(size.x / 1.5, size.y) * .56
        if (!half) throw Error('empty_cafe_model')
        const camera = new OrthographicCamera(-1.5*half, 1.5*half, half, -half, 0, size.z+2)
        camera.position.set(center.x, center.y, bounds.max.z+1)
        const renderer = new WebGLRenderer({ alpha:true, antialias:true })
        try {
          renderer.setSize(420, 280)
          renderer.render(scene, camera)
          setImage(renderer.domElement.toDataURL())
        } finally {
          renderer.dispose()
          renderer.forceContextLoss()
        }
      } finally {
        prop.dispose()
      }
    }
    void render().catch(() => { if (!controller.signal.aborted) setImage(null) })
    return () => controller.abort()
  }, [open, model, image])
  return <details className="furniture-preview" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('furniturePreview')}</summary>
    {image ? <img src={image} alt={name}/> :
      <small role="status">{t(image === null ? 'cafeUnavailable' : 'loading')}</small>}
  </details>
}

export function CafeLibrary({ hidden }: { hidden: boolean }) {
  const t = useText()
  const label = useModelLabel()
  const slot = useActiveSlot()
  const models = useStudioStore((s) => s.models)
  const runtimes = useStudioStore((s) => s.runtime)
  const runtime = runtimes[slot.id]
  const props = useStudioStore((s) => s.props)
  const [pickedStudent, setStudent] = useState<string | null>(null)
  const slots = useStudioStore(s => s.slots)
  const [kind, activeFurniture, activeVariant] = slot.recast?.scene.split('/') ?? []
  const [furniture, setFurniture] = useState(() => kind === 'furniture' ? 'jp:' + activeFurniture : '')
  const language = useStudioStore((s) => s.language)
  const [catalog, setCatalog] = useState<CafeEntry[]>([])
  const [catalogStatus, setCatalogStatus] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle')
  const [filter, setFilter] = useState('')
  const [variant, setVariant] = useState(() => kind === 'furniture' ? Number(activeVariant) : 0)
  const [multiOnly, setMultiOnly] = useState(false)
  const [cast, setCast] = useState<Record<string,string>>({})
  const request = useRef(0)
  const currentPlay=useRef<AbortController|null>(null)
  useEffect(()=>()=>{ ++request.current; currentPlay.current?.abort() },[])
  const catalogPacks = useRef(new Map<string, FurniturePack>())
  useEffect(() => { ++request.current; setNotice(null) }, [hidden, slot.id])
  function loadCatalog() {
    setCatalogStatus('loading')
    loadCafeCatalog().then((items) => { setCatalog(items); setCatalogStatus('ready') })
      .catch(() => setCatalogStatus('error'))
  }
  useEffect(() => { if (!hidden && catalogStatus === 'idle') loadCatalog() }, [hidden, catalogStatus])

  const [packs, setPacks] = useState<{ id: string; name: string; pack: FurniturePack }[]>([])
  const [notice, setNotice] = useState<'loading' | 'packError' | 'cafePackNeedsMotion' | 'cafeUnavailable' | null>(null)
  const [last, setLast] = useState<{ student: string; motion: string; clip: string; propId?: string; partners?: Partner[]; request: number } | null>(null)
  const started = useRef(0)
  const imported = useRef(new Map<number, Mounted>())
  const packSources = useRef(new WeakMap<File, string>())
  useEffect(() => useStudioStore.subscribe((state, prior) => {
    if (state.slots === prior.slots) return
    for (const [id, preview] of imported.current) {
      const next = state.slots.find((item) => item.id === id)
      if (next?.motion === preview.motion && next.clip === preview.clip && next.cafeClip === preview.clip) continue
      // A preview must not leave a world prop in EX or in a recycled slot. Leave
      // any manually moved actor alone rather than overwriting the user's edits.
      imported.current.delete(id)
      removePartners(preview.partners)
      state.removeProp(preview.propId)
      if (next && !next.recast && next.yaw === preview.applied.yaw && same(next.position, preview.applied.position)
        && same(next.rotation, preview.applied.rotation)) state.updateSlot(id, preview.origin)
    }
  }), [])
  const available = cafePresets.filter((p) => models.some((m) => m.id === p.donor))
  const preset = available.find((item) => item.label === furniture)
  const custom = packs.find((item) => item.id === furniture)
  const official = catalog.find((item) => 'jp:' + item.id === furniture)
  const clipChoice = official?.motions[variant]
  const staged = import.meta.env.LOCAL_PLAYER && official && clipChoice
    ? slots.filter(s => s.recast?.scene === 'furniture/' + official.id + '/' + variant) : []
  const lead = staged.find(s => s.recast?.role === 'main')
  const student = lead?.actor ?? pickedStudent ?? slot.actor
  const counts = useMemo(() => new Map(catalog.map(entry => [entry.id,
    entry.motions.map(m => 1 + cafePartnerTracks(entry, m).size)])), [catalog])
  const party = official && clipChoice ? [...cafePartnerTracks(official, clipChoice)].map(([key, parts], i) => {
    const original = jpStudent(String(parts[0].motion.student))?.studio ?? ''
    const member = staged.find(s => s.recast?.role === 'partner' + (i + 1))
    return { key, original, member, actor: member?.actor ?? cast[key] ?? original, windows: parts.map(p => [p.at, p.at + p.duration] as const) }
  }) : []
  const live = lead && party.every(p => p.member)
  function chooseFurniture(id: string, multi = multiOnly) {
    ++request.current
    setFurniture(id)
    const first = multi && id.startsWith('jp:') ? counts.get(id.slice(3))?.findIndex(n => n > 1) : 0
    setVariant(Math.max(0, first ?? 0))
    setCast({})
    setNotice(null)
    setLast(null)
  }
  function choosePartner(key: string, actor: string) {
    ++request.current
    const member = party.find(p => p.key === key)?.member
    if (member) recastRole(member.id, actor)
    setCast(previous => ({ ...previous, [key]: actor }))
    setNotice(null)
    setLast(null)
  }
  function resetPartners() {
    ++request.current
    for (const { member, original } of party) {
      if (member && original && member.actor !== original) recastRole(member.id, original)
    }
    setCast({})
    setNotice(null)
    setLast(null)
  }
  const query = filter.trim().toLocaleLowerCase()
  const shown = catalog.filter((item) => (!multiOnly || counts.get(item.id)?.some(n => n > 1)) && (!query ||
    [item.id, cafeName(item, language), ...Object.values(item.names)].some((name) => name.toLocaleLowerCase().includes(query))))
  const outside = official && !shown.includes(official)
  const isPreview = last && slot.actor === last.student && slot.motion === last.motion && slot.clip === last.clip
  const propStatus = last?.propId ? props.find((p) => p.id === last.propId)?.status : 'ready'
  const unavailable = last && isPreview && (last.partners?.some((p) => runtimes[p.id]?.status === 'error') || runtime?.status === 'error' || propStatus === 'error'
    || (runtime?.status === 'ready' && (runtime.targetNames.length === 0
      || !runtime.clips.some((item) => item.name === last.clip))))
  const ready = Boolean(isPreview && (last?.partners ?? []).every((p) => runtimes[p.id]?.status === 'ready') && !unavailable && runtime?.status === 'ready' && propStatus === 'ready')
  useEffect(() => {
    if (hidden || !last || !ready || started.current === last.request || last.request !== request.current) return
    started.current = last.request
    const state = useStudioStore.getState()
    state.seek(0)
    state.setTimeline({ playing: true })
  }, [hidden, last, ready])
  const variantLabel = (m: NonNullable<typeof clipChoice>) =>
    import.meta.env.LOCAL_PLAYER
      ? (label(jpStudent(String(m.student))?.studio??student)+' · '+t('interact')+' '+(official!.motions.indexOf(m)+1)+' · '+m.duration.toFixed(1)+' s')
      : official!.motions.filter((item) => item.clip === m.clip).length > 1
      ? m.clip + ' · ' + m.start.toFixed(2) + ' s'
      : m.clip

  async function importPack(files: File[]) {
    const token = ++request.current
    setNotice('loading')
    try {
      const pack = await parseFurnitureFiles(files)
      if (token !== request.current) return
      if (!pack.student || !pack.studentClip) {
        setNotice('cafePackNeedsMotion')
        return
      }
      const id = 'pack:' + crypto.randomUUID()
      const name = pack.manifest.name || pack.furniture.name
      setPacks((items) => [...items, { id, name, pack }])
      setMultiOnly(false)
      setCast({})
      setFurniture(id)
      setLast(null)
      setNotice(null)
    } catch {
      if (token === request.current) setNotice('packError')
    }
  }

  async function play() {
    if (!student || (!preset && !custom && !clipChoice)) return
    currentPlay.current?.abort()
    const token = ++request.current
    let partners: Awaited<ReturnType<typeof loadCafePartners>> = []
    let pack = custom?.pack
    if (import.meta.env.LOCAL_PLAYER && official && clipChoice) {
      const controller=new AbortController()
      currentPlay.current=controller
      setNotice('loading')
      try {
        const {playFurniture}=await import('../services/recastExisting')
        if(token!==request.current)return
        const actors:Record<string,string>={main:student}
        party.forEach((p,i)=>{if(p.actor)actors['partner'+(i+1)]=p.actor})
        await playFurniture(official.id,variant,{actors,signal:controller.signal})
        setLast(null)
        setNotice(null)
      } catch {
        if(!controller.signal.aborted && token===request.current)setNotice('cafeUnavailable')
      }
      return
    }
    if (official && clipChoice) {
      const key = official.id + ':' + variant + ':' + language
      setNotice('loading')
      try {
        ;[pack, partners] = await Promise.all([
          catalogPacks.current.get(key) ?? loadCafeInteraction(official, clipChoice, language),
          loadCafePartners(official, clipChoice),
        ])
        if (token !== request.current) return
        catalogPacks.current.set(key, pack)
      } catch {
        if (token === request.current) setNotice('cafeUnavailable')
        return
      }
      setNotice(null)
    }
    const state = useStudioStore.getState()
    const active = state.slots.find((item) => item.id === state.activeId)
    if (!active) return

    state.leaveRecast(active.id)
    state.setTimeline({ playing: false, trimStart: 0, trimEnd: 1, chainStartEnd: false })
    // Own at most one cafe-imported prop in this slot. Do not remove hand-mounted props.
    const previous = imported.current.get(active.id)
    if (previous) {
      imported.current.delete(active.id)
      if (active.motion === previous.motion
        && same(active.position, previous.applied.position) && same(active.rotation, previous.applied.rotation))
        state.updateSlot(active.id, previous.origin)
      removePartners(previous.partners)
      state.removeProp(previous.propId)
    }

    state.castActor(active.id, student)
    const rig = useStudioStore.getState().slots.find((item) => item.id === active.id)?.rig ?? active.rig
    state.updateSlot(active.id, {
      jpEx: undefined, jpStartup: undefined, exBattle: undefined, exCamera: undefined, exEffects: undefined,
      endClip: undefined, socket: undefined, externalClips: [], embedded: {},
      rig: { ...rig, rootMode: 'prop-locked', selectedBone: '', secondaryClip: '', overrides: {} },
      ...(preset ? { motion: preset.donor, clip: preset.clip, cafeClip: preset.clip } : {}),
    })

    if (pack?.student) {
      const origin = positionOf(useStudioStore.getState().slots.find((item) => item.id === active.id)!)
      let motion = packSources.current.get(pack.student)
      if (!motion || !state.localFiles[motion]) {
        motion = state.registerFile(pack.student, Boolean(official))
        packSources.current.set(pack.student, motion)
      }
      const propId = mountFurniture(pack, active.id, 'world', { sourceId: motion, exactClip: true })
      const applied = positionOf(useStudioStore.getState().slots.find((item) => item.id === active.id)!)
      const mounted = partners.map(({ motion: part, file }, index) => {
        const source = state.registerFile(file, true)
        const { actor, windows } = party[index]
        const [x, y, z] = part.offset.map((v, i) => v * active.scale[i])
        const c = Math.cos(origin.yaw), s = Math.sin(origin.yaw)
        const degrees = origin.rotation[1] + part.yaw
        const id = state.addCafePartner(actor, {
          motion: source, clip: part.clip, cafeClip: part.clip, cafeWindows: windows, scale: [...active.scale],
          position: [origin.position[0] + x * c + z * s, origin.position[1] + y, origin.position[2] - x * s + z * c],
          rotation: [0, degrees, 0], yaw: degrees * Math.PI / 180,
        })
        return { id, motion: source }
      })
      imported.current.set(active.id, { partners: mounted, propId, origin, applied, motion, clip: pack.studentClip })
      setLast({ student, motion, clip: pack.studentClip, propId, partners: mounted, request: token })
    } else if (preset) {
      setLast({ student, motion: preset.donor, clip: preset.clip, request: token })
    }
    if (preset) state.setCamera(preset.label === 'cafeMahjong' ? 'cafeTable' : preset.label === 'cafeDrums' ? 'cafeDrums' : 'front')
    if (official) state.setCamera(cafeCamera(clipChoice?.clip))
    state.seek(0)
  }

  return (
    <div className="work-scroll cafe-library" hidden={hidden}>
      {!import.meta.env.LOCAL_PLAYER && <>
        <h3 className="work-heading"><Coffee size={15} />{t('cafe')}</h3>
        <p className="mixer-hint">{t('cafeIntro')}</p>
      </>}
      <span className="field-label">{t('cafeStudent')}</span>
      <ModelSelect target="cafe-lead" label={t('cafeStudent')} value={student} onChange={value => {
        ++request.current
        if (lead) recastRole(lead.id, value)
        setStudent(value)
        setLast(null)
        setNotice(null)
      }} />
      {catalogStatus === 'loading' && <small role="status">{t('loading')}</small>}
      {catalogStatus === 'error' && <button type="button" onClick={loadCatalog}>{t('cafeCatalogRetry')}</button>}
      {catalogStatus === 'ready' && <>
        <label className="field-label" htmlFor="cafe-search">{t('cafeSearch')}</label>
        <input id="cafe-search" type="search" value={filter} placeholder={t('cafeSearch')} onChange={(e) => setFilter(e.target.value)} />
        <small>{t('cafeCatalog')} · {shown.length} / {catalog.length}</small>
      </>}
      {catalogStatus === 'ready' && <label className="cafe-multi">
        <input type="checkbox" checked={multiOnly} onChange={e => {
          const on = e.target.checked
          setMultiOnly(on)
          if (on && !party.length) chooseFurniture(official && counts.get(official.id)?.some(n => n > 1) ? furniture : '', true)
        }} />
        {t('cafeMultiOnly')} · {[...counts.values()].filter(list => list.some(n => n > 1)).length}
      </label>}
      <span className="field-label">{t('furniture')}</span>
      <SelectBox
        aria-label={t('furniture')}
        value={furniture}
        displayLabel={preset ? t(preset.label) : custom?.name ?? (official ? cafeName(official, language) : t('choose'))}
        onChange={event => chooseFurniture(event.target.value)}
      >
        <option value="">{t('choose')}</option>
        {outside && <option hidden value={furniture}>{cafeName(official, language)}</option>}
        {cafeGroups.map((group) => {
          const presets = multiOnly ? [] : available.filter((item) =>
            (item.label === 'cafeMahjong' ? 'cafeGroupTable' : 'cafeGroupMusic') === group &&
            (!query || item === preset || t(item.label).toLocaleLowerCase().includes(query)))
          const entries = shown.filter((item) => cafeGroupFor(item.id) === group)
          if (!presets.length && !entries.length) return null
          return <optgroup key={group} label={t(group)}>
            {presets.map((item) => <option key={item.label} value={item.label}>{t(item.label)}</option>)}
            {entries.map((item) => <option key={item.id} value={'jp:' + item.id}>
              {cafeName(item, language)}{counts.get(item.id)?.some(n => n > 1) ? ' · ' + t('cafeMulti') : ''}{item.motions.length ? '' : ' · ' + t('cafeMissingMotion')}
            </option>)}
          </optgroup>
        })}
        {!multiOnly && packs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SelectBox>
      {import.meta.env.LOCAL_PLAYER && official?.model && <FurniturePreview key={official.model}
        model={official.model} name={cafeName(official, language)}/>}
      {outside && <small role="status">{t('outsideFilter')}</small>}
      {preset && <small title={preset.clip}>{t('motion')} · {label(preset.donor)}</small>}
      {official && !clipChoice && <small role="status">{t('cafeMissingMotion')}</small>}
      {clipChoice && <small>{t(clipChoice.furnitureClip ? 'cafeAnimatedPreview' : 'cafePreviewScope')}</small>}
      {official && official.motions.length > 1 && <SelectBox
        aria-label={t('motion')} value={String(variant)} displayLabel={clipChoice ? variantLabel(clipChoice) : t('choose')}
        onChange={(e) => { ++request.current; setVariant(Number(e.target.value)); setCast({}); setNotice(null); setLast(null) }}>
        {official.motions.map((m, i) => <option key={i} value={i}>{variantLabel(m)} · ×{counts.get(official.id)?.[i]}</option>)}
      </SelectBox>}
      {party.length > 0 && <div className="cafe-party">
        <div className="cafe-party-title"><strong>{t('cafeMulti')} · ×{party.length + 1}</strong>
          <button type="button" disabled={!party.some(p => p.actor !== p.original)} onClick={resetPartners}>
            {t('cafeResetPartners')}
          </button>
        </div>
        {party.map(({ key, actor, original }, i) => <div key={key} className="cafe-partner">
          <div><span>{t('cafePartner')} {i + 1}</span><small>{t('motion')} · {label(original)}</small></div>
          <ModelSelect target={'cafe-partner-'+i} value={actor} label={t('cafePartner') + ' ' + (i + 1)}
            onChange={id => choosePartner(key, id)} />
        </div>)}
      </div>}
      {import.meta.env.LOCAL_PLAYER && official && clipChoice && <small>
        {t('originalActor')} · {label(jpStudent(String(clipChoice.student))?.studio??student)}<br/>
        {t(live ? 'castApplied' : 'castPending')}
      </small>}
      <div className="asset-actions">
        <button type="button" disabled={!student || (!preset && !custom && !clipChoice) || notice === 'loading'} onClick={() => void play()}>
          <Play size={14} />{t('cafePlay')}
        </button>
      </div>
      {official && notice && <small role="status">{t(notice)}</small>}
      {isPreview && !unavailable && !ready && <small role="status">{t('loading')}</small>}
      {unavailable && <small role="alert">{t('cafeUnavailable')}</small>}
      <section className="import-section">
        <h3 className="work-heading"><Armchair size={15} />{t('importPack')}</h3>
        <DropFiles text={t('packDrop')} accept=".glb,.zip,.json" disabled={notice === 'loading'} load={(files) => void importPack(files)} />
        {!official && notice && <small role="status">{t(notice)}</small>}
      </section>
    </div>
  )
}
