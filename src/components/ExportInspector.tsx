import { useEffect, useState } from 'react'
import { Aperture, Download, Film, Focus, Images, Palette, Scan, Scissors } from 'lucide-react'
import { useStudioStore, useText } from '../store/useStudioStore'
import { exportDonorError, exportReady, startExport } from '../store/exportSession'
import { exShot } from '../engine/ExSequence'
import { SelectBox, Toggle } from './shared'
import { useOutputSpec } from './CropOverlay'
import { exportFps } from '../engine/exportSpec'
import { canEncodeMp4 } from '../engine/mp4'
import { canEncodeVp8, webmMime } from '../engine/webm'

function Choices<T extends string | number>({
  label,
  values,
  value,
  select,
  name,
}: {
  label: string
  values: readonly T[]
  value: T
  select: (v: T) => void
  name: (v: T) => string
}) {
  return (
    <div className="export-field">
      <span className="field-label">{label}</span>
      <div className="export-choices" role="group" aria-label={label}>
        {values.map((v) => (
          <button key={v} aria-pressed={value === v} onClick={() => select(v)}>
            {name(v)}
          </button>
        ))}
      </div>
    </div>
  )
}
export function ExportInspector() {
  const t = useText(),
    { settings, width, height, frames, start, end, duration, clipDuration, speed } = useOutputSpec()
  const set = useStudioStore((s) => s.setExport)
  const transparentStage = useStudioStore((s) => s.stage.background === 'transparent')
  const ready = useStudioStore(exportReady)
  const donorError = useStudioStore(exportDonorError)
  const lockedCamera = useStudioStore((s) => {
    const slot = s.slots.find((item) => item.id === s.activeId)
    if (!slot?.exCamera) return false
    const clip = s.runtime[slot.id]?.clips.find((item) => item.name === slot.clip)
    return exShot(slot, clip?.duration)?.id === slot.exCamera
  })
  // Ignore rounding noise when converting the normalized trim range back to seconds.
  const canTrim = duration > 3 + 1e-6
  const recorder = !!webmMime()
  const [vp8, setVp8] = useState(false)
  useEffect(() => {
    if (recorder) return
    let active = true
    void canEncodeVp8({ codec: 'vp8', width, height, latencyMode: 'quality' }).then((supported) => {
      if (active) setVp8(supported)
    })
    return () => {
      active = false
    }
  }, [recorder, width, height])
  const [mp4, setMp4] = useState(false)
  useEffect(() => {
    let current = true
    void canEncodeMp4(width, height, settings.fps).then((value) => {
      if (current) setMp4(value)
    })
    return () => {
      current = false
    }
  }, [width, height, settings.fps])
  const webm = recorder || vp8
  const gifFps = exportFps('gif', settings.fps)
  return (
    <div className="inspector-scroll export-inspector">
      <section className="control-section">
        <h3>
          <Scan />
          {t('aspect')}{' '}
          <output>
            {width} × {height}
          </output>
        </h3>
        <div className="export-choices" role="group" aria-label={t('aspect')}>
          {(['1:1', '4:3', '16:9', 'free'] as const).map((a) => (
            <button key={a} aria-pressed={settings.aspect === a} onClick={() => set({ aspect: a })}>
              {a === 'free' ? t(a) : a}
            </button>
          ))}
        </div>
        <button className="frame-button" disabled={lockedCamera} onClick={() => useStudioStore.getState().setCamera('fitCrop')}>
          <Focus size={14} />
          {t(lockedCamera ? 'exFrameLocked' : 'fitCrop')}
        </button>
        <Choices
          label={t('resolution')}
          values={['original', 256, 480, 720] as const}
          value={settings.resolution}
          select={(resolution) => set({ resolution })}
          name={(resolution) => (resolution === 'original' ? t('originalResolution') : String(resolution))}
        />
        <Choices
          label={t('fps')}
          values={[15, 24, 30, 60]}
          value={settings.fps}
          select={(fps) => set({ fps })}
          name={String}
        />
      </section>
      <section className="control-section">
        <h3>
          <Palette />
          {t('background')}
        </h3>
        <div className="export-backgrounds" role="group" aria-label={t('background')}>
          {(['transparent', 'stage', 'solid'] as const).map((bg) => (
            <button
              key={bg}
              aria-pressed={settings.background === bg}
              onClick={() => set({ background: bg })}
            >
              <i
                className={'swatch swatch-' + bg}
                style={bg === 'solid' ? { background: settings.solidColor } : undefined}
              />
              {t(bg === 'stage' ? 'matchStage' : bg)}
            </button>
          ))}
        </div>
        {settings.background === 'solid' && (
          <label className="color-row">
            {t('color')}
            <input
              type="color"
              value={settings.solidColor}
              onChange={(e) => set({ solidColor: e.target.value })}
            />
          </label>
        )}
      </section>
      <details className="disclosure">
        <summary>{t('advancedExport')}</summary>
        {(settings.background === 'transparent' || (settings.background === 'stage' && transparentStage)) && (
          <label className="slider-row matte">
            <span>{t('alphaCutoff')}</span>
            <input
              type="range"
              min="0"
              max="255"
              value={settings.alphaCutoff}
              onChange={(e) => set({ alphaCutoff: +e.target.value })}
            />
            <code>{settings.alphaCutoff}</code>
          </label>
        )}
        <label className="select-row">
          <span>{t('palette')}</span>
          <SelectBox
            value={settings.quality}
            displayLabel={t(settings.quality)}
            onChange={(e) => set({ quality: e.target.value as typeof settings.quality })}
          >
            {(['fast', 'balanced', 'crisp'] as const).map((q) => (
              <option key={q} value={q}>
                {t(q)}
              </option>
            ))}
          </SelectBox>
        </label>
        <Toggle
          label={t('viewfinder')}
          checked={settings.showViewfinder}
          onChange={() => set({ showViewfinder: !settings.showViewfinder })}
        />
      </details>
      <section className="control-section export-trim">
        <h3>
          <Scissors />
          {t('clipTrim')}{' '}
          <span className="trim-buttons">
            {canTrim && (
              <button
                onClick={() =>
                  useStudioStore.getState().setTimeline({ trimEnd: (start + 3 * speed) / clipDuration })
                }
              >
                {t('trim3s')}
              </button>
            )}
            <button onClick={() => useStudioStore.getState().setTimeline({ trimStart: 0, trimEnd: 1 })}>
              {t('resetTrim')}
            </button>
          </span>
        </h3>
        {canTrim && <p className="trim-tip">{t('trim3sTip')}</p>}
        <div>
          <span>
            {t('trimIn')} → {t('trimOut')}
          </span>
          <code>
            {start.toFixed(2)} → {end.toFixed(2)} s
          </code>
        </div>
        <div>
          <span>
            {t('duration')} · {speed}×
          </span>
          <b>
            {duration.toFixed(2)} s · {frames} {t('frames')}
          </b>
        </div>
      </section>
      <div className="export-actions">
        <button className="primary" disabled={!ready} onClick={() => void startExport('gif')}>
          <Download size={16} />
          {t('exportGif')}
          {gifFps !== settings.fps && ` · ${gifFps} FPS`}
        </button>
        <div>
          <button disabled={!ready} title={t('exportPng')} onClick={() => void startExport('png')}>
            <Images size={14} /> PNG ZIP
          </button>
          <button
            disabled={!ready || !webm}
            title={t(webm ? 'exportWebm' : 'webmUnavailable')}
            onClick={() => void startExport('webm')}
          >
            <Film size={14} /> WebM
          </button>
          <button disabled={!ready || !mp4} title={t(mp4 ? 'exportMp4' : 'mp4Unavailable')} onClick={() => void startExport('mp4')}>
            <Film size={14} /> MP4
          </button>
        </div>
        {!ready && (
          <small>
            <Aperture size={13} />
            {t(donorError ?? 'stageUnavailable')}
          </small>
        )}
        {!webm && <small>{t('webmUnavailable')}</small>}
      </div>
    </div>
  )
}
