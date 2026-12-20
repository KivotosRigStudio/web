import { jointCombos } from '../data/jointCombos'
import { playVictory } from './recastVictory'
import { victorySelection } from './victoryGroups'
import { newProp } from '../engine/PropTypes'
import { jpStudent, exDonors } from '../engine/jpRoster'
import { cinematicCopyWindows, cinematicSurface, separateCinematicCopies, loadCinematicCast } from '../engine/ExCinematicCast'
import { isolateCastScale } from '../engine/RecastScale'
import { loadDirectorCamera } from '../engine/ExCamera'
import { vehicleShot } from '../engine/ExSequence'
import { directorDuration, exDataRoot, exSeats, exVehicle, type ExSeat } from '../engine/ExPerformance'
import { hasExLayers, loadExLayers } from '../engine/ExEffects'
import { useStudioStore as store } from '../store/useStudioStore'
import { jpAssets } from './jpAssets'
import { readMotion } from './jpEx'
import { cafeCamera, cafePartnerTracks, loadCafeCatalog, loadCafeInteraction, loadCafePartners, type CafeEntry } from './cafeCatalog'
import { knownActor, roleSlot, stagePerformance, type PlayOptions } from './recastStage'

export function cafeRoles(entry: CafeEntry, variant = 0) {
  const selected = entry.motions[variant]
  if (!selected) throw Error('unknown_cafe_variant')
  const roles = [...cafePartnerTracks(entry, selected).values()]
  return [
    { key: 'main', student: selected.student, windows: [[0, selected.duration] as const] },
    ...roles.map((parts, i) => ({
      key: 'partner' + (i + 1), student: parts[0].motion.student,
      windows: parts.map(p => [p.at, p.at + p.duration] as const),
    })),
  ]
}

export function playFurniture(id: string, variant = 0, options: PlayOptions = {}) {
  return stagePerformance(options, async signal => {
    const entry = (await loadCafeCatalog()).find(e => e.id === id)
    signal.throwIfAborted()
    if (!entry) throw Error('unknown_furniture')
    const roles = cafeRoles(entry, variant)
    const selected = entry.motions[variant]
    const [pack, partners] = await Promise.all([
      loadCafeInteraction(entry, selected, store.getState().language),
      loadCafePartners(entry, selected),
    ])
    signal.throwIfAborted()
    if (!pack.student) throw Error('missing_furniture_student')
    const scene = 'furniture/' + id + '/' + variant
    const prop = newProp('local:' + crypto.randomUUID())
    prop.file = pack.furniture
    prop.name = pack.manifest.name
    prop.clip = pack.furnitureClip
    prop.exactClip = true
    const slots = [{ file: pack.student, motion: selected }, ...partners].map(({ file, motion }, i) => {
      const role = roles[i]
      const slot = roleSlot(i + 1, scene, role.key, jpStudent(String(role.student))?.studio, options)
      slot.motion = 'local:motion:' + scene + '/' + role.key
      slot.recast = { ...slot.recast!, file, ownedProp: prop.id, windows: role.windows }
      slot.clip = slot.cafeClip = motion.clip
      slot.position = [...(i === 0 && pack.manifest.offset || motion.offset)]
      slot.rotation[1] = i === 0 ? pack.manifest.yaw ?? motion.yaw : motion.yaw
      slot.yaw = slot.rotation[1] * Math.PI / 180
      slot.weapon.source = 'hidden'
      return slot
    })
    return { slots, duration: selected.duration, props: [prop], preset: cafeCamera(selected.clip) }
  })
}

export const rides = [
  'Riding_Attack_Delay', 'Riding_Attack_End', 'Riding_Attack_Ing', 'Riding_Attack_Start',
  'Riding_Destroy', 'Riding_End_Normal', 'Riding_Ing', 'Riding_Panic', 'Riding_Reload',
  'Riding_Retreat', 'RidingEx01', 'RidingEx01_Cutin', 'RidingPublic01',
] as const

export function playCombo(id: string, options: PlayOptions = {}) {
  if (victorySelection('combo/'+id)) return playVictory('combo/'+id,options)
  return stagePerformance(options, async () => {
    const ride = rides.find(x => x === id)
    const combo = jointCombos.find(c => c.native && c.id === (ride ? 'toramaru' : id))
    if (!combo) throw Error('unknown_combo')
    const slots = combo.members.map((member, i) => {
      const model = member.model.replace(/\.glb$/, '')
      const slot = roleSlot(i + 1, 'combo/' + id, 'seat' + (i + 1), model, options)
      slot.motion = model
      slot.position = [member.x, 0, member.z]
      slot.rotation[1] = member.deg
      slot.yaw = member.deg * Math.PI / 180
      if (member.flip) slot.scale[0] = -1
      if (combo.id === 'toramaru' && i === 1) slot.socket = { slotId: 1, bone: 'St_point', pitch: 90 }
      slot.clip = ride ? (i ? '' : 'SM015601_') + ride : member.start
      slot.endClip = ride ? undefined : member.end || undefined
      return slot
    })
    return { slots, duration: 0, chain: !ride }
  })
}

