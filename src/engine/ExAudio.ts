import audio from '../data/exAudio.json' with { type: 'json' }
import type { Slot } from '../store/useStudioStore'
import type { SoundTrack, NativeSoundKey } from './NativeSoundPlayer'
import { exAudioURL, musicGain, nativePlaybackRate } from './NativeStageSound'
import { jpStudents } from './jpRoster'

export interface ExAudioOptions {
  voice: 'original' | 'target' | 'off'
  take: 1 | 2 | 3
  sfx: boolean
  music: 'Normal' | 'Slow' | 'Fast' | 'off'
  muted: boolean
}
export const defaultExAudio: ExAudioOptions = { voice: 'original', take: 1, sfx: true, music: 'Normal', muted: false }
interface Sound {
  file: string
  seconds: number
  volume?: number
  fade?: number
}
interface Shot {
  sfx: (Sound & {at: number})[]
  music?: Record<string, Sound & {at: number}>
  at?: number
  form?: number
  voice?: string
  basis?: string
}
const table = audio as unknown as {
  shots: Record<string, Shot>
  targets: Record<string, string>
  voices: Record<string, Sound[]>
}

export function exAudioPlan(slot: Slot, duration: number) {
  const scene = slot.recast?.scene
  const id = scene?.startsWith('ex/') ? scene.slice(3) : slot.exCamera
  const info = id ? table.shots[id] : undefined
  if (!info) return
  const options = slot.exAudio ?? defaultExAudio
  const events: NativeSoundKey[] = []
  const add = (s: Sound, at: number, kind:'bgm'|'voice'|'sfx'='sfx') => {
    if (at >= duration || options.muted) return
    events.push([at, s.file, s.volume ?? 1, 1, Math.min(duration, at+s.seconds), { seconds: s.seconds, fade:s.fade, kind }])
  }
  if (options.sfx) for (const s of info.sfx) add(s, s.at)
  const bgm = info.music?.[options.music]
  if (bgm) add(bgm, bgm.at,'bgm')
  const actor = slot.actor.normalize('NFKC')
  const matches = jpStudents.filter(a => a.studio.normalize('NFKC') === actor || 'jp-actor:' + a.id === actor)
  const target = matches.length === 1 && info.form ? table.targets[matches[0].id+'/'+info.form] : undefined
  const voice = options.voice === 'original' ? info.voice : options.voice === 'target' ? target : undefined
  const line = voice && table.voices[voice]?.[options.take - 1]
  if (line && info.at !== undefined) add(line, info.at,'voice')
  const track: SoundTrack | undefined = events.length
    ? ['ex/'+id, duration, events.sort((a,b)=>a[0]-b[0])] : undefined
  return { track, voice, target, original:info.voice, basis:info.basis, music:!!info.music, sfx:info.sfx.length }
}

/** A seek repositions an existing voice. Only the presentation clock may start it. */
export class ExAudioPlayer {
  private track?: SoundTrack
  private items: { element: HTMLAudioElement; key: NativeSoundKey; running: boolean }[] = []
  private revision = -1

  reset() {
    for (const { element } of this.items) {
      element.pause()
      element.removeAttribute('src')
      element.load()
    }
    this.items = []
    this.track = undefined
  }

  sync(track: SoundTrack | undefined, time: number, revision: number, playing: boolean, speed: number, wrapped: boolean) {
    if (track !== this.track) {
      this.reset()
      this.track = track
      for (const key of track?.[2] ?? []) {
        const element = new Audio(exAudioURL(key[1]))
        element.preload = 'auto'
        element.preservesPitch = false
        this.items.push({element,key,running:false})
      }
    }
    const seek = this.revision !== revision || wrapped
    this.revision = revision
    for (const item of this.items) {
      const {element,key} = item
      const [at,,volume,pitch,until,media] = key
      if (!playing || time < at || time >= (until ?? Infinity)) {
        if (item.running) element.pause()
        item.running = false
        continue
      }
      const age = (time - at) * pitch
      const rate = nativePlaybackRate(speed, pitch)
      const level = volume * (media?.fade === undefined ? 1 : musicGain(age,media.fade))
      if (element.volume !== level) element.volume = level
      if (element.playbackRate !== rate) element.playbackRate = rate
      if (!item.running || seek || (element.readyState >= 2 && Math.abs(age - element.currentTime) > .08))
        element.currentTime = age
      if (!item.running || element.ended && seek) {
        item.running = true
        void element.play().catch(err => {
          if (err.name !== 'AbortError' && this.track === track) console.warn('EX audio',key[1],err)
        })
      }
    }
  }
}
