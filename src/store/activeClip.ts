import { beforeClipEnd } from '../engine/AnimationUtils'
import { linkedExBattle } from '../engine/ExSequence'
import type { useStudioStore } from './useStudioStore'

// Select a name, not the running clock, so panels only re-render on a phase change.
export function activeClipName(state: ReturnType<typeof useStudioStore.getState>) {
  const active = state.slots.find(slot => slot.id === state.activeId)
  if (!active?.exBattle) return active?.clip
  const clips = state.runtime[active.id]?.clips ?? []
  const battle = linkedExBattle(active, clips)
  const first = battle && clips.find(clip => clip.name === active.clip)
  if (!battle || !first) return active.clip
  const duration = first.duration + battle.duration
  const clock = state.timeline.time
  const local = state.timeline.loop && clock > duration ? clock % duration : clock
  return beforeClipEnd(local, first.duration) ? first.name : battle.name
}
