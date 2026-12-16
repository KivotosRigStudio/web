import { Clapperboard, Play, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { exDonors, exDonorForMotion, jpLabel, type JpPhase, type JpStudent } from '../engine/jpRoster'
import { modelLabel, normalizeSearch } from '../services/catalogSearch'
import type { CatalogModel } from '../services/wikiCatalog'
import type { Language } from '../i18n'
import { useActiveSlot, useStudioStore, useText } from '../store/useStudioStore'
import { Portrait, SelectBox, Toggle, useModelLabel } from './shared'

export function exPickerRoster(models: readonly CatalogModel[], lang: Language) {
  const byName = new Map(models.map((model) => [model.id.normalize('NFKC'), model]))
  return exDonors.map((donor) => {
    const model = byName.get(donor.studio.normalize('NFKC')) ?? byName.get(donor.en.normalize('NFKC'))
    const name = model && donor.en !== 'Hoshino (Armed)' ? modelLabel(model, lang) : jpLabel(donor, lang)
    const search = normalizeSearch([name, donor.zh, donor.ja, donor.en, donor.studio, model?.search].join(' '))
    return { donor, name, search }
  })
}

export function JpExLibrary() {
  const t = useText()
  const slot = useActiveSlot()
  const lang = useStudioStore((s) => s.language)
  const label = useModelLabel()
  const models = useStudioStore((s) => s.models)
  const [selected, setSelected] = useState<string>()
  const [cut, setCut] = useState('')
  const [battleChoice, setBattleChoice] = useState<string>()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'ready' | 'busy' | 'failed'>('ready')
  const request = useRef<AbortController | null>(null)
  const student = exDonorForMotion(slot.motion, selected ?? slot.jpEx)
  const phases = student?.cutins ?? []
  const phase = phases.find((item) => item.name === (cut || slot.clip)) ?? phases[0]
  const phaseLabel = (item: (typeof phases)[number]) =>
    t('cutinPhase') + ' ' + (phases.indexOf(item) + 1) + ' · ' + item.duration.toFixed(2) + ' s'
  const battles = student?.battles ?? []
  const battle = battles.find((item) => item.name === (battleChoice ?? slot.exBattle))
  const battleLabel = (item: JpPhase) =>
    t('skillPhase') + ' ' + (battles.indexOf(item) + 1) + ' · ' + item.duration.toFixed(2) + ' s'
  const roster = useMemo(() => exPickerRoster(models, lang), [lang, models])
  const terms = normalizeSearch(query).split(' ').filter(Boolean)
  const matches = roster.filter((entry) => terms.every((term) => entry.search.includes(term)))
  useEffect(() => {
    setSelected(undefined)
    setCut('')
    setBattleChoice(undefined)
    setStatus('ready')
    return () => request.current?.abort()
  }, [slot.id, slot.motion, slot.jpEx, slot.clipSelectionRevision, slot.externalClips])

  const busy = status === 'busy' || slot.jpStartup === 'loading'
  function chooseBattle(next?: JpPhase) {
    setBattleChoice(next?.name ?? '')
    // Update a loaded cut-in in place; for a pending choice, Play loads both phases together.
    if (student && phase && slot.jpEx === student.id && slot.clip === phase.name) {
      useStudioStore.getState().updateSlot(slot.id, { exBattle: next?.name })
    }
  }
  async function play(donor: JpStudent, item: JpPhase, next?: JpPhase) {
    if (slot.jpStartup) useStudioStore.getState().updateSlot(slot.id, { jpStartup: undefined })
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setSelected(donor.id)
    setCut(item.name)
    setBattleChoice(next?.name ?? '')
    setStatus('busy')
    try {
      const { selectJpEx } = await import('../services/jpEx')
      await selectJpEx(slot.id, donor, item, controller.signal, next)
      if (!controller.signal.aborted) setStatus('ready')
    } catch {
      if (!controller.signal.aborted) setStatus('failed')
    }
  }
  function cancel() {
    if (slot.jpStartup === 'loading') useStudioStore.getState().updateSlot(slot.id, { jpStartup: undefined })
    request.current?.abort()
    setSelected(undefined)
    setCut('')
    setBattleChoice(undefined)
    setStatus('ready')
  }

  const donorName = roster.find((entry) => entry.donor.id === student?.id)?.name ?? label(slot.motion)
  return (
    <section className="inspector-scroll jp-library">
      <div className="ex-player">
        <div className="donor-identity">
          <Portrait id={student?.studio ?? slot.motion} />
          <div>
            <small>{t('jpExStudent')}</small>
            <strong>{donorName}</strong>
          </div>
        </div>
        {phase && student ? (
          <>
            <label className="ex-phase">
              {t('jpExMotion')}
              <SelectBox value={phase.name} displayLabel={phaseLabel(phase)} title={phase.source}
                onChange={(event) => setCut(event.target.value)} disabled={busy}>
                {phases.map((item) => (
                  <option key={item.name} value={item.name} title={item.source}>{phaseLabel(item)}</option>
                ))}
              </SelectBox>
            </label>
            {battles.length > 0 && (
              <Toggle label={t('exSequence')} checked={!!battle} disabled={busy}
                onChange={() => chooseBattle(battle ? undefined : battles[0])} />
            )}
            {battle && battles.length > 1 && (
              <label className="ex-phase">
                {t('skillPhase')}
                <SelectBox value={battle.name} displayLabel={battleLabel(battle)} disabled={busy}
                  aria-label={t('exBattlePhase')}
                  onChange={(event) => chooseBattle(battles.find((item) => item.name === event.target.value))}>
                  {battles.map((item) => (
                    <option key={item.name} value={item.name}>{battleLabel(item)}</option>
                  ))}
                </SelectBox>
              </label>
            )}
            <small className="ex-shot-time">
              <Clapperboard size={13} />
              {battle
                ? `${t('cutinPhase')} → ${t('skillPhase')} · ${(phase.duration + battle.duration).toFixed(2)} s`
                : `${t('exCamera')} · ${phase.shot.duration.toFixed(2)} s`}
            </small>
            <div className="ex-play-actions">
              <button className="primary" disabled={busy} onClick={() => void play(student, phase, battle)}>
                <Play size={13} />{t(busy ? 'loadingClips' : 'jpPlay')}
              </button>
              {busy && <button className="quiet-button" onClick={cancel}>{t('cancel')}</button>}
            </div>
            {(status === 'failed' || slot.jpStartup === 'failed') && <small role="alert">{t('jpExLoadFailed')}</small>}
          </>
        ) : <p>{t('jpNoCutin')}</p>}
      </div>
      <h3 className="work-heading">{t('exDonors')}<span className="counter">{matches.length}</span></h3>
      <label className="search-field">
        <Search size={14} />
        <input type="search" aria-label={t('exSearch')} placeholder={t('exSearch')} value={query}
          onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="ex-donors">
        {matches.map(({ donor, name }) => (
          <button key={donor.id} className="donor-identity" aria-pressed={donor.id === student?.id}
            title={name + ' · ' + t('jpPlay')}
            onClick={() => donor === student && phase
              ? void play(donor, phase, battle)
              : void play(donor, donor.cutins[0], battle && donor.battles[0])}>
            <Portrait id={donor.studio} /><span>{name}</span>
          </button>
        ))}
        {!matches.length && <p className="empty-state">{t('noModels')}</p>}
      </div>
    </section>
  )
}
