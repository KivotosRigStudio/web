import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { isStoryRoute, openStudioMode } from './components/StudioModes'
import editorStyles from './index.css?inline'
import { GuideModal } from './components/GuideModal'
import { ExportModal } from './components/ExportModal'
import { TopBar } from './components/TopBar'
import { Viewport3D } from './components/Viewport3D'
import { LeftDrawer } from './components/LeftDrawer'
import { RightInspector } from './components/RightInspector'
import { TimelineDock } from './components/TimelineDock'
import { singlePanelQuery, useStudioStore, useText } from './store/useStudioStore'
import { loadWikiCatalog } from './services/wikiCatalog'
import { jpActorURL } from './services/jpActors'
import { preloadModel } from './services/modelCache'
import { firstExShot, loadExShot } from './engine/ExCamera'
import { exDonorForMotion, jpStudent } from './engine/jpRoster'
import { hasExLayers, loadExLayers } from './engine/ExEffects'

const StoryApp = lazy(() => import('./story/StoryApp'))

export function App() {
  const t = useText()
  const [hash,setHash] = useState(location.hash)
  const theme=useStudioStore(s=>s.theme)
  const language=useStudioStore(s=>s.language)
  useLayoutEffect(()=>{
    document.documentElement.lang=language
    document.documentElement.dataset.theme=theme
  },[theme,language])
  // The phone keyboard can shrink the visual viewport while the layout viewport stays tall.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const root = document.documentElement
    const fit = () => {
      const keyboard = viewport.scale === 1 && innerHeight - viewport.height > 100
      root.toggleAttribute('data-keyboard', keyboard)
      if (keyboard) {
        root.style.setProperty('--keyboard-top', viewport.offsetTop + 'px')
        root.style.setProperty('--keyboard-height', viewport.height + 'px')
      }
    }
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    return () => {
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
      root.removeAttribute('data-keyboard')
    }
  }, [])
  const story = isStoryRoute()
  const hasSlot = useStudioStore(s=>s.slots.length>0)
  useLayoutEffect(() => {
    if (!import.meta.env.LOCAL_PLAYER) return
    const change = () => {
      if (isStoryRoute()) useStudioStore.getState().setTimeline({ playing: false })
      setHash(location.hash)
    }
    window.addEventListener('hashchange',change)
    return () => window.removeEventListener('hashchange',change)
  }, [])
  useLayoutEffect(() => {
    if (import.meta.env.LOCAL_PLAYER && !story) openStudioMode(hash)
  }, [hash,story])
  if (story) return <Suspense fallback={<p>{t('loadingScene')}</p>}><StoryApp integrated/></Suspense>
  return <><style>{editorStyles}</style>{hasSlot && <Editor/>}</>
}

