import { AnimationClip, type Interpolant, type KeyframeTrack } from 'three'

type FactoryTrack = KeyframeTrack & {
  createInterpolant: (this: FactoryTrack, buffer?: Interpolant['resultBuffer'] | null) => Interpolant
}
const cache = new WeakMap<AnimationClip, AnimationClip>()

// A repeated timestamp has an incoming and an outgoing sample. The segment on the
// left must still see the first value/tangent, the segment on the right the last.
// Reordering keys, dropping one value or nudging the time smears a step or changes
// a Hermite tangent. Split the evaluator, not the authored data or pose.
function splitCoincidentKeys(source: KeyframeTrack): KeyframeTrack {
  const track = source as FactoryTrack, t = track.times
  const starts: number[] = [], ends: number[] = []
  for (let i = 1; i < t.length; ++i) {
    if (t[i] < t[i-1]) return source // do not invent an order for a non-monotone track
    if (t[i] !== t[i-1]) continue
    ends.push(i)
    while (i+1 < t.length && t[i+1] === t[i]) ++i
    starts.push(i)
  }
  if (!starts.length || !Number.isInteger(track.getValueSize())) return source
  starts.unshift(0); ends.push(t.length)
  const stride = track.getValueSize()
  const parts = starts.map((first,i) => {
    const p: FactoryTrack = Object.create(track)
    // A cubic GLTF key stores three vectors; getValueSize includes all of them.
    p.times = t.slice(first, ends[i]); p.values = track.values.slice(first*stride, ends[i]*stride)
    return p
  })
  const out = track.clone() as FactoryTrack
  // Only the sampling copy changes. GLTFLoader's native cubic quaternion spline
  // and normalization still own the interpolation of each nonzero interval.
  out.createInterpolant = function(buffer) {
    const native = parts.map(p => track.createInterpolant.call(p,buffer))
    const proxy: Interpolant = Object.create(native[0])
    proxy.resultBuffer = native[0].resultBuffer
    proxy.evaluate = function(at) {
      let lo = 0, hi = starts.length
      while (lo+1 < hi) {
        const mid = (lo+hi)>>>1
        if (t[starts[mid]] <= at) lo = mid
        else hi = mid
      }
      const ip = native[lo]
      ip.resultBuffer = this.resultBuffer; ip.settings = this.settings
      return ip.evaluate(at)
    }
    return proxy
  }
  return out
}

export function absoluteSampleClip(clip: AnimationClip) {
  const saved = cache.get(clip)
  if (saved) return saved
  const tracks = clip.tracks.map(splitCoincidentKeys)
  const result = tracks.some((t,i) => t !== clip.tracks[i])
    ? new AnimationClip(clip.name, clip.duration, tracks, clip.blendMode) : clip
  cache.set(clip,result)
  return result
}
