import type { JointCombo } from '../data/jointCombos'
import { useStudioStore } from '../store/useStudioStore'
import { playVictory } from './recastVictory'
export { jointSlug, readJointFile } from './jointAssets'

export function jointErrorMessage(error: unknown) {
  return error instanceof Error && error.message === 'joint_proxy_unavailable'
    ? 'proxyUnavailable'
    : 'jointFailed'
}

let pending: AbortController | undefined
export async function loadJoint(combo: JointCombo, local: ReadonlyMap<string, File> = new Map()) {
  pending?.abort()
  if (combo.native) {
    // The three additional Studio ensembles have no original Victory timeline.
    useStudioStore.getState().loadFormation(combo, combo.members.map(() => []))
    return true
  }
  const controller = new AbortController()
  pending = controller
  const unsubscribe = useStudioStore.subscribe((s, prev) => {
    if (s.ui.left !== prev.ui.left || s.proxyBase !== prev.proxyBase) controller.abort()
  })
  try {
    await playVictory('combo/'+combo.id,{signal:controller.signal},local,true)
    return true
  } catch (error) {
    if (controller.signal.aborted || error instanceof Error && error.name === 'AbortError') return false
    throw error
  } finally {
    unsubscribe()
    if (pending===controller) pending=undefined
  }
}
