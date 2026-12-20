import { BookOpen, Download, ExternalLink, Moon, Plus, SlidersHorizontal, Sun, X } from 'lucide-react'
import { languages, type Language } from '../i18n'
import { screenOrder, seatLabel } from './recast/positions'
import { useLabels } from './recast/labels'
import { freeSlotId, useStudioStore, useText } from '../store/useStudioStore'
import { IconButton, SelectBox, useModelLabel } from './shared'
import { StudioModes } from './StudioModes'

const langLabels: Record<Language, string> = { zh: '中', ja: '日', ko: '한', en: 'EN' }
const fullNames = { zh: '简体中文', ja: '日本語', ko: '한국어', en: 'English' }
export function LanguagePicker() {
  const t = useText()
  const language = useStudioStore(s => s.language)
  const actions = useStudioStore.getState()
  return <>
    <div className="languages" aria-label={t('language')}>
      {languages.map((lang) => (
        <button
          key={lang}
          lang={lang}
          title={fullNames[lang]}
          aria-label={fullNames[lang]}
          aria-pressed={language === lang}
          onClick={() => actions.setLanguage(lang)}
        >
          {langLabels[lang]}
        </button>
      ))}
    </div>
    <SelectBox
      className="mobile-lang-select"
      aria-label={t('language')}
      value={language}
      displayLabel={langLabels[language]}
      onChange={(event) => actions.setLanguage(event.target.value as Language)}
    >
      {languages.map(lang => (
        <option key={lang} value={lang} lang={lang}>{fullNames[lang]}</option>
      ))}
    </SelectBox>
  </>
}

export function TopBar() {
  const t = useText(),
    ui = useStudioStore((s) => s.ui),
    setUI = useStudioStore((s) => s.updateUI)
  const wiki = useStudioStore((s) => s.wiki),
    count = useStudioStore((s) => s.models.length)
  const theme = useStudioStore((s) => s.theme)
  const exporting = ui.rightOpen && ui.right === 'export'
  const embedded = typeof window !== 'undefined' && window.self !== window.top
  const actions = useStudioStore.getState()
  const label = useModelLabel()
  const slots = useStudioStore((s) => s.slots)
  const activeId = useStudioStore((s) => s.activeId)
  const canAdd = useStudioStore(freeSlotId) !== undefined
  const scene = slots[0]?.recast?.scene
  const ordered = scene && slots.every(slot => slot.recast?.scene === scene)
    ? screenOrder(scene, slots, slot => slot.recast!.role) : slots
  const active = slots.find(slot => slot.id === activeId)!
  const local = import.meta.env.LOCAL_PLAYER
  const l = useLabels()
  const wikiLabel = t(wiki === 'live' ? 'wikiLive' : wiki === 'offline' ? 'snapshot' : 'connecting')
  return (
    <header className="topbar glass" data-integrated={!!import.meta.env.LOCAL_PLAYER}>
      <div className="topbar-brand">
        <div className="brand">
          <img src={import.meta.env.BASE_URL + 'halo.svg'} alt="" />
          <h1>
            KIVOTOS <b>RIG</b>
            <small>STUDIO</small>
          </h1>
        </div>
        <span className={'wiki-badge ' + wiki} title={wikiLabel}>
          <i />
          <span>{wikiLabel}</span>
          <b>{count}</b>
        </span>
      </div>
      {import.meta.env.LOCAL_PLAYER && <StudioModes/>}
      <div className="slot-controls" role="group" aria-label={t('activeSlot')}>
        <SelectBox className="active-slot-select" aria-label={t('activeSlot')} value={activeId}
          title={t('slot')+' '+activeId+' · '+label(active.actor)}
          displayLabel={activeId+' · '+label(active.actor)}
          onChange={event => actions.focusSlot(Number(event.target.value))}>
          {ordered.map((slot,index) => (
            <option key={slot.id} value={slot.id}>
              {t('slot')} {slot.id} · {slots.length>1&&seatLabel(slot,index,l)+' · '}{label(slot.actor)}
            </option>
          ))}
        </SelectBox>
        <IconButton label={t('addSlot')} disabled={!canAdd} onClick={actions.addSlot}>
          <Plus size={15} />
        </IconButton>
        {slots.length > 1 && (
          <IconButton label={t('removeSlot')} onClick={() => actions.removeSlot(activeId)}>
            <X size={14} />
          </IconButton>
        )}
      </div>
      <div className="topbar-actions">
        <button
          className="guide-trigger"
          aria-label={t('guide')}
          title={t('guide') + ' (?)'}
          aria-keyshortcuts="?"
          aria-haspopup="dialog"
          onClick={() => setUI({ guideOpen: true })}
        >
          <BookOpen size={16} />
          <span>{t('guide')}</span>
        </button>
        <LanguagePicker/>
        <IconButton label={t(theme === 'light' ? 'dark' : 'light')} onClick={actions.toggleTheme}>
          {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
        </IconButton>
        {embedded && (
          <a className="icon-button window-link" href={window.location.href} target="_blank"
            rel="noopener noreferrer" title={t('openWindow')} aria-label={t('openWindow')}>
            <ExternalLink size={16} />
          </a>
        )}
        {local && <IconButton
          className="mobile-inspector"
          label={t(ui.rightOpen && !exporting ? 'showLibrary' : 'showInspector')}
          aria-pressed={ui.rightOpen && !exporting}
          onClick={() => setUI(ui.rightOpen && !exporting
            ? { leftOpen: true } : { rightOpen: true, right: ui.right === 'export' ? 'adjust' : ui.right })}
        >
          <SlidersHorizontal size={18} />
        </IconButton>}
        <button
          className="primary export-button"
          aria-pressed={exporting}
          aria-label={t('export')}
          aria-expanded={exporting}
          title={exporting ? t('collapse') + ' · ' + t('export') : t('export')}
          onClick={() => setUI({ rightOpen: !exporting, right: 'export' })}
        >
          <Download size={16} />
          <span>{t('export')}</span>
        </button>
      </div>
    </header>
  )
}
