import { audioAsset } from '../services/webRuntime'
/**
 * Browser-side BGM transport for a single timeline's TimeLineBGMController cues.
 *
 * It samples StoryBgm.bgmStateAt() against a wall clock and drives one
 * HTMLAudioElement (or an injected AudioLike for tests). The source position
 * follows bgmSourceTimeAt(), so manual/file loops wrap at the r98 timing table
 * bounds. It is a single-track transport: it does not implement the crossfade
 * overlap of `transition` seconds or multiple voice/SE channels (Phase 6
 * remaining work). Callers own the director clock: `play(from)` / `pause()` /
 * `seek(t)`.
 */
import {
  bgmSourceTimeAt, bgmStateAt,
  type BgmConfig, type BgmCue, type BgmCueState,
} from './StoryBgm'

export interface BgmAudioLike {
  src: string
  currentTime: number
  volume: number
  readonly paused: boolean
  play(): Promise<void> | void
  pause(): void
}

export interface StoryBgmPlayerDeps {
  createAudio?: () => BgmAudioLike
  now?: () => number
  schedule?: (callback: () => void) => number
  cancel?: (id: number) => void
  baseUrl?: (path: string) => string
}

const defaultAudio = (): BgmAudioLike => new Audio() as unknown as BgmAudioLike
const defaultSchedule = (callback: () => void) => requestAnimationFrame(callback)
const defaultCancel = (id: number) => cancelAnimationFrame(id)

export class StoryBgmPlayer {
  private readonly configs: Readonly<Record<string, BgmConfig>>
  private readonly cues: readonly BgmCue[]
  private readonly audio: BgmAudioLike
  private readonly now: () => number
  private readonly schedule: (callback: () => void) => number
  private readonly cancel: (id: number) => void
  private readonly baseUrl: (path: string) => string
  private rafId: number | null = null
  private startWall = 0
  private startTime = 0
  private loadedKey = ''
  private lastError: unknown
  playing = false

  constructor(configs: Readonly<Record<string, BgmConfig>>, cues: readonly BgmCue[], deps: StoryBgmPlayerDeps = {}) {
    this.configs = configs
    this.cues = [...cues].sort((a, b) => a.start - b.start)
    this.audio = (deps.createAudio ?? defaultAudio)()
    this.now = deps.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
    this.schedule = deps.schedule ?? defaultSchedule
    this.cancel = deps.cancel ?? defaultCancel
    this.baseUrl = deps.baseUrl ?? ((path) => audioAsset(path.replace(/^\/+/, '')))
  }

  get time() {
    return this.playing ? this.startTime + (this.now() - this.startWall) / 1000 : this.startTime
  }
  get currentSrc() { return this.audio.src }
  get isPaused() { return this.audio.paused }
  get error() { return this.lastError }
  get duration() { return 0 }
  get transportTime() { return this.time }

  state(): BgmCueState {
    return bgmStateAt(this.cues, this.configs, this.time)
  }

  play(from = this.startTime) {
    this.startTime = Math.max(0, from)
    this.startWall = this.now()
    this.playing = true
    if (this.rafId === null) this.rafId = this.schedule(this.tick)
    this.update()
  }

  pause() {
    if (this.playing) this.startTime = this.time
    this.playing = false
    this.audio.pause()
    if (this.rafId !== null) {
      this.cancel(this.rafId)
      this.rafId = null
    }
  }

  seek(time: number) {
    this.startTime = Math.max(0, time)
    this.startWall = this.now()
    this.update()
  }

  private tick = () => {
    this.rafId = null
    if (!this.playing) return
    this.update()
    this.rafId = this.schedule(this.tick)
  }

  /** Reconcile the audio element with the state at `time`. Exposed for tests. */
  update() {
    const time = this.time
    const state = bgmStateAt(this.cues, this.configs, time)
    if (state.action === 'play' && state.config && state.cue) {
      const key = String(state.bgmId) + '|' + state.config.path
      if (this.loadedKey !== key) {
        this.loadedKey = key
        this.audio.pause()
        this.audio.src = this.baseUrl(state.config.path)
        this.audio.currentTime = 0
      }
      this.audio.volume = Math.min(1, Math.max(0, state.volume))
      const source = bgmSourceTimeAt(state.cue, state.config, time)
      const expected = source.sourceTime
      if (Number.isFinite(expected) && Math.abs(this.audio.currentTime - expected) > 0.25) {
        this.audio.currentTime = expected
      }
      if (!this.playing) this.audio.pause()
      else if (this.audio.paused) {
        try {
          const result = this.audio.play()
          if (result && typeof result.catch === 'function') result.catch((error: unknown) => { this.lastError = error })
        } catch (error) { this.lastError = error }
      }
      return state
    }
    // none / keep / mute / missing: no playable track at this time.
    this.audio.pause()
    if (state.action === 'mute') this.audio.volume = 0
    return state
  }

  dispose() {
    this.pause()
    this.audio.pause()
    this.loadedKey = ''
  }
}
