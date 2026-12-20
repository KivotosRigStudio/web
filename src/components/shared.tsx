import { useCallback, useEffect, useRef, useState, type CSSProperties, type ButtonHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Box, ChevronDown, Focus, PersonStanding, ScanFace, UserRound } from 'lucide-react'
import { portraitColumns, portraitIndex, portraitRows } from '../data/portraits'
import { jpLabel, jpMotionStudent } from '../engine/jpRoster'
import { studioImage } from '../services/studioMirror.js'
import { storyIcons } from '../data/storyModels'
import { storyHeadFrames, studentIconHeadFrames } from '../data/storyHeadFrames'
import { standingArtFrame, standingArtUrl } from '../data/standingArt'
import { modelLabel, snapshotModels } from '../services/wikiCatalog'
import { useStudioStore, useText } from '../store/useStudioStore'
import type { MessageKey } from '../i18n'

export const cameraPresets = [
  { key: 'front', icon: PersonStanding },
  { key: 'threeQuarter', icon: Box },
  { key: 'face', icon: ScanFace },
  { key: 'reset', icon: Focus },
] as const

export function useCompactMenu() {
  const ref = useRef<HTMLElement>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    if (!more) return
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setMore(false)
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMore(false) }
    const orientation = window.matchMedia('(orientation: portrait)')
    const rotate = () => setMore(false)
    orientation.addEventListener('change', rotate)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      orientation.removeEventListener('change', rotate)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [more])
  return { ref, more, setMore }
}

export function SelectBox({
  displayLabel,
  chevronSize = 12,
  className,
  disabled,
  children,
  ...selectProps
}: SelectHTMLAttributes<HTMLSelectElement> & { displayLabel: string; chevronSize?: number }) {
  return (
    <span className={'select-box' + (disabled ? ' disabled' : '') + (className ? ' ' + className : '')}>
      <span className="select-value" aria-hidden="true">{displayLabel}</span>
      <ChevronDown className="select-chevron" size={chevronSize} aria-hidden="true" />
      <select {...selectProps} disabled={disabled}>
        {children}
      </select>
    </span>
  )
}

