/**
 * Pure BGM configuration helpers for Phase 6 (plan.md).
 *
 * Data comes from bgm_map / bgm_cue / story_bgm in the JP r98 index (see
 * src/data/storyBgm.json and tools/build_phase6_bgm_fixture.py). This module
 * does not play audio; it answers "which cue owns director time t", what the
 * effective volume is, where the manual loop region starts/ends and the
 * source-time/cycle for a cue's elapsed time. The AudioContext/export mixer
 * (browser) can consume these values later.
 *
 * Timing model follows the r6 report's fields (BGMBGMController / PlayBothTeam):
 * - bgm_id 0 keeps the current music (no state change).
 * - bgm_id 999 is the mute cue (volume 0, Mute.ogg).
 * - manual loop region = [max(0, loop_start - transition + 1/60), loop_end>0 ? loop_end : duration]
 *   (values are precomputed in bgm_map.scheduled_begin/scheduled_end).
 * - source 10000 does not loop (sourceLoop=false); other non-manual ids loop over [0,duration].
 * - transition/offset are reported; the actual crossfade overlap is the audio
 *   engine's job (out of scope here; see P6.3 caveats).
 */
import bgmData from '../data/storyBgm.json' with { type: 'json' }

export interface BgmConfig {
  id: number
  name: string
  path: string
  duration: number
  volume: number
  loopStart: number
  loopEnd: number
  transition: number
  offsetSeconds: number
  manualLoop: boolean
  sourceLoop: boolean
  scheduledBegin: number | null
  scheduledEnd: number | null
  timingNote: string | null
}

export interface BgmCue {
  start: number
  stop?: number
  bgmId: number
  volume?: number
  clipId?: number
  name?: string
  path?: string
  muted?: boolean
  fadeIn?: number
}

export interface LoopRegion {
  begin: number
  end: number
  manual: boolean
}

export interface BgmCueState {
  cue?: BgmCue
  config?: BgmConfig
  bgmId: number | null
  action: 'none' | 'keep' | 'play' | 'mute' | 'missing'
  volume: number
  loopRegion: LoopRegion | null
  transition: number
  offsetSeconds: number
  timingNote?: string | null
}

export interface BgmSourceTime {
  sourceTime: number
  cycle: number
  ended: boolean
  inLoop: boolean
}

export function bgmConfigsFrom(data: unknown): Record<string, BgmConfig> {
  return (data as { configs?: Record<string, BgmConfig> })?.configs ?? {}
}

/** Cues sorted by start time (ties keep input order). */
export function sortBgmCues<T extends { start: number }>(cues: readonly T[]): T[] {
  return cues
    .map((cue, index) => ({ cue, index }))
    .sort((a, b) => a.cue.start - b.cue.start || a.index - b.index)
    .map((item) => item.cue)
}

/**
 * The cue that owns director time `time`: the last cue whose start has been
 * reached. A cue's clip stop does not end the music (the game keeps playing
 * after a TimeLineBGMController clip stops); the next cue replaces it.
 */
export function bgmCueAt<T extends { start: number }>(cues: readonly T[], time: number): T | undefined {
  let found: T | undefined
  for (const cue of cues) {
    if (cue.start <= time + 1e-6) found = cue
    else if (cue.start > time + 1e-6) break
  }
  return found
}

export function loopRegion(config: BgmConfig): LoopRegion | null {
  if (config.manualLoop) {
    const begin = config.scheduledBegin ?? Math.max(0, config.loopStart - config.transition + 1 / 60)
    const end = config.scheduledEnd ?? (config.loopEnd > 0 ? config.loopEnd : config.duration)
    if (!(end > begin)) return null
    return { begin, end, manual: true }
  }
  if (config.sourceLoop && config.duration > 0) return { begin: 0, end: config.duration, manual: false }
  return null
}

/**
 * State at director time `time` for a cue list. `undefined` config for a
 * non-zero id yields action 'missing' (no silent substitution).
 */
export function bgmStateAt(
  cues: readonly BgmCue[],
  configs: Readonly<Record<string, BgmConfig>>,
  time: number,
): BgmCueState {
  const cue = bgmCueAt(cues, time)
  if (!cue) {
    return { bgmId: null, action: 'none', volume: 1, loopRegion: null, transition: 0, offsetSeconds: 0 }
  }
  if (cue.bgmId === 0) {
    return { cue, bgmId: 0, action: 'keep', volume: 1, loopRegion: null, transition: 0, offsetSeconds: 0 }
  }
  const config = configs[String(cue.bgmId)]
  if (!config) {
    return { cue, bgmId: cue.bgmId, action: 'missing', volume: 0, loopRegion: null, transition: 0, offsetSeconds: 0 }
  }
  const mute = cue.bgmId === 999 || (cue.volume !== undefined && cue.volume === 0 && config.volume === 0)
  const volume = cue.volume !== undefined ? cue.volume : config.volume
  return {
    cue,
    config,
    bgmId: cue.bgmId,
    action: mute ? 'mute' : 'play',
    volume: mute ? 0 : volume,
    loopRegion: loopRegion(config),
    transition: config.transition,
    offsetSeconds: config.offsetSeconds,
    timingNote: config.timingNote,
  }
}

/** Cues that become current in the forward interval (from, to] (director seconds). */
export function bgmCuesCrossed(cues: readonly BgmCue[], from: number, to: number): BgmCue[] {
  const sorted = sortBgmCues(cues)
  return sorted.filter((cue) => cue.start > from + 1e-6 && cue.start <= to + 1e-6)
}

/**
 * Source-file playback position for a cue's elapsed director time.
 * A manual loop starts repeating once the first pass passes `region.end`.
 * For cues that never loop, position clamps at duration and `ended` is true.
 */
export function bgmSourceTimeAt(cue: { start: number }, config: BgmConfig, time: number): BgmSourceTime {
  const elapsed = time - cue.start
  if (elapsed < 0) return { sourceTime: 0, cycle: 0, ended: false, inLoop: false }
  const head = config.offsetSeconds + elapsed
  const region = loopRegion(config)
  if (!region) {
    return { sourceTime: Math.min(head, config.duration), cycle: 0, ended: head >= config.duration, inLoop: false }
  }
  if (head < region.end) {
    return { sourceTime: head, cycle: 0, ended: false, inLoop: region.manual ? head >= region.begin : true }
  }
  const span = region.end - region.begin
  const cycle = 1 + Math.floor((head - region.end) / span)
  const sourceTime = region.begin + ((head - region.end) % span)
  return { sourceTime, cycle, ended: false, inLoop: true }
}

export interface StoryBgmData {
  configs: Record<string, BgmConfig>
  timelineCues: Record<string, BgmCue[]>
  storyCues: Record<string, { line: number; bgmId: number; volume: number; action: string; choiceGroup?: number }[]>
}

export function storyBgmData(): StoryBgmData {
  return bgmData as unknown as StoryBgmData
}
