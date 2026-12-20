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
type GuideStep = { image: string; local: MessageKey; title: MessageKey; tab: MessageKey; pins: readonly Pin[] }

// Coordinates are in the original 1440 × 900 screenshot, independent of dialog size.
const steps: readonly GuideStep[] = [
  {
    image: 'casting',
    local: 'pathCasting',
    title: 'guideStepCasting',
    tab: 'guideTabCasting',
    pins: [
      {
        title: 'guideCasting1',
        text: 'guideCasting1Text',
        box: [22, 125, 292, 52],
        badge: [404, 125],
        tip: [1, 0.5],
      },
      {
        title: 'guideCasting2',
        text: 'guideCasting2Text',
        box: [22, 182, 292, 75],
        badge: [404, 227],
        tip: [1, 0.5],
      },
      {
        title: 'guideCasting3',
        text: 'guideCasting3Text',
        box: [22, 261, 292, 194],
        badge: [404, 378],
        tip: [1, 0.5],
      },
      {
        title: 'guideCasting4',
        text: 'guideCasting4Text',
        box: [12, 847, 312, 43],
        extraBox: [343, 823, 754, 65],
        extraArrow: 'M410 765 Q480 765 514 820',
        badge: [410, 765],
        tip: [0.94, 0],
      },
    ],
  },
  {
    image: 'filters',
    local: 'pathFilters',
    title: 'guideStepFilters',
    tab: 'guideTabFilters',
    pins: [
      {
        title: 'guideFilters1',
        text: 'guideFilters1Text',
        box: [22, 183, 292, 39],
        badge: [404, 187],
        tip: [1, 0.5],
      },
      {
        title: 'guideFilters2',
        text: 'guideFilters2Text',
        box: [22, 262, 292, 154],
        localizedBoxes: { ja: [22, 262, 292, 187], en: [22, 262, 292, 187] },
        badge: [404, 337],
        tip: [1, 0.5],
      },
      {
        title: 'guideFilters3',
        text: 'guideFilters3Text',
        box: [22, 423, 292, 253],
        localizedBoxes: { ja: [22, 456, 292, 352], en: [22, 456, 292, 352], ko: [22, 423, 292, 320] },
        badge: [404, 580],
        tip: [1, 0.5],
      },
      {
        title: 'guideFilters4',
        text: 'guideFilters4Text',
        box: [22, 837, 292, 44],
        badge: [404, 819],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'motion',
    local: 'pathMotion',
    title: 'guideStepMotion',
    tab: 'guideTabMotion',
    pins: [
      {
        title: 'guideMotion1',
        text: 'guideMotion1Text',
        box: [22, 136, 292, 47],
        badge: [404, 123],
        tip: [1, 0.5],
      },
      {
        title: 'guideMotion2',
        text: 'guideMotion2Text',
        box: [22, 187, 292, 35],
        badge: [404, 210],
        tip: [1, 0.5],
      },
      {
        title: 'guideMotion3',
        text: 'guideMotion3Text',
        box: [22, 260, 292, 140],
        badge: [404, 321],
        tip: [1, 0.5],
      },
      {
        title: 'guideMotion4',
        text: 'guideMotion4Text',
        box: [22, 404, 292, 184],
        badge: [404, 498],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'recast',
    local: 'pathRecast',
    title: 'guideStepRecast',
    tab: 'guideTabRecast',
    pins: [
      {
        title: 'guideRecast1',
        text: 'guideRecast1Text',
        box: [22, 315, 292, 44],
        badge: [404, 281],
        tip: [1, 0.5],
      },
      {
        title: 'guideRecast2',
        text: 'guideRecast2Text',
        box: [22, 360, 292, 155],
        badge: [404, 418],
        tip: [1, 0.5],
      },
      {
        title: 'guideRecast3',
        text: 'guideRecast3Text',
        box: [22, 516, 292, 34],
        badge: [404, 539],
        tip: [1, 0.5],
      },
      {
        title: 'guideRecast4',
        text: 'guideRecast4Text',
        box: [1115, 381, 292, 308],
        badge: [1024, 525],
        tip: [0, 0.5],
      },
    ],
  },
  {
    image: 'ex',
    local: 'pathEx',
    title: 'guideStepEx',
    tab: 'guideTabEx',
    pins: [
      {
        title: 'guideEx1',
        text: 'guideEx1Text',
        box: [22, 132, 292, 75],
        badge: [404, 117],
        tip: [1, 0.5],
      },
      {
        title: 'guideEx2',
        text: 'guideEx2Text',
        box: [22, 208, 292, 32],
        localizedBoxes: { ja: [22, 208, 292, 41], en: [22, 208, 292, 41] },
        badge: [404, 210],
        tip: [1, 0.5],
      },
      {
        title: 'guideEx3',
        text: 'guideEx3Text',
        box: [22, 242, 292, 33],
        localizedBoxes: { ja: [22, 251, 292, 33], en: [22, 251, 292, 33] },
        badge: [404, 310],
        tip: [1, 0.5],
      },
      {
        title: 'guideEx4',
        text: 'guideEx4Text',
        box: [345, 825, 749, 62],
        badge: [920, 735],
        tip: [0.65, 0],
      },
    ],
  },
  {
    image: 'face',
    local: 'pathFace',
    title: 'guideStepFace',
    tab: 'guideTabFace',
    pins: [
      {
        title: 'guideFace1',
        text: 'guideFace1Text',
        box: [1115, 204, 292, 33],
        badge: [1024, 137],
        tip: [0, 0.5],
      },
      {
        title: 'guideFace2',
        text: 'guideFace2Text',
        box: [1115, 237, 292, 29],
        badge: [1024, 219],
        tip: [0, 0.5],
      },
      {
        title: 'guideFace3',
        text: 'guideFace3Text',
        box: [1115, 269, 292, 30],
        badge: [1024, 300],
        tip: [0, 0.5],
      },
      {
        title: 'guideFace4',
        text: 'guideFace4Text',
        box: [1115, 303, 292, 174],
        badge: [1024, 410],
        tip: [0, 0.5],
      },
    ],
  },
  {
    image: 'victory',
    local: 'pathVictory',
    title: 'guideStepVictory',
    tab: 'guideTabVictory',
    pins: [
      {
        title: 'guideVictory1',
        text: 'guideVictory1Text',
        box: [12, 125, 312, 36],
        badge: [399, 132],
        tip: [1, 0.5],
      },
      {
        title: 'guideVictory2',
        text: 'guideVictory2Text',
        box: [22, 275, 292, 85],
        badge: [404, 278],
        tip: [1, 0.5],
      },
      {
        title: 'guideVictory3',
        text: 'guideVictory3Text',
        box: [22, 361, 292, 155],
        badge: [404, 434],
        tip: [1, 0.5],
      },
      {
        title: 'guideVictory4',
        text: 'guideVictory4Text',
        box: [949, 18, 252, 40],
        localizedBoxes: { en: [926, 18, 256, 40], ja: [944, 18, 256, 40], ko: [926, 18, 256, 40] },
        badge: [839, 109],
        tip: [0.2, 1],
      },
    ],
  },
  {
    image: 'lineup',
    local: 'pathLineup',
    title: 'guideStepLineup',
    tab: 'guideTabLineup',
    pins: [
      {
        title: 'guideLineup1',
        text: 'guideLineup1Text',
        box: [22, 192, 292, 32],
        localizedBoxes: { ja: [22, 208, 292, 32], en: [22, 208, 292, 32], ko: [22, 208, 292, 32] },
        badge: [404, 179],
        tip: [1, 0.5],
      },
      {
        title: 'guideLineup2',
        text: 'guideLineup2Text',
        box: [22, 228, 292, 49],
        localizedBoxes: { ja: [22, 244, 292, 49], en: [22, 244, 292, 49], ko: [22, 244, 292, 49] },
        badge: [404, 260],
        tip: [1, 0.5],
      },
      {
        title: 'guideLineup3',
        text: 'guideLineup3Text',
        box: [22, 281, 292, 49],
        localizedBoxes: { ja: [22, 297, 292, 49], en: [22, 297, 292, 49], ko: [22, 297, 292, 49] },
        badge: [404, 338],
        tip: [1, 0.5],
      },
      {
        title: 'guideLineup4',
        text: 'guideLineup4Text',
        box: [22, 334, 292, 83],
        localizedBoxes: { ja: [22, 350, 292, 83], en: [22, 350, 292, 83], ko: [22, 350, 292, 83] },
        badge: [404, 424],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'joint',
    local: 'pathJoint',
    title: 'guideStepJoint',
    tab: 'guideTabJoint',
    pins: [
      {
        title: 'guideJoint1',
        text: 'guideJoint1Text',
        box: [12, 125, 312, 36],
        badge: [397, 129],
        tip: [1, 0.5],
      },
      {
        title: 'guideJoint2',
        text: 'guideJoint2Text',
        box: [22, 175, 292, 82],
        badge: [404, 218],
        tip: [1, 0.5],
      },
      {
        title: 'guideJoint3',
        text: 'guideJoint3Text',
        box: [22, 259, 292, 44],
        localizedBoxes: { ja: [22, 259, 292, 57], en: [22, 259, 292, 57], ko: [22, 259, 292, 57] },
        badge: [404, 308],
        tip: [1, 0.5],
      },
      {
        title: 'guideJoint4',
        text: 'guideJoint4Text',
        box: [22, 315, 292, 194],
        localizedBoxes: { ja: [22, 329, 292, 194], en: [22, 329, 292, 194], ko: [22, 329, 292, 194] },
        badge: [404, 440],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'cafe',
    local: 'pathCafe',
    title: 'guideStepCafe',
    tab: 'guideTabCafe',
    pins: [
      {
        title: 'guideCafe1',
        text: 'guideCafe1Text',
        box: [22, 154, 292, 40],
        badge: [404, 146],
        tip: [1, 0.5],
      },
      {
        title: 'guideCafe2',
        text: 'guideCafe2Text',
        box: [22, 192, 292, 224],
        localizedBoxes: { ja: [22, 192, 292, 238], en: [22, 192, 292, 238], ko: [22, 192, 292, 238] },
        badge: [404, 299],
        tip: [1, 0.5],
      },
      {
        title: 'guideCafe3',
        text: 'guideCafe3Text',
        box: [22, 422, 292, 113],
        localizedBoxes: { ja: [22, 436, 292, 113], en: [22, 436, 292, 113], ko: [22, 436, 292, 113] },
        badge: [404, 482],
        tip: [1, 0.5],
      },
      {
        title: 'guideCafe4',
        text: 'guideCafe4Text',
        box: [22, 576, 292, 111],
        localizedBoxes: { ja: [22, 590, 292, 111], en: [22, 590, 292, 111], ko: [22, 590, 292, 111] },
        badge: [404, 625],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'props',
    local: 'pathProps',
    title: 'guideStepProps',
    tab: 'guideTabProps',
    pins: [
      {
        title: 'guideProps1',
        text: 'guideProps1Text',
        box: [22, 175, 292, 93],
        badge: [404, 178],
        tip: [1, 0.5],
      },
      {
        title: 'guideProps2',
        text: 'guideProps2Text',
        box: [22, 268, 292, 50],
        badge: [404, 262],
        tip: [1, 0.5],
      },
      {
        title: 'guideProps3',
        text: 'guideProps3Text',
        box: [22, 319, 292, 69],
        localizedBoxes: { en: [22, 319, 292, 73] },
        badge: [404, 358],
        tip: [1, 0.5],
      },
      {
        title: 'guideProps4',
        text: 'guideProps4Text',
        box: [22, 456, 292, 199],
        localizedBoxes: { en: [22, 460, 292, 219] },
        badge: [404, 523],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'pickup',
    local: 'pathPickup',
    title: 'guideStepPickup',
    tab: 'guideTabPickup',
    pins: [
      {
        title: 'guidePickup1',
        text: 'guidePickup1Text',
        box: [22, 167, 292, 40],
        badge: [404, 139],
        tip: [1, 0.5],
      },
      {
        title: 'guidePickup2',
        text: 'guidePickup2Text',
        box: [561, 298, 255, 274],
        badge: [911, 347],
        tip: [1, 0.35],
      },
      {
        title: 'guidePickup3',
        text: 'guidePickup3Text',
        box: [22, 226, 292, 43],
        localizedBoxes: { ja: [22, 240, 292, 43], en: [22, 240, 292, 43] },
        badge: [404, 243],
        tip: [1, 0.5],
      },
      {
        title: 'guidePickup4',
        text: 'guidePickup4Text',
        box: [22, 304, 292, 86],
        localizedBoxes: { ja: [22, 318, 292, 86], en: [22, 318, 292, 86] },
        badge: [404, 359],
        tip: [1, 0.5],
      },
    ],
  },
  {
    image: 'story',
    local: 'pathStory',
    title: 'guideStepStory',
    tab: 'guideTabStory',
    pins: [
      {
        title: 'guideStory1',
        text: 'guideStory1Text',
        box: [32, 799, 1014, 31],
        badge: [287, 695],
        tip: [0.34, 0],
      },
      {
        title: 'guideStory2',
        text: 'guideStory2Text',
        box: [1089, 196, 328, 71],
        badge: [995, 184],
        tip: [0, 0.48],
      },
      {
        title: 'guideStory3',
        text: 'guideStory3Text',
        box: [1089, 276, 328, 92],
        badge: [994, 310],
        tip: [0, 0.45],
      },
      {
        title: 'guideStory4',
        text: 'guideStory4Text',
        box: [1089, 419, 328, 160],
        badge: [996, 491],
        tip: [0, 0.52],
      },
    ],
  },
  {
    image: 'music',
    local: 'pathMusic',
    title: 'guideStepMusic',
    tab: 'guideTabMusic',
    pins: [
      {
        title: 'guideMusic1',
        text: 'guideMusic1Text',
        box: [574, 213, 519, 44],
        badge: [1176, 199],
        tip: [1, 0.5],
      },
      {
        title: 'guideMusic2',
        text: 'guideMusic2Text',
        box: [574, 260, 519, 157],
        badge: [1176, 327],
        tip: [1, 0.35],
      },
      {
        title: 'guideMusic3',
        text: 'guideMusic3Text',
        box: [574, 646, 519, 48],
        badge: [1176, 654],
        tip: [1, 0.5],
      },
      {
        title: 'guideMusic4',
        text: 'guideMusic4Text',
        box: [346, 213, 191, 232],
        badge: [252, 344],
        tip: [0, 0.5],
      },
    ],
  },
  {
    image: 'mobile',
    local: 'pathMobile',
    title: 'guideStepMobile',
    tab: 'guideTabMobile',
    pins: [
      {
        title: 'guideMobile1',
        text: 'guideMobile1Text',
        box: [22, 18, 945, 80],
        badge: [782, 180],
        tip: [0.63, 1],
      },
      {
        title: 'guideMobile2',
        text: 'guideMobile2Text',
        box: [32, 132, 542, 184],
        badge: [679, 309],
        tip: [1, 0.52],
      },
      {
        title: 'guideMobile3',
        text: 'guideMobile3Text',
        box: [1268, 18, 151, 80],
        badge: [1228, 191],
        tip: [0.73, 1],
      },
      {
        title: 'guideMobile4',
        text: 'guideMobile4Text',
        box: [604, 733, 823, 154],
        badge: [851, 635],
        tip: [0.46, 0],
      },
    ],
  },
  {
    image: 'export',
    local: 'pathExport',
    title: 'guideStepExport',
    tab: 'guideTabExport',
    pins: [
      {
        title: 'guideExport1',
        text: 'guideExport1Text',
        box: [1115, 204, 292, 238],
        badge: [1024, 286],
        tip: [0, 0.5],
      },
      {
        title: 'guideExport2',
        text: 'guideExport2Text',
        box: [1115, 482, 292, 94],
        localizedBoxes: { en: [1115, 482, 292, 127] },
        badge: [1024, 485],
        tip: [0, 0.5],
      },
      {
        title: 'guideExport3',
        text: 'guideExport3Text',
        box: [1115, 647, 292, 84],
        localizedBoxes: { en: [1115, 680, 292, 84] },
        badge: [1024, 671],
        tip: [0, 0.5],
      },
      {
        title: 'guideExport4',
        text: 'guideExport4Text',
        box: [1115, 731, 292, 99],
        localizedBoxes: { en: [1115, 764, 292, 99] },
        badge: [1024, 800],
        tip: [0, 0.5],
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

function Illustration({ step, language, focus, reset, zoom }: {
  step: GuideStep; language: Language; focus?: Pin; reset: () => void; zoom: (pin: Pin) => void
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
              {!focus && <g className="guide-pin" filter="url(#guide-glow)" onClick={() => zoom(step.pins[i])}>
                <circle cx={cx} cy={cy} r="24" fill="#007abc" stroke="white" strokeWidth="2" />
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
  const zoom = (pin: Pin) => {
    setFocus(pin === focus ? undefined : pin)
    body.current?.scrollTo(0, 0)
  }
  const close = () => useStudioStore.getState().updateUI({ guideOpen: false })
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useLayoutEffect(() => {
    setFocus(undefined)
    body.current?.scrollTo(0, 0)
    dialog.current?.querySelector('.guide-tabs [aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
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
        <p className="guide-location">
          <b>{t('guideLocal')}</b> {t(step.local)}
          <small>{t('guideOrigin')}</small>
        </p>
        <Illustration key={language + step.image} step={step} language={language} focus={focus} reset={reset} zoom={zoom} />
        <ol className="guide-notes">
          {step.pins.map((pin, i) => (
            <li key={pin.title}>
              <b className="guide-note-number" aria-hidden="true">
                {i + 1}
              </b>
              <div>
                <h4>
                  <button aria-pressed={pin === focus} title={t(pin === focus ? 'guideOverview' : 'guideDetail')}
                    onClick={() => zoom(pin)}>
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
