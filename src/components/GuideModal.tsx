import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, Keyboard, Mouse, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { Language, MessageKey } from '../i18n'
import { useStudioStore, useText } from '../store/useStudioStore'
import { IconButton } from './shared'

type Rect = readonly [x: number, y: number, width: number, height: number]
type Pin = {
  title: MessageKey
  text: MessageKey
  box: Rect
  localizedBoxes?: Partial<Record<Language, Rect>>
  extraBox?: Rect
  extraArrow?: string
  badge: readonly [number, number]
  tip: readonly [number, number]
}
type GuideStep = { image: string; title: MessageKey; tab: MessageKey; pins: readonly Pin[] }

// Coordinates are in the original 1440 × 900 screenshot, independent of dialog size.
const steps: readonly GuideStep[] = [
  {
    image: 'casting',
    title: 'guideStep1',
    tab: 'guideTab1',
    pins: [
      {
        title: 'guideTarget',
        text: 'guideTargetText',
        box: [22, 168, 292, 47],
        badge: [444, 147],
        tip: [1, 0.4],
      },
      {
        title: 'guideFilter',
        text: 'guideFilterText',
        box: [22, 215, 292, 100],
        badge: [420, 274],
        tip: [1, 0.4],
      },
      {
        title: 'guideCards',
        text: 'guideCardsText',
        box: [21, 321, 294, 315],
        badge: [453, 449],
        tip: [1, 0.26],
      },
      {
        title: 'guideClips',
        text: 'guideClipsText',
        box: [20, 640, 295, 244],
        extraBox: [606, 17, 228, 42],
        extraArrow: 'M430 700 C548 625 439 242 533 124 Q570 78 602 48',
        badge: [430, 700],
        tip: [1, 0.1],
      },
    ],
  },
  {
    image: 'ex',
    title: 'guideStepEx',
    tab: 'guideTabEx',
    pins: [
      {
        title: 'guideExSource',
        text: 'guideExSourceText',
        box: [23, 170, 290, 47],
        badge: [400, 123],
        tip: [1, 0.5],
      },
      {
        title: 'guideExPlay',
        text: 'guideExPlayText',
        box: [23, 219, 290, 104],
        badge: [394, 205],
        tip: [1, 0.48],
      },
      {
        title: 'guideExPreview',
        text: 'guideExPreviewText',
        box: [337, 231, 754, 425],
        badge: [625, 711],
        tip: [0.32, 1],
      },
      {
        title: 'guideExExport',
        text: 'guideExExportText',
        box: [1326, 17, 91, 42],
        badge: [1190, 100],
        tip: [0, 0.35],
      },
    ],
  },
  {
    image: 'story',
    title: 'guideStepStory',
    tab: 'guideTabStory',
    pins: [
      {
        title: 'guideBrowse',
        text: 'guideBrowseText',
        box: [21, 121, 294, 85],
        badge: [408, 110],
        tip: [1, 0.5],
      },
      {
        title: 'guideVersions',
        text: 'guideVersionsText',
        box: [21, 208, 294, 32],
        badge: [413, 202],
        tip: [1, 0.5],
      },
      {
        title: 'guideKeep',
        text: 'guideKeepText',
        box: [21, 284, 294, 34],
        badge: [417, 300],
        tip: [1, 0.5],
      },
      {
        title: 'guideOpenScene',
        text: 'guideOpenSceneText',
        box: [21, 322, 294, 257],
        badge: [436, 477],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'recast',
    title: 'guideStepRecast',
    tab: 'guideTabRecast',
    pins: [
      {
        title: 'guideSeat',
        text: 'guideSeatText',
        box: [21, 296, 294, 101],
        badge: [404, 334],
        tip: [1, 0.5],
      },
      {
        title: 'guideAppearance',
        text: 'guideAppearanceText',
        box: [21, 400, 294, 34],
        badge: [396, 410],
        tip: [1, 0.5],
      },
      {
        title: 'guidePortrait',
        text: 'guidePortraitText',
        box: [21, 436, 294, 286],
        badge: [418, 600],
        tip: [1, 0.5],
      },
      {
        title: 'guideLens',
        text: 'guideLensText',
        box: [21, 258, 294, 36],
        badge: [406, 238],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'victory',
    title: 'guideStepVictory',
    tab: 'guideTabVictory',
    pins: [
      {
        title: 'guideRace',
        text: 'guideRaceText',
        box: [21, 205, 294, 51],
        badge: [405, 189],
        tip: [1, 0.5],
      },
      {
        title: 'guideSides',
        text: 'guideSidesText',
        box: [21, 296, 251, 101],
        badge: [421, 407],
        tip: [1, 0.5],
      },
      {
        title: 'guideExchange',
        text: 'guideExchangeText',
        box: [273, 299, 42, 46],
        badge: [405, 290],
        tip: [1, 0.5],
      },
      {
        title: 'guideInspect',
        text: 'guideInspectText',
        box: [338, 816, 755, 75],
        badge: [650, 739],
        tip: [0.42, 0],
      },
    ],
  },
  {
    image: 'lineup',
    title: 'guideStepLineup',
    tab: 'guideTabLineup',
    pins: [
      {
        title: 'guideMix',
        text: 'guideMixText',
        box: [21, 167, 294, 39],
        badge: [420, 144],
        tip: [1, 0.5],
      },
      {
        title: 'guideAddPart',
        text: 'guideAddPartText',
        box: [21, 404, 294, 41],
        localizedBoxes: { en: [21, 420, 294, 41], ja: [21, 420, 294, 41], ko: [21, 420, 294, 41] },
        badge: [443, 419],
        tip: [1, 0.5],
      },
      {
        title: 'guideEditPart',
        text: 'guideEditPartText',
        box: [21, 298, 294, 104],
        localizedBoxes: { en: [21, 314, 294, 104], ja: [21, 314, 294, 104], ko: [21, 314, 294, 104] },
        badge: [417, 316],
        tip: [1, 0.5],
      },
      {
        title: 'guideRunMix',
        text: 'guideRunMixText',
        box: [21, 447, 294, 41],
        localizedBoxes: { en: [21, 463, 294, 41], ja: [21, 463, 294, 41], ko: [21, 463, 294, 41] },
        badge: [418, 511],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'face',
    title: 'guideStepFace',
    tab: 'guideTabFace',
    pins: [
      {
        title: 'guideFaceOpen',
        text: 'guideFaceOpenText',
        box: [1113, 174, 306, 60],
        badge: [990, 154],
        tip: [0, 0.4],
      },
      {
        title: 'guideFaceEyes',
        text: 'guideFaceEyesText',
        box: [1113, 235, 306, 30],
        badge: [960, 237],
        tip: [0, 0.5],
      },
      {
        title: 'guideFaceMouth',
        text: 'guideFaceMouthText',
        box: [1113, 268, 306, 31],
        badge: [990, 333],
        tip: [0, 0.5],
      },
      {
        title: 'guideFaceSearch',
        text: 'guideFaceSearchText',
        box: [1113, 304, 306, 232],
        badge: [979, 507],
        tip: [0, 0.56],
      },
    ],
  },
  {
    image: 'cafe',
    title: 'guideStepCafe',
    tab: 'guideTabCafe',
    pins: [
      {
        title: 'guideCafeStudent',
        text: 'guideCafeStudentText',
        box: [21, 235, 294, 54],
        localizedBoxes: { en: [21, 251, 294, 54] },
        badge: [425, 210],
        tip: [1, 0.45],
      },
      {
        title: 'guideCafeFind',
        text: 'guideCafeFindText',
        box: [21, 355, 294, 131],
        localizedBoxes: { ja: [21, 355, 294, 145], ko: [21, 355, 294, 145], en: [21, 371, 294, 145] },
        badge: [425, 355],
        tip: [1, 0.45],
      },
      {
        title: 'guideCafePartner',
        text: 'guideCafePartnerText',
        box: [21, 490, 294, 161],
        localizedBoxes: { ja: [21, 504, 294, 161], ko: [21, 504, 294, 161], en: [21, 520, 294, 161] },
        badge: [425, 570],
        tip: [1, 0.45],
      },
      {
        title: 'guideCafePlay',
        text: 'guideCafePlayText',
        box: [21, 654, 294, 114],
        localizedBoxes: { ja: [21, 668, 294, 114], ko: [21, 668, 294, 114], en: [21, 684, 294, 114] },
        badge: [425, 720],
        tip: [1, 0.45],
      },
    ],
  },
  {
    image: 'pickup',
    title: 'guideStepPickup',
    tab: 'guideTabPickup',
    pins: [
      {
        title: 'guidePickupStart',
        text: 'guidePickupStartText',
        box: [21, 169, 294, 77],
        badge: [425, 185],
        tip: [1, 0.45],
      },
      {
        title: 'guidePickupCast',
        text: 'guidePickupCastText',
        box: [21, 400, 294, 366],
        localizedBoxes: { ja: [21, 414, 294, 352], en: [21, 414, 294, 352] },
        badge: [425, 566],
        tip: [1, 0.45],
      },
      {
        title: 'guidePickupDrag',
        text: 'guidePickupDragText',
        box: [510, 155, 424, 456],
        badge: [1030, 346],
        tip: [1, 0.45],
      },
      {
        title: 'guidePickupDrop',
        text: 'guidePickupDropText',
        box: [21, 250, 294, 67],
        localizedBoxes: { ja: [21, 250, 294, 80], en: [21, 250, 294, 80] },
        badge: [425, 300],
        tip: [1, 0.45],
      },
    ],
  },
  {
    image: 'props',
    title: 'guideStep2',
    tab: 'guideTab2',
    pins: [
      {
        title: 'guidePropTab',
        text: 'guidePropTabText',
        box: [262, 124, 53, 37],
        localizedBoxes: { ja: [273, 124, 42, 37], en: [266, 124, 49, 37] },
        badge: [393, 107],
        tip: [1, 0.28],
      },
      {
        title: 'guideLoadProp',
        text: 'guideLoadPropText',
        box: [22, 307, 292, 125],
        badge: [439, 384],
        tip: [1, 0.6],
      },
      {
        title: 'guideWeapon',
        text: 'guideWeaponText',
        box: [1114, 300, 304, 206],
        badge: [996, 260],
        tip: [0, 0.48],
      },
      {
        title: 'guideMount',
        text: 'guideMountText',
        box: [1114, 766, 305, 31],
        badge: [1002, 710],
        tip: [0, 0.5],
      },
    ],
  },
  {
    image: 'joint',
    title: 'guideStep3',
    tab: 'guideTab3',
    pins: [
      {
        title: 'guideJointTab',
        text: 'guideJointTabText',
        box: [214, 124, 53, 37],
        localizedBoxes: { ja: [236, 124, 42, 37], en: [226, 124, 43, 37] },
        badge: [393, 108],
        tip: [1, 0.3],
      },
      {
        title: 'guideCast',
        text: 'guideCastText',
        box: [22, 236, 292, 165],
        badge: [431, 350],
        tip: [1, 0.6],
      },
      {
        title: 'guideSlots',
        text: 'guideSlotsText',
        box: [611, 18, 218, 40],
        badge: [913, 124],
        tip: [1, 0.9],
      },
      {
        title: 'guideChain',
        text: 'guideChainText',
        box: [420, 827, 92, 32],
        badge: [598, 751],
        tip: [0.65, 0],
      },
    ],
  },
  {
    image: 'mobile',
    title: 'guideStepMobile',
    tab: 'guideTabMobile',
    pins: [
      {
        title: 'guideMobileSwitch',
        text: 'guideMobileSwitchText',
        box: [1258, 153, 73, 73],
        badge: [1152, 131],
        tip: [0, 0.5],
      },
      {
        title: 'guideMobileClose',
        text: 'guideMobileCloseText',
        box: [1333, 153, 72, 73],
        badge: [1369, 293],
        tip: [0.5, 1],
      },
      {
        title: 'guideMobileScroll',
        text: 'guideMobileScrollText',
        box: [853, 310, 548, 537],
        badge: [778, 345],
        tip: [0, 0.36],
      },
      {
        title: 'guideMobileTrim',
        text: 'guideMobileTrimText',
        box: [12, 755, 809, 130],
        badge: [625, 686],
        tip: [0.72, 0],
      },
    ],
  },
  {
    image: 'export',
    title: 'guideStep4',
    tab: 'guideTab4',
    pins: [
      {
        title: 'guideTrim',
        text: 'guideTrimText',
        box: [350, 857, 665, 30],
        localizedBoxes: { ja: [350, 857, 635, 30], ko: [350, 857, 647, 30], en: [350, 857, 641, 30] },
        badge: [617, 758],
        tip: [0.44, 0],
      },
      {
        title: 'guideCrop',
        text: 'guideCropText',
        box: [347, 76, 734, 734],
        badge: [471, 176],
        tip: [0, 0.02],
      },
      {
        title: 'guideOutput',
        text: 'guideOutputText',
        box: [1114, 168, 304, 293],
        localizedBoxes: { en: [1114, 168, 304, 326] },
        badge: [986, 299],
        tip: [0, 0.45],
      },
      {
        title: 'guideSave',
        text: 'guideSaveText',
        box: [1114, 627, 304, 95],
        localizedBoxes: { ja: [1114, 643, 304, 95], en: [1114, 676, 304, 95] },
        badge: [995, 686],
        tip: [0, 0.4],
      },
    ],
  },
]

// Crop both the bitmap and the SVG in the same 1440 × 900 coordinate space.
function detailFrame(pin: Pin, language: Language) {
  const [x, y, width, height] = pin.localizedBoxes?.[language] ?? pin.box
  const scale = Math.min(4, 1440 / (width + 36), 900 / (height + 36))
  const offset = (center: number, size: number) =>
    -100 * Math.min(scale - 1, Math.max(0, scale * center / size - .5)) + '%'
  return {
    width: 100 * scale + '%', height: 100 * scale + '%',
    left: offset(x + width / 2, 1440), top: offset(y + height / 2, 900),
  }
}

function Illustration({ step, language, focus, reset }: {
  step: GuideStep; language: Language; focus?: Pin; reset: () => void
}) {
  const frame = focus && detailFrame(focus, language)
  const t = useText()
  const [failed, setFailed] = useState(false)
  return (
    <figure className="guide-stage" aria-label={t(step.title)}>
      {!failed && (
        <img
          src={import.meta.env.BASE_URL + 'guide/' + language + '/' + step.image + '.webp'}
          style={frame}
          width="1440"
          height="900"
          alt={t(step.title)}
          onError={() => setFailed(true)}
        />
      )}
      <svg style={frame} className="guide-overlay" viewBox="0 0 1440 900" aria-hidden="true">
        <defs>
          <marker
            id="guide-arrow"
            markerWidth="12"
            markerHeight="12"
            refX="10"
            refY="6"
            orient="auto"
            markerUnits="userSpaceOnUse"
            overflow="visible"
          >
            <path d="M0 0 L11 6 L0 12 L3 6 Z" fill="#00a2ff" stroke="white" strokeWidth="1" />
          </marker>
          <filter id="guide-glow" x="-40%" y="-40%" width="180%" height="180%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#004775" floodOpacity=".35" />
          </filter>
        </defs>
        {failed && (
          <g className="guide-schematic">
            <rect x="16" y="12" width="1408" height="52" rx="16" />
            <rect x="16" y="76" width="304" height={step.image === 'casting' ? 812 : 738} rx="16" />
            <rect x="1110" y="76" width="314" height="738" rx="16" />
            <rect x="342" y="820" width="756" height="72" rx="16" />
          </g>
        )}
        {step.pins.map(({ title, box: defaultBox, localizedBoxes, extraBox, badge: [cx, cy], tip, extraArrow }, i) => {
          if (focus && focus.title !== title) return null
          const box = localizedBoxes?.[language] ?? defaultBox
          const endX = box[0] + box[2] * tip[0]
          const endY = box[1] + box[3] * tip[1]
          const arrow = `M${cx} ${cy} Q${(cx + endX) / 2} ${cy} ${endX} ${endY}`
          return (
            <g key={title}>
              {(extraBox ? [box, extraBox] : [box]).map(([x, y, width, height]) => (
                <rect key={x + ':' + y} className="guide-highlight" {...{ x, y, width, height }} rx="12" />
              ))}
              {failed && (
                <foreignObject x={box[0]} y={box[1]} width={box[2]} height={box[3]}>
                  <div className="guide-fallback-label">{t(title)}</div>
                </foreignObject>
              )}
              {!focus && (extraArrow ? [arrow, extraArrow] : [arrow]).map((path) => (
                <g key={path}>
                  <path className="guide-arrow-halo" d={path} />
                  <path className="guide-arrow-line" d={path} markerEnd="url(#guide-arrow)" />
                </g>
              ))}
              {!focus && <g filter="url(#guide-glow)">
                <circle cx={cx} cy={cy} r="18" fill="#0089db" stroke="white" strokeWidth="2" />
                <text className="guide-pin-number" x={cx} y={cy} dy=".35em" textAnchor="middle">
                  {i + 1}
                </text>
              </g>}
            </g>
          )
        })}
      </svg>
      {focus && <button className="guide-reset" onClick={reset}>
        <ZoomOut size={14} />{t('guideOverview')}
      </button>}
    </figure>
  )
}

export function GuideDialog({ index, setIndex }: { index: number; setIndex: (index: number) => void }) {
  const t = useText()
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const language = useStudioStore((s) => s.language)
  const step = steps[index]
  const [focus, setFocus] = useState<Pin>()
  const reset = () => setFocus(undefined)
  const close = () => useStudioStore.getState().updateUI({ guideOpen: false })
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useLayoutEffect(() => {
    setFocus(undefined)
    body.current?.scrollTo(0, 0)
  }, [index, language])
  return (
    <dialog
      className="guide-modal glass"
      ref={dialog}
      aria-labelledby="guide-title"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <header className="guide-header">
        <BookOpen aria-hidden="true" size={20} />
        <h2 id="guide-title">{t('guide')}</h2>
        <IconButton label={t('close')} onClick={close}>
          <X size={18} />
        </IconButton>
      </header>
      <div className="guide-tabs" role="tablist" aria-label={t('guide')}>
        {steps.map((item, i) => (
          <button
            key={item.tab}
            id={'guide-tab-' + i}
            role="tab"
            aria-selected={i === index}
            aria-controls="guide-panel"
            tabIndex={i === index ? 0 : -1}
            onClick={() => setIndex(i)}
            onKeyDown={(event) => {
              const next = {
                ArrowRight: (i + 1) % steps.length,
                ArrowLeft: (i + steps.length - 1) % steps.length,
                Home: 0,
                End: steps.length - 1,
              }[event.key]
              if (next === undefined) return
              event.preventDefault()
              setIndex(next)
              document.getElementById('guide-tab-' + next)?.focus()
            }}
          >
            <b>{i + 1}</b>
            <span>{t(item.tab)}</span>
          </button>
        ))}
      </div>
      <div
        className="guide-body"
        ref={body}
        role="tabpanel"
        id="guide-panel"
        aria-labelledby={'guide-tab-' + index}
        tabIndex={0}
      >
        <h3>{t(step.title)}</h3>
        <Illustration key={language + step.image} step={step} language={language} focus={focus} reset={reset} />
        <ol className="guide-notes">
          {step.pins.map((pin, i) => (
            <li key={pin.title}>
              <b className="guide-note-number" aria-hidden="true">
                {i + 1}
              </b>
              <div>
                <h4>
                  <button aria-pressed={pin === focus} title={t(pin === focus ? 'guideOverview' : 'guideDetail')}
                    onClick={() => {
                      setFocus(pin === focus ? undefined : pin)
                      body.current?.scrollTo(0, 0)
                    }}>
                    {t(pin.title)}{pin === focus ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
                  </button>
                </h4>
                <p>{t(pin.text)}</p>
              </div>
            </li>
          ))}
        </ol>
        {step.image !== 'mobile' && <div className="guide-shortcuts" aria-label={t('guideShortcuts')}>
          <Keyboard size={16} aria-hidden="true" />
          <span>
            <kbd>/</kbd>
            {t('guideSearch')}
          </span>
          <span>
            <kbd>{t('guideSpace')}</kbd>
            {t('guidePlayback')}
          </span>
          <span>
            <kbd>←/→</kbd>
            {t('guideFrame')}
          </span>
          <span>
            <kbd>?</kbd>
            {t('guide')}
          </span>
          {!['ex', 'face', 'recast'].includes(step.image) && (
            <span>
              <Mouse size={14} aria-hidden="true" />
              {t('guideMouse')}
            </span>
          )}
        </div>}
      </div>
      <footer className="guide-footer">
        <span aria-live="polite">
          {index + 1} / {steps.length}
        </span>
        <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
          <ChevronLeft size={15} />
          {t('guidePrevious')}
        </button>
        <button className="primary" onClick={index === steps.length - 1 ? close : () => setIndex(index + 1)}>
          {t(index === steps.length - 1 ? 'guideDone' : 'guideNext')}
          {index < steps.length - 1 && <ChevronRight size={15} />}
        </button>
      </footer>
    </dialog>
  )
}

function Walkthrough() {
  const [index, setIndex] = useState(0)
  return <GuideDialog index={index} setIndex={setIndex} />
}

export function toggleGuideShortcut(event: KeyboardEvent) {
  if (
    event.key !== '?' ||
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey
  )
    return
  const el = event.target instanceof HTMLElement ? event.target : null
  if (
    el?.isContentEditable ||
    el?.closest('input, textarea, select') ||
    document.querySelector('dialog[open]:not(.guide-modal)')
  )
    return
  event.preventDefault()
  const state = useStudioStore.getState()
  state.updateUI({ guideOpen: !state.ui.guideOpen })
}

export function GuideModal() {
  const open = useStudioStore((s) => s.ui.guideOpen)
  useEffect(() => {
    window.addEventListener('keydown', toggleGuideShortcut)
    return () => window.removeEventListener('keydown', toggleGuideShortcut)
  }, [])
  return open ? <Walkthrough /> : null
}