function Editor() {
  const ui = useStudioStore((s) => s.ui)
  useEffect(() => {
    let live = true
    const query = new URLSearchParams(location.hash && import.meta.env.LOCAL_PLAYER ? '' : window.location.search)
    if (import.meta.env.LOCAL_PLAYER && !query.has('recast') && (query.has('jp') || query.has('ex'))) {
      const source=query.get('jp') ?? query.get('ex')!
      const donor=jpStudent(source) ?? exDonorForMotion(source)
      const clip=query.get('clip')?.toLowerCase()
      const shot=donor?.cutins.find(c=>c.shot && (!clip || c.source.toLowerCase()===clip ||
        c.source.toLowerCase().endsWith('_'+clip+'_cutin')))?.shot
      if (shot) {
        query.set('recast','ex/'+shot.id)
        if (query.has('actor'))query.set('role.main',query.get('actor')!)
      } else {
        const s = useStudioStore.getState()
        s.updateUI({left:'recast',recastBrowse:'ex'})
        s.updateSlot(s.slots[0].id,{jpStartup:'failed'})
      }
      query.delete('jp')
      query.delete('ex')
    }
    const motion = query.get('ex')
    const actor = query.get('actor') || motion
    const preset = motion && firstExShot(motion)
    const state = useStudioStore.getState()
    const jp = jpStudent(query.get('jp') ?? undefined)
    const controller = new AbortController()
    let stopWatching: (() => void) | undefined
    if (query.get('library') === 'recast') state.updateUI({ left: 'recast', leftOpen: true, recastBrowse: 'performances' })
    if (query.has('recast')) {
      const id=query.get('recast')!
      const recastBrowse=id.startsWith('scene/')?'performances':id.startsWith('ex/')?'ex':id.startsWith('furniture/')?'furniture':
        /^(group|combo)\//.test(id)?'groups':'model'
      state.updateUI({ left: 'recast', recastBrowse })
      const slot = state.slots[0]
      state.updateSlot(slot.id, { jpStartup: 'loading' })
      void import('./services/recast').then(({ openRecast }) => openRecast(query, controller.signal))
        .catch(() => {
          if (!controller.signal.aborted && useStudioStore.getState().slots[0]?.jpStartup === 'loading')
            state.updateSlot(slot.id, { jpStartup: 'failed' })
        })
    } else if (jp) {
      const slot = state.slots[0]
      const requested = (actor ?? jp.studio).normalize('NFKC')
      const cast = state.models.find((m) => m.id.normalize('NFKC') === requested)?.id ?? slot.actor
      state.updateSlot(slot.id, { actor: cast, motion: jp.studio, jpStartup: 'loading' })
      state.updateUI({ left: 'jpLibrary' })
      for (const url of new Set([jpActorURL(cast, jp.id), jpActorURL(jp.studio, jp.id)])) {
        if (url) void preloadModel(url)
      }
      stopWatching = useStudioStore.subscribe((s) => {
        const current = s.slots.find(item => item.id === slot.id)
        if (current?.jpStartup === 'loading' && s.activeId === slot.id) return
        stopWatching?.()
        if (!current?.jpEx) controller.abort()
        if (current?.jpStartup === 'loading') state.updateSlot(slot.id, { jpStartup: undefined })
      })
      const clip = query.get('clip')?.toLowerCase()
      const sequence = query.get('sequence')?.toLowerCase()
      const cut = jp.cutins.find((phase) => {
        const source = phase.source.toLowerCase()
        return phase.shot && (!clip || source === clip || source.endsWith(`_${clip}_cutin`))
      })
      const battle = sequence ? jp.battles.find((phase) => {
        const source = phase.source.toLowerCase()
        return source === sequence || source.endsWith(`_${sequence}`)
      }) : undefined
      void (cut && (!sequence || battle)
        ? import('./services/jpEx').then(({ selectJpEx }) =>
          selectJpEx(slot.id, jp, cut, controller.signal, battle))
        : Promise.reject(new Error('jpExLoadFailed')))
        .catch(() => {
          if (!controller.signal.aborted) state.updateSlot(slot.id, { jpStartup: 'failed' })
        })
    } else if (motion && actor && preset && state.models.some((model) => model.id === actor)) {
      const slot = state.slots[0]
      state.updateSlot(slot.id, {
        actor,
        motion,
        clip: preset.clip,
        weapon: { ...slot.weapon, source: 'motionB' },
      })
      state.setExport({ aspect: '16:9' })
      const current = () => {
        const selected = useStudioStore.getState().slots.find((s) => s.id === slot.id)
        return live && selected?.motion === motion && selected.clip === preset.clip
      }
      void loadExShot(preset.shot)
        .then(async () => {
          if (!current()) return
          const sequence = query.get('sequence')
          const battle = sequence && /^(?:skill|Exs(?:_?\d+)?)$/.test(sequence) ? sequence : undefined
          state.updateSlot(slot.id, { exCamera: preset.shot.id, ...(battle && { exBattle: battle }) })
          if (hasExLayers(preset.shot.id)) {
            await loadExLayers(preset.shot.id)
            if (
              current() &&
              useStudioStore.getState().slots.find((s) => s.id === slot.id)?.exCamera === preset.shot.id
            )
              state.updateSlot(slot.id, { exEffects: preset.shot.id })
          }
        })
        .catch(() => {
          /* The clip picker offers a retry if a package fails to load. */
        })
    }
    const breakpoint = window.matchMedia(singlePanelQuery)
    const onBreakpoint = () => {
      const { ui, updateUI } = useStudioStore.getState()
      if (!breakpoint.matches) updateUI({ leftOpen: true, rightOpen: true })
      else if (ui.leftOpen && ui.rightOpen) updateUI(ui.right === 'export' ? { leftOpen: false } : { rightOpen: false })
    }
    breakpoint.addEventListener('change', onBreakpoint)
    if (state.wiki === 'connecting') void loadWikiCatalog().then(({ models, status }) => {
      if (live) useStudioStore.getState().setCatalog(models, status)
    })
    return () => {
      stopWatching?.()
      controller.abort()
      live = false
      breakpoint.removeEventListener('change', onBreakpoint)
    }
  }, [])
  return (
    <main className="workspace" data-integrated={!!import.meta.env.LOCAL_PLAYER} data-left={ui.leftOpen} data-right={ui.rightOpen}>
      <Viewport3D />
      <TopBar />
      <LeftDrawer />
      <RightInspector />
      <TimelineDock />
      <ExportModal />
      <GuideModal />
    </main>
  )
}