export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      {...props}
      className={'icon-button ' + (props.className ?? '')}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  )
}
export function Portrait({ id, preferredIcon, fallback }: { id: string; preferredIcon?: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState<string>()
  const index = portraitIndex[id]
  if (!Object.hasOwn(portraitIndex, id)) {
    const student = jpMotionStudent(id)
    const icon = studioImage(preferredIcon ?? storyIcons.get(id) ?? (student?.studio === id
      ? `https://schaledb.com/images/student/icon/${student.id}.webp` : undefined))
    if (icon && failed !== icon)
      return <img className="portrait model-icon" src={icon} alt="" loading="lazy" onError={() => setFailed(icon)} />
    if (fallback) return fallback
    return (
      <span className="portrait empty">
        <UserRound />
      </span>
    )
  }
  return (
    <span
      className="portrait"
      aria-hidden="true"
      style={{
        backgroundSize: `${portraitColumns * 100}% ${portraitRows * 100}%`,
        backgroundPosition: `${((index % portraitColumns) * 100) / (portraitColumns - 1)}% ${(Math.floor(index / portraitColumns) * 100) / (portraitRows - 1)}%`,
      }}
    />
  )
}
function StandingArtImage({ id }: { id: string }) {
  const icon = storyIcons.get(id)
  const url = studioImage(icon ?? standingArtUrl(id))
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const [cx, top, height] = icon ? [50, 0, 100] : standingArtFrame(id)
  const checkCached = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0) setStatus('loaded')
  }, [])
  if (!url || status === 'failed')
    return (
      <span className="portrait-medallion">
        <Portrait id={id} />
      </span>
    )
  return (
    <img
      ref={checkCached}
      className="standing-art"
      style={{ '--art-cx': cx + '%', '--art-top': top + '%', '--art-h': height + '%' } as CSSProperties}
      data-loaded={status === 'loaded'}
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onLoad={() => setStatus('loaded')}
      onError={() => setStatus('failed')}
    />
  )
}
export function CharacterThumbnail({ id }: { id: string }) {
  const npcFrame = id.startsWith('NPC ') ? storyHeadFrames[id.slice(4)] : undefined
  const standing = standingArtUrl(id)
  const portraitId = id === "Hoshino (Battle 01)" ? "Hoshino (Battle)" : id
  const fromSchale = id === "Shun (Kid) (Swimsuit)" ? "10144" : standing?.match(/^https:\/\/schaledb\.com\/images\/student\/portrait\/(\d+)\.webp$/)?.[1]
  const icon = fromSchale ? `https://schaledb.com/images/student/icon/${fromSchale}.webp` : undefined
  const frame = npcFrame ?? (fromSchale ? studentIconHeadFrames[fromSchale] : undefined)
  const crop = frame ? {
    '--face-dx': `${(0.5 - frame[0]) * frame[2] * 100}%`,
    '--face-dy': `${(0.5 - frame[1]) * frame[2] * 100}%`,
    '--face-scale': frame[2],
  } as CSSProperties : undefined
  return (
    <span className="character-thumbnail" aria-hidden="true" data-story-crop={npcFrame ? true : undefined} data-head-crop={frame ? true : undefined} style={crop}>
      <Portrait key={id} id={portraitId} preferredIcon={icon} fallback={<StandingArtImage id={id} />} />
    </span>
  )
}
/** The standing-art fallback positions its crop relative to this square. */
export function PickerFace({ id }: { id: string }) {
  return (
    <span className="picker-face">
      <Portrait id={id} fallback={<CharacterThumbnail id={id} />} />
    </span>
  )
}
export function useModelLabel() {
  const models = useStudioStore((s) => s.models),
    files = useStudioStore((s) => s.localFiles),
    slots = useStudioStore((s) => s.slots),
    lang = useStudioStore((s) => s.language)
  return useCallback((id: string) => {
    const model = models.find((m) => m.id === id) ?? snapshotModels.find((m) => m.id === id)
    if (model) return modelLabel(model, lang)
    const track = id.startsWith('local:motion:') && slots.find(s => s.motion === id)?.recast
    if (track) return track.file?.name.replace(/\.glb$/i, '') ?? track.role
    const donor = id.startsWith('jp:') && jpMotionStudent(id)
    return donor ? jpLabel(donor, lang) : (files[id]?.name ?? id)
  }, [models, lang, files, slots])
}
export function Tabs<K extends MessageKey>({
  keys,
  value,
  onChange,
  label,
}: {
  keys: readonly K[]
  value: K
  onChange: (key: K) => void
  label: string
}) {
  const t = useText()
  return (
    <nav className="panel-tabs" aria-label={label}>
      {keys.map((key) => (
        <button key={key} aria-label={t(key)} title={t(key)} data-tab={key}
          aria-pressed={value === key} onClick={() => onChange(key)}>
          {key === 'jpLibrary' ? <><span className="tab-full">{t(key)}</span><span className="tab-short">EX</span></> : t(key)}
        </button>
      ))}
    </nav>
  )
}
export function Toggle({
  label,
  checked,
  disabled,
  title,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  title?: string
  onChange: () => void
}) {
  return (
    <button className="toggle-row" title={title} role="switch" disabled={disabled} aria-checked={checked} onClick={onChange}>
      <span>{label}</span>
      <span className="switch" aria-hidden="true" />
    </button>
  )
}
export function ShellSection({
  icon,
  title,
  note,
  children,
}: {
  icon: ReactNode
  title: MessageKey
  note: MessageKey
  children?: ReactNode
}) {
  const t = useText()
  return (
    <section className="shell-section">
      <span className="section-symbol">{icon}</span>
      <h3>{t(title)}</h3>
      <p>{t(note)}</p>
      {children}
    </section>
  )
}
