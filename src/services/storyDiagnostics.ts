/**
 * Runtime diagnostics for Phase 2 pose/camera acceptance.
 *
 * SceneManager registers a snapshot provider; the public recast API exposes
 * `storyProbe()` so browser acceptance can compare the camera actually used
 * for the authored shot, key bone / halo world transforms and slot activation
 * without reaching into private engine fields.
 */
export interface StoryNodeProbe {
  name: string
  /** Name of the direct parent object (empty for unnamed roots/scene children). */
  parent?: string
  position: number[]
  quaternion: number[]
  scale: number[]
  matrix: number[]
  visible: boolean
}

export interface StoryCameraProbe {
  /** 'story': authored recast camera sample; 'other': native cut-in camera; 'free': orbit/studio. */
  mode: 'story' | 'other' | 'free'
  /** Director / stage time at which this camera was sampled. */
  time: number
  position: number[]
  quaternion: number[]
  fov: number
  near: number
  far: number
  viewOffset: {
    enabled: boolean
    offsetX: number
    offsetY: number
    fullWidth: number
    fullHeight: number
  } | null
}

export interface StorySlotProbe {
  id: number
  role?: string
  actor?: string
  clip?: string
  status?: string
  active?: boolean
  group?: StoryNodeProbe
  actorRoot?: StoryNodeProbe
  /** World transforms of Bip001, Bip001 Pelvis and Bip001 Head when present. */
  bones: StoryNodeProbe[]
  /** World transforms of the actor's halo nodes (first 8). */
  halos: StoryNodeProbe[]
  /** Sampled director clip time reported by the retarget engine, if loaded. */
  poseTime?: number
}

export interface StoryProbeSnapshot {
  poseTime: number
  timeline: {
    time: number
    playing: boolean
    speed: number
    loop: boolean
    seekRevision: number
  }
  camera: StoryCameraProbe | null
  cameraCutFrames: number[]
  stageFrame: number | null
  slots: StorySlotProbe[]
}

type Provider = () => StoryProbeSnapshot
let provider: Provider | undefined

/** Returns a cleanup that only clears the provider when it is still the same one. */
export function registerStoryProbe(next: Provider) {
  provider = next
  return () => {
    if (provider === next) provider = undefined
  }
}

export function readStoryProbe(): StoryProbeSnapshot | null {
  return provider ? provider() : null
}
