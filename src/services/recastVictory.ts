import { jointCombos } from '../data/jointCombos'
import { victoryClip, victoryEnd, victoryMixIn, victoryMixOut, victoryMouth } from '../engine/VictoryBlend'
import { useStudioStore as store } from '../store/useStudioStore'
import { jointSlug, loadJointPair } from './jointAssets'
import { loadRecastCatalog, readRecastMotion } from './recastCatalog'
import { roleSlot, stagePerformance, type PlayOptions } from './recastStage'
import { victorySelection } from './victoryGroups'

export function playVictory(id: string, options: PlayOptions = {}, local: ReadonlyMap<string,File> = new Map(), showInJoint = false) {
  const group = victorySelection(id)
  if (!group) throw Error('unknown_victory:' + id)
  const combo = jointCombos.find(c => 'combo/'+c.id === group.source)
  return stagePerformance(options, async signal => {
    const proxy = store.getState().proxyBase
    let recast: ReturnType<typeof loadRecastCatalog> | undefined
    const slots = await Promise.all(group.seats.map(async (seat, index) => {
      const role = id.startsWith('combo/') ? 'seat'+(index+1) : seat.rig
      const [start,end] = seat.phases
      const slot = roleSlot(index+1,id,role,seat.actor,options)
      const localFile = start.legacyFile && local.has(jointSlug(start.legacyFile))
      let source: Awaited<ReturnType<typeof loadJointPair>> | undefined
      if (start.legacyFile && start.legacy && end.legacy) {
        try {
          source = await loadJointPair(start.legacyFile,start.legacy,end.legacy,signal,proxy,local)
        } catch (error) {
          signal.throwIfAborted()
          // An explicit upload or proxy is authoritative. Never silently replace
          // it with another source. Two old swimsuits also have a mismapped
          // recast driver, so only the verified joint archive is acceptable.
          if (localFile || proxy.trim() || showInJoint || !seat.recastSafe) throw error
        }
      }
      let a,b
      if (source) {
        a={clip:source.clips[0],root:source.root}
        b={clip:source.clips[1],root:source.root}
      } else {
        if (!seat.recastSafe) throw Error('unmatched_victory_source:' + seat.actor)
        const catalog = await (recast ??= loadRecastCatalog())
        const pair = seat.phases.map(p => {
          const item = catalog.actions.find(x => x.id===p.id && x.name===p.name && x.actor===seat.actor && x.driver===seat.actor &&
            x.rig===seat.rig && Math.abs(x.duration-p.duration)<.001)
          if (!item) throw Error('unmatched_victory_clip:' + p.id)
          return item
        })
        const files = await Promise.all(pair.map(p => readRecastMotion(p,signal,true)))
        a={clip:files[0].clip,root:files[0].root!}
        b={clip:files[1].clip,root:files[1].root!}
      }
      signal.throwIfAborted()
      const [x,z,yaw,flip] = seat.stageMark
      const clip = victoryClip(a,b,end.loop)
      slot.motion = seat.actor
      slot.clip = clip.name
      slot.position = [x,0,z]
      slot.rotation[1] = yaw
      slot.yaw = yaw * Math.PI/180
      if (flip) slot.scale[0] = -1
      if (!combo) slot.weapon.source = 'hidden'
      slot.externalClips = [a.clip,b.clip,clip]
      // Only the composed track reaches the mixer. Retain source IDs, phase
      // windows and original seat ownership for the inspector and swap API.
      slot.recast = { ...slot.recast!, windows:[[0,victoryMixOut],[victoryMixIn,victoryEnd]], parts:[{
        clip, at:0, span:victoryEnd, offset:0, speed:1, mouth:victoryMouth(start.mouth,end.mouth,b.clip.duration,end.loop),
      }] }
      return slot
    }))
    return {slots,duration:victoryEnd, ...(showInJoint && combo && {comboId:combo.id})}
  })
}
