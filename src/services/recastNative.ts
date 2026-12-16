import { jpStudent } from '../engine/jpRoster'
import { jpAssets } from './jpAssets'
import { readMotion } from './jpEx'
import { loadNativeCatalog, loadRecastCatalog } from './recastCatalog'
import { readStage, storySource } from './recastStory'
import { knownActor, roleSlot, stagePerformance, type PlayOptions } from './recastStage'

export function playNative(model: string, index: number, options: PlayOptions = {}) {
  return stagePerformance(options, async signal => {
    const models = await loadNativeCatalog()
    signal.throwIfAborted()
    const actor = models.find(m => m.actor === model)
    const clip = actor?.clips.find(c => c.index === index)
    if (!clip || !knownActor(model)) throw Error('unknown_model_clip')
    const id = 'model/' + encodeURIComponent(model) + '/' + index
    const slot = roleSlot(1, id, 'main', model, options)
    slot.motion = model
    slot.clip = clip.name
    slot.recast!.nativeClip = clip
    slot.weapon.source = 'motionB'
    if (clip.story) {
      const catalog = await loadRecastCatalog()
      signal.throwIfAborted()
      const take = catalog.actions.find(a => a.id === clip.story)
      if (!take || take.kind !== 'story' || take.driver !== model || take.name.toLowerCase() !== clip.name.toLowerCase() ||
          Math.abs(take.duration - clip.duration) > .001) throw Error('invalid_native_story')
      const source = storySource(take, catalog.scenes)
      if (source) {
        const stage = await readStage(source.scene, options, signal, source)
        Object.assign(slot.recast!, stage, { worldSpace: true })
        if (stage.storyClip && source.role.position) slot.position = [...source.role.position]
      }
    }
    return { slots: [slot], duration: clip.duration, wide: !!slot.recast!.camera }
  })
}

export function playBattle(student: string, index: number, options: PlayOptions = {}) {
  return stagePerformance(options, async signal => {
    const donor = jpStudent(student), phase = donor?.battles[index]
    if (!donor || !phase) throw Error('unknown_recast_phase')
    const raw = await readMotion(jpAssets.motions + donor.file, phase.name, signal)
    const slot = roleSlot(1, 'battle/' + student + '/' + index, 'main', donor.studio, options)
    slot.motion = donor.studio
    slot.jpEx = donor.id
    slot.clip = phase.name
    slot.externalClips = raw.clips
    slot.weapon.source = 'motionB'
    if (!jpAssets.actors && !knownActor(donor.studio))
      slot.recast!.file = new File([raw.buffer], donor.id + '.glb')
    return { slots: [slot], duration: phase.duration }
  })
}
