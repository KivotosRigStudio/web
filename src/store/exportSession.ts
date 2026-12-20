import { create } from 'zustand'
import type { SceneManager } from '../engine/SceneManager'
import { exportClip, type CaptureScene, type CaptureInput } from '../engine/GifExporter'
import { clipTiming, exportFps, type ExportFormat, type ExportProgress } from '../engine/exportSpec'
import { donorsReady, useStudioStore } from './useStudioStore'
import { customMusicCues, outputLevel, useMixer } from './audioSettings'

type Result = Omit<Awaited<ReturnType<typeof exportClip>>, 'blob'> & { url: string; bytes: number }
type DonorError = 'haloFailed' | 'propFailed'
export type ExportJob = { format: ExportFormat } & (
  | { status: 'busy'; progress: ExportProgress }
  | { status: 'done'; result: Result }
  | { status: 'error'; message: 'webmUnavailable' | 'mp4Unavailable' | 'stageUnavailable' | 'exportFailed' | DonorError }
)
export const useExportSession = create<{ job: ExportJob | null }>(() => ({ job: null }))
let scene: SceneManager | null = null
let active: AbortController | undefined
export function exportDonorError(s: ReturnType<typeof useStudioStore.getState>): DonorError | undefined {
  for (const slot of s.slots) {
    const runtime = s.runtime[slot.id]
    if (slot.halo.source === 'donorC' && (!slot.halo.donor || runtime?.haloDonorError)) return 'haloFailed'
    if (slot.weapon.source === 'donorC' && (!slot.weapon.donor || runtime?.donorError)) return 'propFailed'
  }
}
export function exportReady(s: ReturnType<typeof useStudioStore.getState>) {
  return (
    s.timeline.duration > 0 &&
    s.timeline.trimEnd > s.timeline.trimStart &&
    !exportDonorError(s) &&
    s.slots.every((slot) => (!slot.exCamera || s.runtime[slot.id]?.faceTextures?.donorStatus !== 'loading') &&
      donorsReady(slot, s.runtime[slot.id]) && s.runtime[slot.id]?.status === 'ready' &&
      s.runtime[slot.id]?.headStatus !== 'loading' && (!slot.headActor || s.runtime[slot.id]?.headStatus === 'ready')) &&
    s.props.every((prop) => !prop.visible || prop.status === 'ready')
  )
}

export function bindExportScene(value: SceneManager | null) {
  if (!value) closeExport()
  scene = value
}
export function closeExport() {
  const { job } = useExportSession.getState()
  if (job?.status === 'done') URL.revokeObjectURL(job.result.url)
  const controller = active
  active = undefined
  controller?.abort()
  useExportSession.setState({ job: null })
}
export async function startExport(format: ExportFormat, cinema?:{scene:CaptureScene;input:CaptureInput}) {
  if (active || useExportSession.getState().job) return
  const s = useStudioStore.getState()
  const donorError = exportDonorError(s)
  if (donorError) {
    useExportSession.setState({ job: { status: 'error', format, message: donorError } })
    return
  }
  const controller = new AbortController()
  active = controller
  const progress = (p: ExportProgress) => {
    if (!controller.signal.aborted)
      useExportSession.setState({ job: { status: 'busy', format, progress: p } })
  }
  try {
    const timing = clipTiming(cinema?.input.timeline??s.timeline, exportFps(format, cinema?.input.settings.fps??s.exportSettings.fps), format)
    const total = format==='still'?1:timing.frames
    progress({ phase: 'capturing', current: 0, total, percent: 0 })
    const source=cinema?.scene??scene
    if (!source) throw Error('stageUnavailable')
    const materials = !cinema && scene?.pendingMaterials
    if (materials) await materials
    controller.signal.throwIfAborted()
    const mixer=useMixer.getState()
    const original=s.slots[0]?.recast?.audio
    const sound=(format==='mp4'||format==='webm')&&s.exportSettings.audio!==false&&outputLevel(mixer)>0
    const { blob, ...spec } = await exportClip(
      source,
      format,
      cinema?.input??{
        stage: s.stage,
        timeline: s.timeline,
        theme: s.theme,
        settings: s.exportSettings,
        viewport: s.viewport,
        springs: s.slots.some((slot) => slot.rig.spring.enabled),
        stillTime:s.timeline.time,
        audio: sound && original && !mixer.custom ? {...original,gain:outputLevel(mixer)*mixer.bgm}:undefined,
        extraAudio:sound?customMusicCues(timing.start,timing.duration,s.timeline.speed,mixer):undefined,
        nativeSound:sound?scene?.exportNativeSounds?.():undefined,
      },
      controller.signal,
      progress,
    )
    controller.signal.throwIfAborted()
    useExportSession.setState({
      job: { status: 'done', format, result: { ...spec, bytes: blob.size, url: URL.createObjectURL(blob) } },
    })
  } catch (error) {
    const reason = error instanceof Error && error.message
    if (!controller.signal.aborted)
      useExportSession.setState({
        job: {
          format,
          status: 'error',
          message:
            reason === 'webmUnavailable' || reason === 'mp4Unavailable' || reason === 'stageUnavailable'
              ? reason
              : 'exportFailed',
        },
      })
  } finally {
    if (active === controller) active = undefined
  }
}
