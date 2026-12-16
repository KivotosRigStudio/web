import { AnimationClip, InterpolateDiscrete, Quaternion, type KeyframeTrack } from 'three'

type MotionWindow = { name: string; inPoint: number; duration: number; body?: 'Bip003'; sequence?: AnimationClip }
const windows = new WeakMap<object, MotionWindow>()

export function registerCafeWindow(file: File, window: MotionWindow) {
  windows.set(file, window)
}

export function cafeBodyFor(source: string | File | ArrayBuffer) {
  return typeof source === 'string' ? undefined : windows.get(source)?.body
}

// GLTFLoader binds tracks by sanitized node name; keep those bindings in sync.
export function cafeBodyName(name: string, body: 'Bip003') {
  return name.replace(/^Bip00[13](?=$|[_. ])/i, (match) =>
    match.toLowerCase() === body.toLowerCase() ? 'Bip001' : body)
}

// Official motion assets contain full clips. Unity starts them at an in-point and can cut
// them short, while our exported furniture track already starts at t=0 for that same slice.
export function cafeWindowFor(source: string | File, clips: readonly AnimationClip[]) {
  const window = typeof source === 'string' ? undefined : windows.get(source)
  if (window?.sequence) return window.sequence
  const clip = window && clips.find((c) => c.name === window.name)
  if (!window || !clip) return undefined
  return sliceCafeMotion(clip, window.inPoint, window.duration)
}

export function sliceCafeMotion(clip: AnimationClip, start: number, duration: number) {
  if (start < 1e-5 && Math.abs(clip.duration - duration) < 1e-4) return clip
  const end = start + duration
  const tracks = clip.tracks.map((track) => {
    // Café GLBs use baked linear curves, plus occasional discrete keys. Preserve interior
    // timestamps and evaluate exact boundaries, including quaternion interpolation.
    const times = [start, ...Array.from(track.times).filter((t) => t > start && t < end), end]
    const sampler = (track as KeyframeTrack & { createInterpolant(): { evaluate(t: number): ArrayLike<number> } }).createInterpolant()
    const values = times.flatMap((time) => Array.from(sampler.evaluate(time)))
    const Ctor = track.constructor as typeof KeyframeTrack
    return new Ctor(track.name, times.map((t) => t - start), values,
      track.getInterpolation() === InterpolateDiscrete ? InterpolateDiscrete : undefined)
  })
  return new AnimationClip(clip.name, duration, tracks, clip.blendMode)
}

// Bake successive clips for one partner into the same clock as the selected actor.
// Overlapping segments crossfade. A gap holds the preceding pose.
export function joinCafeMotions(name: string, duration: number, parts: {
  clip: AnimationClip; at: number; inPoint: number; duration: number
}[]) {
  const channels = new Map<string, { at: number; end: number; track: KeyframeTrack }[]>()
  for (const part of parts) {
    for (const track of sliceCafeMotion(part.clip, part.inPoint, part.duration).tracks) {
      const channel = channels.get(track.name) ?? []
      channel.push({ at: part.at, end: part.at + part.duration, track })
      channels.set(track.name, channel)
    }
  }
  const tracks: KeyframeTrack[] = []
  for (const [binding, channel] of channels) {
    const template = channel[0].track
    const times = new Set([0, Math.fround(duration)])
    const samples = channel.map(({ at, end, track }) => {
      for (const t of track.times) times.add(Math.fround(at + t))
      const sampler = (track as KeyframeTrack & { createInterpolant(): { evaluate(t: number): ArrayLike<number> } }).createInterpolant()
      return { at, end, sampler }
    })
    const keys = [...times].sort((a, b) => a - b)
    const values: number[] = []
    let index = 0
    for (const t of keys) {
      while (index + 1 < samples.length && Math.fround(samples[index + 1].at) <= t) index++
      const current = samples[index]
      const pose = Array.from(current.sampler.evaluate(t - current.at))
      const previous = samples[index - 1]
      if (previous && t < previous.end && previous.end > current.at) {
        const weight = Math.max(0, Math.min(1, (t - current.at) / (previous.end - current.at)))
        const prior = previous.sampler.evaluate(t - previous.at)
        if (template.ValueTypeName === 'quaternion') Quaternion.slerpFlat(pose, 0, Array.from(prior), 0, pose, 0, weight)
        else for (let k = 0; k < pose.length; k++) pose[k] = prior[k] + (pose[k] - prior[k]) * weight
      }
      values.push(...pose)
    }
    const Ctor = template.constructor as typeof KeyframeTrack
    tracks.push(new Ctor(binding, keys, values, template.getInterpolation()))
  }
  return new AnimationClip(name, duration, tracks)
}
