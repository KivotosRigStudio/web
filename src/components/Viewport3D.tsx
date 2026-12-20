import { Ban, FolderOpen, Hand, LoaderCircle, MousePointer2, Move, RefreshCw, Rotate3D, Scaling, Scan } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { droppedFiles, parseFurnitureFiles, mountFurniture } from '../services/furniturePack'
import { jointCombos } from '../data/jointCombos'
import { jointErrorMessage, jointSlug, loadJoint } from '../services/jointLoader'
import type { MessageKey } from '../i18n'
import { viewportBootIssue, type ViewportBootIssue } from '../services/viewportBoot'
import type { SceneManager } from '../engine/SceneManager'
import { useActiveSlot, useStudioStore, useText } from '../store/useStudioStore'
import { CropOverlay } from './CropOverlay'
import { bindExportScene } from '../store/exportSession'
import { cameraPresets, IconButton, useModelLabel } from './shared'

import { sceneInfo } from './recast/sceneLabels'
import { actionLabel } from './recast/motionLabels'
import { activeClipName } from '../store/activeClip'
import { exShot } from '../engine/ExSequence'

const gizmoTools = [
  { mode: 'off', key: 'Escape', icon: Ban },
  { mode: 'move', key: 'W', icon: Move },
  { mode: 'rotate', key: 'E', icon: Rotate3D },
  { mode: 'scale', key: 'R', icon: Scaling },
] as const

export function gizmoShortcut(event: KeyboardEvent) {
  const tool = gizmoTools.find((item) => item.key.toLowerCase() === event.key.toLowerCase())
  if (!tool || event.defaultPrevented || event.repeat || event.isComposing ||
    event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
    (event.target instanceof HTMLElement &&
      (event.target.isContentEditable || event.target.closest('input, textarea, select, dialog, [role="textbox"]'))) ||
    document.querySelector('dialog[open]')) return
  const { ui, updateUI } = useStudioStore.getState()
  if (tool.mode === 'off' && ui.gizmo === 'off') return
  event.preventDefault()
  updateUI({ gizmo: tool.mode === ui.gizmo ? 'off' : tool.mode })
}

function ViewportToolbar() {
  const t = useText()
  const camera = useStudioStore((s) => s.camera.preset)
  const quickPickup = useStudioStore(s => s.ui.left === 'characters' && s.slots.length === 1 && !s.props.length)
  const gizmo = useStudioStore((s) => s.ui.gizmo)
  const showGizmo = useStudioStore((s) => s.slots.length > 1 || s.props.length > 0 || s.ui.gizmo !== 'off')
  const { setCamera, updateUI } = useStudioStore.getState()
  useEffect(() => {
    window.addEventListener('keydown', gizmoShortcut)
    return () => window.removeEventListener('keydown', gizmoShortcut)
  }, [])
  return (
    <div className="viewport-toolbar glass">
      <div role="group" aria-label={t('camera')}>
        {cameraPresets.map(({ key, icon: Icon }) => (
          <IconButton key={key} label={t('camera') + ' · ' + t(key)}
            aria-pressed={camera === key} onClick={() => setCamera(key)}>
            <Icon size={15} />
          </IconButton>
        ))}
        {quickPickup && <IconButton label={t('mousePickup')}
          onClick={() => updateUI({ left: 'recast', leftOpen: true, recastBrowse: 'formation', gizmo: 'off' })}>
          <Hand size={15} />
        </IconButton>}
      </div>
      {showGizmo && <div role="group" aria-label={t('gizmo')}>
        {gizmoTools.map(({ mode, key, icon: Icon }) => (
          <IconButton key={mode} label={t('gizmo') + ' · ' + t(mode) + ' (' + key + ')'}
            aria-keyshortcuts={key} aria-pressed={gizmo === mode} onClick={() => updateUI({ gizmo: mode })}>
            <Icon size={15} />
          </IconButton>
        ))}
      </div>}
    </div>
  )
}

