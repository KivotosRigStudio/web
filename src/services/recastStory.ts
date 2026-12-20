import { storyAudioParts, type RecastTrack } from '../engine/RecastTrack'
import { shoulderTake } from '../engine/StoryPreview'
import { useStudioStore as store } from '../store/useStudioStore'
import { loadRecastCatalog, readRecastBackground, readRecastCamera, recastAssetURL, type RecastAction, type RecastScene } from './recastCatalog'
import type { PlayOptions } from './recastStage'

export function storySource(action: RecastAction, scenes: readonly RecastScene[]) {
  if (!action.stage) return
  const scene = scenes.find(s => s.id === action.stage)
  const role = scene?.roles.find(r => r.key === action.rig)
  const parts = role?.parts.filter(p => p.action === action.id && !p.hold)
  if (action.kind !== 'story' || scene?.kind !== 'story' || !scene.background || !scene.camera ||
      !role || !parts?.length) throw Error('invalid_story_source')
  return { scene, role, parts }
}

/** A manual lineup may be the two sides of one authored story shot.
 * Require a common edit, even when the roles are supplied in reverse order.
 * A mixed lineup has no single Director clock. */
export function sharedStorySource(actions: RecastAction[], scenes: readonly RecastScene[]) {
  if (!actions.length || !actions[0].stage || new Set(actions.map(a => a.rig)).size !== actions.length ||
      actions.some(a => a.stage !== actions[0].stage)) return
  const sources = actions.map(a => storySource(a, scenes)!)
  const source = sources[0]
  const matches = sources.every(s => s.parts.length === source.parts.length && s.parts.every((p, i) => {
    const q = source.parts[i]
    return Math.abs(p.at - q.at) < 1e-5 && Math.abs(p.offset - q.offset) < 1e-5 &&
      Math.abs(p.span - q.span) < 1e-5 && Math.abs(p.speed - q.speed) < 1e-5
  }))
  if (matches) return { source, roles: sources.map(s => s.role) }
}

/** The live performance owns the set. Reuse it across cuts of the same
 * Director, without caching a second copy once the performance is closed. */
export async function readStage(scene: RecastScene, options: PlayOptions, signal: AbortSignal,
  source?: ReturnType<typeof storySource>): Promise<Pick<RecastTrack, 'camera' | 'background' | 'storyClip' | 'storySource' | 'audio'>> {
  const set = source?.scene ?? scene
  if (!set.camera && !set.background && !set.audio) return {}
  const old = store.getState().slots.find(s => s.recast?.background)?.recast
  const reuse = old && (old.storyClip?.stage ?? old.scene) === set.id ? old.background : undefined
  const original = options.camera === 'original'
  const [background, camera] = await Promise.all([
    options.background === false ? undefined : reuse ?? readRecastBackground(set, signal),
    options.camera === false || (source && options.background === false && !original)
      ? undefined : readRecastCamera(set, signal, original),
  ])
  signal.throwIfAborted()
  const storyClip = source ? {
    stage: set.id, parts: source.parts, fps: set.camera!.fps, follow: !!camera && !original,
  } : undefined
  const alternate = !!set.camera?.original || set.roles.some(r => r.parts.some(p => p.action === shoulderTake))
  const audio = set.audio ? { url: recastAssetURL(set.audio).href, parts: storyAudioParts(storyClip, set.duration) } : undefined
  if (!set.camera && !set.background) return { audio }
  return { camera, background, storyClip, audio,
    storySource: { scene: set.id, alternate, hasBackground: !!set.background } }
}

/** Change the lens or scenery without reconstructing the cast, restarting
 * the timeline, or discarding edited slot transforms. A newer play owns
 * a different source object even when the user picked the same scene. */
let viewRequest: AbortController | undefined
export async function setStoryView(options: Pick<PlayOptions, 'camera' | 'background' | 'signal'>) {
  const state = store.getState()
  const track = state.slots.find(s => s.id === state.activeId)?.recast
  const source = track?.storySource
  if (!track || !source) throw Error('no_recast_story')
  options.signal?.throwIfAborted()
  viewRequest?.abort()
  const control = new AbortController()
  viewRequest = control
  const signal = options.signal ? AbortSignal.any([options.signal, control.signal]) : control.signal
  try {
    const scene = (await loadRecastCatalog()).scenes.find(s => s.id === source.scene)
    signal.throwIfAborted()
    if (!scene) throw Error('invalid_story_source')
    const raw = options.camera === 'original'
    const [camera, background] = await Promise.all([
      options.camera === undefined ? track.camera : !options.camera ? undefined
        : track.camera && !!track.camera.original === raw ? track.camera : readRecastCamera(scene, signal, raw),
      options.background === undefined ? track.background : !options.background ? undefined
        : track.background ?? readRecastBackground(scene, signal),
    ])
    signal.throwIfAborted()
    const current = store.getState()
    const seats = current.slots.filter(s => s.recast?.storySource === source)
    if (!seats.length || seats[0].recast?.camera !== track.camera ||
        current.camera.revision !== state.camera.revision)
      throw new DOMException('Scene changed', 'AbortError')
    const orbitFrom = !camera ? track.camera ?? track.orbitFrom : undefined
    const storyClip = track.storyClip && { ...track.storyClip,
      follow: seats.length === 1 && !!(camera ?? orbitFrom) && !(camera ?? orbitFrom)?.original }
    store.setState({
      slots: current.slots.map(s => s.recast?.storySource === source
        ? { ...s, recast: { ...s.recast, camera, background, storyClip, orbitFrom } } : s),
      camera: { preset: camera ? 'fitCrop' : seats.length === 1 ? 'front' : 'group',
        revision: current.camera.revision + 1 },
      timeline: { ...current.timeline, seekRevision: current.timeline.seekRevision + 1 },
      ...(options.background && {
        stage: { ...current.stage, background: 'studio' },
        exportSettings: { ...current.exportSettings, background: 'stage' },
      }),
    })
  } finally {
    if (viewRequest === control) viewRequest = undefined
  }
}