export async function exRoles(shot: string) {
  const seats = exSeats(shot).map(s => ({ key: s.key, actor: jpStudent(s.student)!.studio, student: s.student,
    start: s.windows[0][0], end: s.windows.at(-1)![1], windows: s.windows, projection: false, conditional: s.key === 'rider' }))
  if (shot === exVehicle.id) return seats
  const donor = exDonors.find(s => s.cutins.some(c => c.shot.id === shot))
  const phase = donor?.cutins.find(c => c.shot.id === shot)
  if (!donor || !phase) throw Error('unknown_recast_shot')
  const windows = await cinematicCopyWindows(shot, jpAssets.camera)
  return [
    { key: 'main', student: donor.id, actor: donor.studio, start: 0, end: directorDuration(shot, phase.duration), projection: false },
    ...windows.map((window, i) => ({ key: 'copy' + (i + 1), student: donor.id, actor: donor.studio, ...window })),
    ...seats,
  ]
}

async function performer(scene: string, id: number, seat: ExSeat, options: PlayOptions, signal: AbortSignal) {
  const student = jpStudent(seat.student)!
  const raw = await readMotion(exDataRoot + 'cast/' + seat.file, seat.clip, signal)
  const slot = roleSlot(id, scene, seat.key, student.studio, options)
  const { clip, scale } = isolateCastScale(raw.clips[0])
  slot.motion = student.studio
  slot.jpEx = student.id
  slot.clip = clip.name
  slot.externalClips = [clip]
  slot.recast = { ...slot.recast!, windows: seat.windows, worldSpace: true, castScale: scale, exSeat: seat }
  slot.weapon.source = 'motionB'
  return slot
}

export function playEx(shot: string, options: PlayOptions & { effects?: boolean; battle?: string } = {}) {
  return stagePerformance(options, async signal => {
    if (shot === exVehicle.id) {
      const scene = 'ex/' + shot
      const [driver, passenger] = exSeats(shot)
      const main = await performer(scene, 1, driver, options, signal)
      if (options.camera !== false) {
        await Promise.all([loadDirectorCamera(vehicleShot, signal), options.effects !== false && loadExLayers(shot)])
        main.exCamera = shot
        if (options.effects !== false) main.exEffects = shot
      }
      const slots = [main]
      if (options.rider !== false) {
        const rider = await performer(scene, 2, passenger, options, signal)
        rider.socket = { slotId: main.id, bone: exVehicle.socket, pitch: 90 }
        slots.push(rider)
      }
      return { slots, duration: exVehicle.duration, wide: !!main.exCamera }
    }
    const donor = exDonors.find(s => s.cutins.some(c => c.shot.id === shot))
    const phase = donor?.cutins.find(c => c.shot.id === shot)
    if (!phase || !donor) throw Error('unknown_recast_shot')
    const effects = options.effects !== false && options.camera !== false && hasExLayers(shot)
    const [raw] = await Promise.all([
      readMotion(jpAssets.motions + donor.file, phase.name, signal, phase.shot),
      options.camera !== false && loadDirectorCamera(phase.shot, signal),
      effects ? loadExLayers(shot) : loadCinematicCast(shot, jpAssets.camera),
    ])
    signal.throwIfAborted()
    const scene = 'ex/' + shot
    const source = raw.clips.find(c => c.name === phase.name)!
    const copies = separateCinematicCopies(shot, source)
    const main = roleSlot(1, scene, 'main', donor.studio, options)
    main.jpEx = donor.id
    main.motion = donor.studio
    main.clip = phase.name
    main.externalClips = raw.clips
    if (options.battle) {
      if (!raw.clips.some(c => c.name === options.battle)) throw Error('unknown_ex_sequence')
      main.exBattle = options.battle
    }
    if (!jpAssets.actors && !knownActor(donor.studio))
      main.recast!.file = new File([raw.buffer], donor.id + '.glb')
    main.exCamera = options.camera === false ? undefined : shot
    main.exEffects = effects ? shot : undefined
    main.recast!.separateCopies = copies.length > 0
    main.recast!.worldSpace = true
    main.weapon.source = 'motionB'
    const slots = [main, ...copies.map(({ clip: original, start, end }, i) => {
      const { clip, scale } = isolateCastScale(original)
      const key = 'copy' + (i + 1)
      const slot = roleSlot(i + 2, scene, key, donor.studio, options)
      slot.motion = main.motion
      slot.clip = clip.name
      slot.externalClips = [clip]
      slot.jpEx = donor.id
      slot.recast = { ...slot.recast!, originalActor: main.recast?.originalActor,
        file: main.recast?.file, windows: [[start, end]], exCopyOf: main.id,
        surface: cinematicSurface(shot), castScale: scale, worldSpace: true, hideProps: true }
      slot.weapon.source = 'hidden'
      return slot
    })]
    const partners = await Promise.all(exSeats(shot).map((s, i) => performer(scene, slots.length + 1 + i, s, options, signal)))
    slots.push(...partners)
    const battle = raw.clips.find(c => c.name === main.exBattle)
    return { slots, duration: directorDuration(shot, phase.duration) + (battle?.duration ?? 0), wide: !!main.exCamera }
  })
}
