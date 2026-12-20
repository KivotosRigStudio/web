import {
  Camera,
  CircleDot,
  Grid2x2,
  Layers,
  Archive,
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  Sun,
  Trash2,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import {
  CACHE_LIMIT,
  clearCache,
  getCacheStats,
  onCacheChange,
  type CacheStats,
} from '../services/modelCache'
import { useActiveSlot, useStudioStore, useText } from '../store/useStudioStore'
import { cameraPresets, IconButton, SelectBox, Tabs, Toggle } from './shared'

import { ExportInspector } from './ExportInspector'
import { allowsAnime, animeDefaults } from '../engine/anime/settings'
import { AdjustInspector } from './AdjustInspector'

function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="control-section">
      <h3>
        {icon}
        {title}
      </h3>
      {children}
    </section>
  )
}
function CacheSection() {
  const t = useText(),
    [stats, setStats] = useState<CacheStats | null>(null),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    const read = () => {
      void getCacheStats()
        .then((value) => {
          if (alive) {
            setStats(value)
            setFailed(false)
          }
        })
        .catch(() => {
          if (alive) setFailed(true)
        })
    }
    read()
    const unsubscribe = onCacheChange(read)
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])
  const clear = async () => {
    setBusy(true)
    try {
      await clearCache()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="disclosure">
      <summary>
        {t('cache')}
        {stats && <small>{(stats.bytes / 1048576).toFixed(1)} MiB</small>}
      </summary>
      <div className="cache-summary">
        <span>IndexedDB</span>
        <code>
          {failed ? t('cacheUnavailable') : stats ? (stats.bytes / 1048576).toFixed(1) + ' / 500 MiB' : '…'}
        </code>
      </div>
      <div className="cache-meter">
        <i style={{ width: (stats ? (stats.bytes / CACHE_LIMIT) * 100 : 0) + '%' }} />
      </div>
      <button className="quiet-button" disabled={busy || !stats?.count} onClick={() => void clear()}>
        <Trash2 size={13} />
        {t(busy ? 'cacheBusy' : 'clearCache')}
      </button>
    </details>
  )
}
function StageControls() {
  const t = useText(),
    stage = useStudioStore((s) => s.stage),
    available = useStudioStore((s) => allowsAnime(s.slots, s.joint.comboId)),
    set = useStudioStore((s) => s.setStage),
    camera = useStudioStore((s) => s.camera.preset),
    frame = useStudioStore((s) => s.setCamera)
  return (
    <div className="inspector-scroll">
      <Section title={t('appearance')} icon={<Layers />}>
        {import.meta.env.LOCAL_PLAYER && <Toggle label={t('originalLight')} checked={!!stage.original}
          onChange={() => set({original: !stage.original, anime:false, shading:'unlit'})}/>}
        <div className="field-label">{t('shading')}</div>
        <div className="shade-options">
          {(
            [
              { key: 'unlit', icon: CircleDot },
              { key: 'softLit', icon: Sun },
              { key: 'wireframe', icon: Grid2x2 },
            ] as const
          ).map(({ key, icon: Icon }) => (
            <button
              className="whitespace-nowrap"
              key={key}
              aria-pressed={!stage.original && !(stage.anime && available) && stage.shading === key}
              onClick={() => set({ shading: key, anime: false, original:false })}
            >
              <Icon size={15} />
              {t(key)}
            </button>
          ))}
          <button disabled={!available} title={t('animeScope')} aria-pressed={!!stage.anime && available} onClick={() => set({ anime: true, original:false })}>
            <Sun size={15} />{t('animeDay')}
          </button>
        </div>
        {!available && <small>{t('animeScope')}</small>}
        {stage.anime && available && (
          <div className="outline-details">
            <small>{t('animeScope')}</small>
            <label className="slider-row">
              <span>{t('animeAngle')}</span>
              <input type="range" min="-180" max="180" value={stage.animeAngle ?? 55}
                onChange={e => set({ animeAngle: Number(e.target.value) })} />
              <output>{stage.animeAngle ?? 55}°</output>
            </label>
            {(Object.keys(animeDefaults) as (keyof typeof animeDefaults)[]).map(key => {
              const value = stage.animeLevels?.[key] ?? animeDefaults[key]
              return <label key={key} className="slider-row">
                <span>{t(`anime_${key}`)}</span>
                <input type="range" min={key === 'exposure' ? 60 : 0} max={key === 'exposure' ? 150 : 100}
                  value={value} onChange={e => set({ animeLevels: { ...stage.animeLevels, [key]: Number(e.target.value) } })} />
                <output>{value}</output>
              </label>
            })}
            <button onClick={() => set({ animeAngle: 55, animeLevels: {} })}>{t('animeReset')}</button>
          </div>
        )}
        <Toggle
          label={t('outline')}
          checked={stage.outline}
          onChange={() => set({ outline: !stage.outline })}
        />
        {stage.outline && !stage.original && (
          <div className="outline-details">
            <label className="slider-row">
              <span>{t('width')}</span>
              <input
                type="range"
                min="0"
                max="200"
                value={stage.width}
                onChange={(e) => set({ width: Number(e.target.value) })}
              />
              <code>{stage.width}%</code>
            </label>
            <label className="color-row">
              <span>{t('color')}</span>
              <span className="hex-color">
                <input type="color" value={stage.color} onChange={(e) => set({ color: e.target.value })} />
                <code>{stage.color.toUpperCase()}</code>
              </span>
            </label>
          </div>
        )}
      </Section>
      <Section title={t('environment')} icon={<Sun />}>
        <label className="select-row">
          <span>{t('background')}</span>
          <SelectBox
            value={stage.background}
            displayLabel={t(stage.background)}
            onChange={(e) => set({ background: e.target.value as typeof stage.background })}
          >
            {(['studio', 'transparent', 'solid', 'chroma'] as const).map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </SelectBox>
        </label>
        {stage.background === 'solid' && (
          <label className="color-row">
            {t('color')}
            <input
              type="color"
              value={stage.solidColor}
              onChange={(e) => set({ solidColor: e.target.value })}
            />
          </label>
        )}
        <Toggle
          label={t('floorGrid')}
          checked={stage.floorGrid}
          onChange={() => set({ floorGrid: !stage.floorGrid })}
        />
        <Toggle label={t('shadow')} checked={stage.shadow} onChange={() => set({ shadow: !stage.shadow })} />
      </Section>
      <Section title={t('camera')} icon={<Camera />}>
        <div className="camera-options">
          {cameraPresets.map(({ key, icon: Icon }) => (
            <button key={key} aria-pressed={camera === key} title={t(key)} onClick={() => frame(key)}>
              <Icon size={14} />
              {t(key)}
            </button>
          ))}
        </div>
      </Section>
      <CacheSection />
    </div>
  )
}
export function RightInspector() {
  const t = useText(),
    ui = useStudioStore((s) => s.ui),
    set = useStudioStore((s) => s.updateUI),
    slot = useActiveSlot()
  if (!ui.rightOpen)
    return (
      <IconButton
        className="reopen right glass"
        label={t('showInspector')}
        onClick={() => set({ rightOpen: true })}
      >
        <PanelRightOpen size={19} />
      </IconButton>
    )
  return (
    <aside className="panel glass inspector-panel" aria-label={t('inspector')}>
      <div className="panel-header">
        <span className="panel-icon">
          <SlidersHorizontal size={18} />
        </span>
        <h2>{t('inspector')}</h2>
        <span className="slot-tag">
          <i />
          {t('slot')} {slot.id}
        </span>
        <IconButton className="drawer-switch" label={t('showLibrary')} onClick={() => set({ leftOpen: true })}>
          <Archive size={18} />
        </IconButton>
        <IconButton label={t('collapse')} onClick={() => set({ rightOpen: false })}>
          <PanelRightClose size={16} />
        </IconButton>
      </div>
      <Tabs
        keys={['adjust', 'stage', 'export'] as const}
        value={ui.right}
        onChange={(right) => set({ right })}
        label={t('inspector')}
      />
      {ui.right === 'stage' && <StageControls />}
      {ui.right === 'export' && <ExportInspector />}
      {ui.right === 'adjust' && <AdjustInspector />}
    </aside>
  )
}
