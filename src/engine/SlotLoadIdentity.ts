import type { Slot } from '../store/useStudioStore'

export type SlotLoadStep = 'actor' | 'motion' | 'binding' | 'clip'
export type SlotLoadIssue = { step: SlotLoadStep; reason: string }
/** Selection may change between a decoded promise microtask and the next render tick.
 * A pose, timeline, camera, or chosen head does not invalidate body/driver bytes. */
export function currentSlotLoad(request: Slot, current?: Slot): boolean {
  return !!current && current.id===request.id && current.actor===request.actor && current.motion===request.motion &&
    current.externalClips===request.externalClips && current.jpEx===request.jpEx &&
    current.recast?.scene===request.recast?.scene && current.recast?.file===request.recast?.file &&
    current.recast?.nativeClip?.index===request.recast?.nativeClip?.index
}

/** An independent head belongs to the selected donor and to its current actor. The same
 * actor changing a clip or being dragged does not invalidate that head's decoded bytes. */
export function currentHeadLoad(request: Pick<Slot,'id'|'actor'|'headActor'>, current?: Slot) {
  return !!current && request.id===current.id && request.actor===current.actor && !!request.headActor &&
    request.headActor===current.headActor && current.headActor!==current.actor
}

/** Local reports retain the stage/reason without including paths, responses or URLs. */
export function slotLoadIssue(step: SlotLoadStep, e: unknown): SlotLoadIssue {
  const text=e instanceof Error ? e.message : ''
  const reason = text==='model_clip_changed' ? 'model_clip_changed' :
    /abort/i.test(text) ? 'aborted' :
    /network|fetch|load failed|http/i.test(text) ? 'read_failed' :
    /parser|pars(e|ing)|invalid|glb|gltf|decode/i.test(text) ? 'decode_failed' :
    e instanceof RangeError ? 'range_error' : e instanceof TypeError ? 'type_error' : 'load_error'
  return {step,reason}
}
