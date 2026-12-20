import manifest from '../data/exCamera.json' with { type: 'json' }
import { jpStudent } from './jpRoster'
import type { Slot } from '../store/useStudioStore'
import { directorDuration, exVehicle } from './ExPerformance'

export interface Shot {
  id: string
  duration: number
  near: number
  far: number
  fps: number
  stride?: number
}
const catalog: Record<string, Record<string, Shot>> = manifest
export const vehicleShot: Shot = { id: exVehicle.id, fps: 120, duration: exVehicle.duration, near: exVehicle.near, far: exVehicle.far }

export function firstExShot(motion: string) {
  if (!Object.hasOwn(catalog, motion)) return
  const [clip, shot] = Object.entries(catalog[motion])[0]
  return { clip, shot }
}

export function exShot(slot: Slot, duration?: number) {
  if (slot.endClip) return
  if (slot.recast?.scene === 'ex/' + exVehicle.id && slot.recast.role === 'main' && slot.clip === slot.recast.exSeat?.clip &&
      duration !== undefined && Math.abs(duration - vehicleShot.duration) < 0.002) return vehicleShot
  const jp = jpStudent(slot.jpEx)?.cutins.find((c) => c.name === slot.clip)
  if (jp && duration !== undefined && matchesPhase(jp, { name: slot.clip, duration })) return jp.shot
  if (slot.externalClips.some((clip) => clip.name === slot.clip)) return
  const shot = catalog[slot.motion]?.[slot.clip]
  if (shot && duration !== undefined && Math.abs(shot.duration - duration) < 0.002) return shot
}

type Clip = { name: string; duration: number }

function matchesPhase(phase: Clip & { shot?: Shot }, clip: Clip) {
  if (phase.name !== clip.name) return false
  // The roster gives animation duration. R98 playback uses the director's cut.
  return Math.abs(phase.duration - clip.duration) < 0.002 ||
    (!!phase.shot && Math.abs(directorDuration(phase.shot.id, phase.duration) - clip.duration) < 0.002)
}

function builtInBattle(slot: Slot, clip: Clip) {
  return (
    clip.duration > 0 &&
    /^exs(?:_?\d+)?$/i.test(clip.name) &&
    !slot.externalClips.some((external) => external.name === clip.name)
  )
}

/** A battle phase is linked only to the donor's verified cut-in. */
export function linkedExBattle(slot: Slot, clips: readonly Clip[]) {
  if (!slot.exBattle) return
  const cutin = clips.find((c) => c.name === slot.clip)
  const jp = jpStudent(slot.jpEx)
  if (jp) {
    if (
      slot.endClip ||
      !cutin ||
      !jp.cutins.some((c) => c.shot && matchesPhase(c, cutin))
    )
      return
    const next = jp.battles.find((c) => c.name === slot.exBattle)
    return next && clips.find((c) => matchesPhase(next, c))
  }
  if (!cutin || !exShot(slot, cutin.duration)) return
  return clips.find((c) => (slot.exBattle === 'skill' || c.name === slot.exBattle) && builtInBattle(slot, c))
}

export function exPairOptions(slot: Slot, clips: readonly Clip[]) {
  if (slot.endClip) return
  if (slot.jpEx) {
    const jp = jpStudent(slot.jpEx)
    if (!jp) return
    const battles = clips.filter((clip) => jp.battles.some((phase) => matchesPhase(phase, clip)))
    if (!battles.length) return
    // A standalone skill can return to the last selected camera. Never pair
    // an auxiliary animation or a cut-in from another donor with that skill.
    const phase = battles.some((clip) => clip.name === slot.clip)
      ? jp.cutins.find((c) => c.shot && c.shot.id === slot.exCamera) ?? jp.cutins.find((c) => c.shot)
      : jp.cutins.find((c) => c.name === slot.clip)
    if (!phase?.shot) return
    const cutin = clips.find((clip) => matchesPhase(phase, clip))
    if (cutin) return { cutin, shot: phase.shot, battles }
    return
  }
  const preset = firstExShot(slot.motion)
  if (!preset) return
  const cutin = clips.find((c) => c.name === preset.clip)
  if (!cutin || !exShot({ ...slot, clip: cutin.name }, cutin.duration)) return
  const battles = clips.filter((c) => builtInBattle(slot, c))
  if (!battles.length || (slot.clip !== cutin.name && !battles.some((c) => c.name === slot.clip))) return
  return { cutin, shot: preset.shot, battles }
}
