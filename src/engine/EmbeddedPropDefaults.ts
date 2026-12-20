import { normalizeClipName } from './AnimationUtils'
import type { Slot } from '../store/useStudioStore'

export function everydayCast(slot: Slot, cross: boolean) {
  return cross && !slot.jpEx && !slot.recast?.storyClip && !slot.recast?.nativeClip?.story &&
    (!slot.recast || slot.recast.scene.startsWith('model/')) &&
    /^(?:move|normal|kneel|formation|vital|cafe)_(?!interaction)/.test(normalizeClipName(slot.clip))
}

export function embeddedPartVisible(slot: Slot, name: string, cross: boolean, headwear: boolean, everyday = everydayCast(slot, cross)) {
  const replacingOwnHead = !cross && headwear && !!slot.headActor && slot.headActor !== slot.actor
  // A hat that belonged to the old head is no longer an implicit part of that look.
  // An explicit choice still wins, including a deliberately borrowed motion prop.
  return slot.embedded[name] ?? !(replacingOwnHead || cross && (slot.recast?.hideProps || everyday && headwear))
}
