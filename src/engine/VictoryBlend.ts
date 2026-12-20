import {
  AnimationClip, PropertyBinding, Quaternion, type Interpolant, type KeyframeTrack, type Object3D,
} from 'three'
import { absoluteSampleClip } from './ClipKeyTimes'
import type { RecastPart } from './RecastTrack'

export const victoryStart = 0, victoryMixIn = 2.5, victoryMixOut = 3, victoryEnd = 8
const clamp = (n: number, max: number) => Math.min(max, Math.max(n, 0))

/** The same zero-tangent fade-out is present in all 20 source tracks. Incoming
 * is Auto (no serialized keys); take the complement, so the sum stays at one. */
export function victoryWeight(time: number) {
  const f = clamp((time - victoryMixIn) / (victoryMixOut - victoryMixIn), 1)
  return f * f * (3 - 2 * f)
}

function phaseTime(clip: AnimationClip, requested: number, repeat: boolean) {
  return repeat && clip.duration > 0
    ? Math.max(0, requested) % clip.duration
    : clamp(requested, clip.duration)
}

export type VictoryPose = { clip: AnimationClip; root: Object3D }
type Buffer = Interpolant['resultBuffer']
type NativeTrack = KeyframeTrack & {
  createInterpolant(buffer?: Buffer): Interpolant
}
const factory = (track: KeyframeTrack) => track as NativeTrack

function bindValue(roots: readonly Object3D[], track: KeyframeTrack, width: number) {
  const {nodeName, propertyName, objectName, propertyIndex} = PropertyBinding.parseTrackName(track.name)
  for (const root of roots) {
    const node = PropertyBinding.findNode(root, nodeName) as Object3D | null
    if (!node || objectName) continue
    if (propertyName === 'quaternion' && width === 4) return node.quaternion.toArray()
    if (width === 3 && (propertyName === 'position' || propertyName === 'scale'))
      return node[propertyName].toArray()
    if (propertyName === 'morphTargetInfluences' && 'morphTargetInfluences' in node) {
      const weights = node.morphTargetInfluences as ArrayLike<number> | undefined
      if (weights && weights.length === width && propertyIndex === undefined) return Array.from(weights)
    }
  }
}

/** Evaluate the two real tracks at independent local times instead of baking
 * 60 Hz samples or inserting new key times. This retains stepped, linear and
 * cubic glTF source keys and makes runtime playback, a reverse scrub and export
 * all evaluate the same pose. Missing sparse tracks blend against their bind
 * values, not a guessed neutral quaternion or the preceding frame. */
export function victoryClip(start: VictoryPose, end: VictoryPose, repeatEnd: boolean) {
  const a = absoluteSampleClip(start.clip), b = absoluteSampleClip(end.clip)
  const left = new Map(a.tracks.map(t => [t.name,t]))
  const right = new Map(b.tracks.map(t => [t.name,t]))
  if (left.size !== a.tracks.length || right.size !== b.tracks.length || !left.size || !right.size)
    throw Error('invalid_victory_tracks')
  const tracks = [...new Set([...left.keys(),...right.keys()])].flatMap(name => {
    const x = left.get(name), y = right.get(name), template = (x ?? y)!
    const sampleA = x && factory(x).createInterpolant()
    const sampleB = y && factory(y).createInterpolant()
    const width = (sampleA ?? sampleB)!.valueSize
    if (x && y && (x.ValueTypeName !== y.ValueTypeName || sampleA!.valueSize !== sampleB!.valueSize))
      throw Error('invalid_victory_channel:' + name)
    const bindA = sampleA ? undefined : bindValue([start.root,end.root], template, width)
    const bindB = sampleB ? undefined : bindValue([end.root,start.root], template, width)
    // An unsupported sparse channel cannot be blended faithfully. Do not make a
    // zero-scale node, manufacture a morph/constraint value or keep stale state.
    if ((!sampleA && !bindA) || (!sampleB && !bindB)) return []
    const track = new (template.constructor as typeof KeyframeTrack)(name, [0],
      bindA ?? Array.from(sampleA!.evaluate(0)))
    const prototype = factory(track).createInterpolant
    factory(track).createInterpolant = function(buffer) {
      const out = prototype.call(this, buffer)
      const first = x && factory(x).createInterpolant()
      const second = y && factory(y).createInterpolant()
      const from = new Quaternion(), to = new Quaternion()
      out.evaluate = function(time) {
        const weight = victoryWeight(time)
        const result = this.resultBuffer
        const l = weight < 1 ? first?.evaluate(phaseTime(a,time,false)) ?? bindA : undefined
        const r = weight > 0 ? second?.evaluate(phaseTime(b,time-victoryMixIn,repeatEnd)) ?? bindB : undefined
        if (!l || !r || weight === 0 || weight === 1 || /^(bool|string)$/.test(template.ValueTypeName)) {
          const p = l && (!r || weight < .5) ? l : r!
          for (let i=0;i<width;i++) result[i]=p[i]
        } else if (template.ValueTypeName === 'quaternion') {
          from.set(l[0],l[1],l[2],l[3]).slerp(to.set(r[0],r[1],r[2],r[3]),weight)
          result[0]=from.x;result[1]=from.y;result[2]=from.z;result[3]=from.w
        } else {
          for (let i=0;i<width;i++) result[i]=l[i]+(r[i]-l[i])*weight
        }
        return result
      }
      return out
    }
    return [track]
  })
  if (!tracks.length) throw Error('empty_victory_pose')
  return new AnimationClip('Victory_Interaction_Ensemble', victoryEnd, tracks)
}

type Cues = RecastPart['mouth']
const verbalCut = (victoryMixIn + victoryMixOut) / 2
function cueAt(cues: Cues, t: number) {
  for (let i=(cues?.length ?? 0)-1;i>=0;--i)
    if (cues![i][0] <= t + 1e-6) return cues![i][1]
  return null
}

/** Atlas tiles are discrete. Change ownership at the equal-weight point. */
export function victoryMouth(start: Cues, end: Cues, duration: number, repeat: boolean): Cues {
  if (!start?.length && !end?.length) return
  const out: [number,number|null][] = (start ?? []).filter(([t]) => t < verbalCut).map(c => [...c])
  const local = verbalCut-victoryMixIn
  out.push([verbalCut,cueAt(end,repeat && duration>0 ? local%duration : Math.min(local,duration))])
  for (let at=victoryMixIn;at<victoryEnd;at+=duration) {
    if (at > verbalCut) out.push([at,cueAt(end,0)])
    for (const [time,tile] of end ?? []) {
      const t = at+time
      if (time > 0 && time < duration && t>verbalCut && t<=victoryEnd) out.push([t,tile])
    }
    if (!repeat || duration<=0) break
  }
  return out
}