export function Viewport3D() {
  const t = useText(),
    safe = useRef<HTMLDivElement>(null),
    host = useRef<HTMLDivElement>(null),
    manager = useRef<SceneManager | null>(null),
    file = useRef<HTMLInputElement>(null)
  const [bootIssue, setBootIssue] = useState<ViewportBootIssue | null>(null),
    [mount, setMount] = useState(0),
    [dropError, setDropError] = useState<MessageKey | null>(null)
  const slot = useActiveSlot(),
    runtime = useStudioStore((s) => s.runtime[s.activeId]),
    label = useModelLabel()
  const shot = slot.exCamera && exShot(slot, runtime?.clips.find((c) => c.name === slot.clip)?.duration)
  const exTab = useStudioStore((s) => s.ui.left === 'jpLibrary')
  const authored = useStudioStore(s => !s.camera.recastFocus && s.slots.some(item =>
    !!item.recast?.camera || !!item.recast?.orbitFrom || (!!item.recast?.scene.startsWith('ex/') && !!item.exCamera)))
  const framed = exTab || authored || !!(shot && slot.exCamera === shot.id)
  const viewfinder = useStudioStore(
    (s) => s.exportSettings.showViewfinder || (s.ui.rightOpen && s.ui.right === 'export' &&
      (!framed || (s.exportSettings.aspect !== '16:9' && s.exportSettings.aspect !== 'free'))),
  )
  const bg = useStudioStore((s) =>
      s.ui.rightOpen && s.ui.right === 'export' && s.exportSettings.background !== 'stage'
        ? s.exportSettings.background
        : s.stage.background,
    ),
    leftOpen = useStudioStore((s) => s.ui.leftOpen),
    rightOpen = useStudioStore((s) => s.ui.rightOpen),
    open = useStudioStore((s) => s.openLocal)
  useLayoutEffect(() => {
    const canvas = host.current!,
      area = safe.current!
    const measure = () => {
      const full = canvas.getBoundingClientRect(),
        rect = framed ? full : area.getBoundingClientRect()
      if (!full.width || !full.height || !rect.width || !rect.height) return
      useStudioStore.setState({
        viewport: {
          width: full.width,
          height: full.height,
          dpr: useStudioStore.getState().viewport.dpr,
          safe: { x: rect.x - full.x, y: rect.y - full.y, width: rect.width, height: rect.height },
        },
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    observer.observe(area)
    return () => observer.disconnect()
  }, [leftOpen, rightOpen, framed])
  useEffect(() => {
    let active = true, moduleLoaded = false
    void import('../engine/SceneManager')
      .then(({ SceneManager }) => {
        if (!active || !host.current) return
        moduleLoaded = true
        manager.current = new SceneManager(host.current, !!import.meta.env.LOCAL_PLAYER)
        bindExportScene(manager.current)
        setBootIssue(null)
      })
      .catch((error: unknown) => {
        if (active) setBootIssue(viewportBootIssue(moduleLoaded, error))
      })
    return () => {
      active = false
      bindExportScene(null)
      manager.current?.dispose()
      if (import.meta.env.LOCAL_PLAYER) manager.current?.renderer.forceContextLoss()
      manager.current = null
    }
  }, [mount])
  const failed = !!bootIssue || runtime?.status === 'error',
    loading = !failed && runtime?.status !== 'ready'
  const phase = useStudioStore(activeClipName)
  const showingExCamera = shot && slot.exCamera === shot.id && phase === slot.clip
  const multiple = useStudioStore((s) => s.slots.length > 1)
  const lang = useStudioStore(s => s.language)
  const scene = slot.recast?.scene
  const furniture = useStudioStore(s => s.props.find(p => p.id === slot.recast?.ownedProp)?.name)
  const source = slot.motion.startsWith('local:motion:') && scene ? slot.recast?.originalActor : slot.motion
  const localized = import.meta.env.LOCAL_PLAYER && phase && (scene || !slot.externalClips?.some(c=>c.name===phase))
    ? scene?.startsWith('furniture/') ? furniture ?? t('furnitureScenes')
      : scene?.startsWith('ex/') ? t(phase===slot.exBattle ? 'skillPhase' : 'cutinPhase')
      : sceneInfo.get(scene ?? '')?.title[lang] ?? actionLabel(phase,lang)
    : phase
  const clipCaption = [source && slot.actor !== source && t('motion') + ' ' + label(source), localized]
    .filter(Boolean).join(' · ') || t('clips')
  const showPoster = (failed || loading) && slot.actor === 'Hina (Dress)' && slot.actor === slot.motion
  const retry = () => {
    if (bootIssue === 'viewportModuleError') {
      // Browsers may cache a rejected ES module; a new document gets a new module map.
      window.location.reload()
    } else if (bootIssue) {
      setBootIssue(null)
      setMount((n) => n + 1)
    } else manager.current?.retry(slot.id)
  }
  const percent = runtime?.total ? Math.min(100, Math.round((100 * runtime.received) / runtime.total)) : null
  return (
    <>
      <div className={framed ? 'stage-surface cutin-preview' : 'stage-surface'}>
        <div className="stage-frame">
          <div
            className={'canvas-host bg-' + bg}
            ref={host}
            aria-label={t('viewport')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const state = useStudioStore.getState()
              setDropError(null)
              void droppedFiles(e.dataTransfer)
                .then(async (files) => {
                  if (!files.length) return
                  const isJoint =
                    files.some((f) => /\.joint\.br$/i.test(f.name)) ||
                    (state.ui.left === 'joint' && files.every((f) => /\.glb$/i.test(f.name)))
                  if (isJoint) {
                    const bySlug = new Map(files.map((f) => [jointSlug(f.name), f]))
                    const combo =
                      jointCombos.find(
                        (c) =>
                          !c.native &&
                          c.id === state.joint.comboId &&
                          c.members.some((m) => bySlug.has(jointSlug(m.model))),
                      ) ??
                      jointCombos.find((c) => !c.native && c.members.every((m) => bySlug.has(jointSlug(m.model))))
                    if (!combo) {
                      setDropError('jointFailed')
                      state.updateUI({ left: 'joint', leftOpen: true })
                      return
                    }
                    await loadJoint(combo, bySlug).catch((error) => setDropError(jointErrorMessage(error)))
                  } else if (state.ui.left === 'props' || files.length > 1 || /\.zip$/i.test(files[0].name)) {
                    mountFurniture(await parseFurnitureFiles(files), state.activeId)
                  } else if (/\.glb$/i.test(files[0].name)) open(files[0])
                })
                .catch(() => setDropError('packError'))
            }}
          />
          {viewfinder && <CropOverlay />}
        </div>
      </div>
      <input
        hidden
        ref={file}
        type="file"
        accept=".glb,model/gltf-binary"
        onChange={(e) => {
          const item = e.target.files?.[0]
          if (item) open(item)
          e.target.value = ''
        }}
      />
      <div className="stage-overlay" ref={safe}>
        <div className="registration tl" />
        <div className="registration tr" />
        <div className="registration bl" />
        <div className="registration br" />
        {!failed && runtime?.status === 'ready' && !runtime.targetNames.length ? (
          <div className="actor-rig-notice" role="status">{t('noTargetRig')}</div>
        ) : (
          <div className="viewport-label">
            <Scan size={14} />
            {t(showPoster ? 'reference' : 'viewport')}
          </div>
        )}
        {!viewfinder && !framed && <ViewportToolbar />}
        {showPoster && (
          <img
            className="stage-poster"
            src={import.meta.env.BASE_URL + 'hina-dress-preview.webp'}
            alt={label(slot.actor)}
          />
        )}
        {dropError && (
          <div className="load-state" role="alert">
            <button onClick={() => setDropError(null)}>{t(dropError)}</button>
          </div>
        )}
        {(failed || loading) && (
          <div className={'load-state' + (showPoster ? ' with-poster' : '')} role="status">
            {failed ? (
              <>
                <span>{t(bootIssue ?? 'modelError')}</span>
                <div>
                  <button onClick={retry}>
                    <RefreshCw size={13} />
                    {t('retry')}
                  </button>
                  {!bootIssue && (
                    <button onClick={() => file.current?.click()}>
                      <FolderOpen size={14} />
                      {t('openGlb')}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <LoaderCircle size={15} className="spin" />
                {t(percent === 100 ? 'preparing' : 'loading')}
                <code>
                  {percent !== null
                    ? percent + '%'
                    : runtime?.received
                      ? (runtime.received / 1048576).toFixed(1) + ' MiB'
                      : '…'}
                </code>
              </>
            )}
          </div>
        )}
        {!viewfinder && (
          <div className="stage-caption">
            <div className="actor-caption">
              <i />
              <strong>{label(slot.actor)}</strong>
              {multiple && <b className="slot-tag">{t('slot')} {slot.id}</b>}
            </div>
            <button className="clip-caption" title={[t('clips'),clipCaption,phase && phase!==localized ? phase : ''].filter(Boolean).join(' · ')}
              onClick={() => {
                const {ui,updateUI}=useStudioStore.getState()
                if (import.meta.env.LOCAL_PLAYER && ui.left !== 'characters') {
                  updateUI({ leftOpen: true, clipBrowser:ui.left==='recast' ? 1 : undefined })
                  return
                }
                updateUI({ leftOpen: true, left: 'characters', clipsOpen: true })
                requestAnimationFrame(() => document.getElementById('clip-heading')?.focus())
              }}>{clipCaption}</button>
          </div>
        )}
        {!viewfinder && (
          <div className="view-tools">
            {showingExCamera ? <span>{t('exCamera')}</span> : <>
              <span className="pointer-hint"><MousePointer2 size={12} />{t('orbitHint')}</span>
              <span className="touch-hint"><Hand size={12} />{t('touchOrbitHint')}</span>
            </>}
          </div>
        )}
      </div>
    </>
  )
}
