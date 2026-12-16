import { jointCombos } from '../data/jointCombos'
import { newProp } from '../engine/PropTypes'
import { jpStudent, exDonors } from '../engine/jpRoster'
import { cinematicCopyWindows, cinematicSurface, separateCinematicCopies, loadCinematicCast } from '../engine/ExCinematicCast'
import { isolateCastScale } from '../engine/RecastScale'
import { loadExShot } from '../engine/ExCamera'
import { hasExLayers, loadExLayers } from '../engine/ExEffects'
import { useStudioStore as store } from '../store/useStudioStore'
import { jpAssets } from './jpAssets'
import { readMotion } from './jpEx'
import { readJointMembers } from './jointLoader'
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
  return stagePerformance(options, async signal => {
    const ride = rides.find(x => x === id)
    const combo = jointCombos.find(c => c.id === (ride ? 'toramaru' : id))
    if (!combo) throw Error('unknown_combo')
    const clips = await readJointMembers(combo, new Map(), signal)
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
      slot.externalClips = clips[i]
      return slot
    })
    return { slots, duration: 0, chain: !ride }
  })
}

export async function exRoles(shot: string) {
  const donor = exDonors.find(s => s.cutins.some(c => c.shot.id === shot))
  const phase = donor?.cutins.find(c => c.shot.id === shot)
  if (!donor || !phase) throw Error('unknown_recast_shot')
  const windows = await cinematicCopyWindows(shot, jpAssets.camera)
  return [
    { key: 'main', student: donor.id, start: 0, end: phase.duration, projection: false },
    ...windows.map((window, i) => ({ key: 'copy' + (i + 1), student: donor.id, ...window })),
  ]
}

export function playEx(shot: string, options: PlayOptions & { effects?: boolean } = {}) {
  return stagePerformance(options, async signal => {
    const donor = exDonors.find(s => s.cutins.some(c => c.shot.id === shot))
    const phase = donor?.cutins.find(c => c.shot.id === shot)
    if (!phase || !donor) throw Error('unknown_recast_shot')
    const effects = options.effects !== false && options.camera !== false && hasExLayers(shot)
    const [raw] = await Promise.all([
      readMotion(jpAssets.motions + donor.file, phase.name, signal),
      options.camera !== false && loadExShot(phase.shot),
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
      const slot = roleSlot(i + 2, scene, key, main.actor, options)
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
    return { slots, duration: phase.duration, wide: !!main.exCamera }
  })
}
