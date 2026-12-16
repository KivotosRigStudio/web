import { Mesh, Plane, Raycaster, Vector2, Vector3, type Object3D, type PerspectiveCamera } from 'three'
import { useStudioStore as store } from '../store/useStudioStore'
import { movePickup, releasePickup, resumePickup } from '../services/recastActions'
import type { Vec3 } from './RigDefinition'

/** Claim only primary presses on the visible actor. The rest go to OrbitControls. */
export function bindPickupDrag(canvas: HTMLCanvasElement, camera: PerspectiveCamera,
  actor: (id: number) => Object3D | undefined) {
  const events = new AbortController()
  const options = { signal: events.signal, capture: true }
  const ray = new Raycaster(), ndc = new Vector2(), plane = new Plane(), point = new Vector3()
  let drag: { pointer: number; actor: string; track: unknown; from: Vector3; origin: Vec3 } | undefined
  function project(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return false
    ndc.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2)
    ray.setFromCamera(ndc, camera)
    return true
  }
  function finish(cancel = false) {
    if (!drag) return
    const { pointer, track, actor: student, origin } = drag
    drag = undefined
    canvas.style.cursor = ''
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer)
    const slot = store.getState().slots[0]
    if (slot?.recast !== track || student !== slot.actor || !slot.recast?.pickup) return
    if (cancel) movePickup(origin)
    releasePickup()
  }
  canvas.addEventListener('pointerdown', e => {
    if (drag) { e.stopImmediatePropagation(); return }
    const s = store.getState(), slot = s.slots[0]
    if (!e.isPrimary || e.button !== 0 || s.slots.length !== 1 || s.ui.gizmo !== 'off' ||
        !(slot.recast?.pickup || slot.recast?.pickupReady) || s.runtime[slot.id]?.status !== 'ready') return
    const root = actor(slot.id)
    if (!root?.visible || !project(e)) return
    const meshes: Mesh[] = []
    root.traverseVisible(obj => {
      if (obj instanceof Mesh && !/halo|outline/i.test(obj.name)) meshes.push(obj)
    })
    const hit = ray.intersectObjects(meshes, false)[0]
    if (!hit) return
    e.preventDefault()
    e.stopImmediatePropagation()
    canvas.setPointerCapture(e.pointerId)
    if (slot.recast.pickupReady) resumePickup()
    const held = store.getState().slots[0]
    const normal = camera.getWorldDirection(new Vector3())
    if (Math.abs(normal.y) < .98) normal.setY(0).normalize()
    plane.setFromNormalAndCoplanarPoint(normal, hit.point)
    drag = { pointer: e.pointerId, actor: held.actor, track: held.recast, from: hit.point, origin: [...slot.position] }
    canvas.style.cursor = 'grabbing'
    store.getState().setTimeline({ playing: true })
  }, options)
  canvas.addEventListener('pointermove', e => {
    if (!drag || drag.pointer !== e.pointerId) return
    e.stopImmediatePropagation()
    const slot = store.getState().slots[0]
    if (!slot || slot.recast !== drag.track || slot.actor !== drag.actor) return finish(true)
    if (!project(e) || !ray.ray.intersectPlane(plane, point)) return
    const [x,y,z] = drag.origin
    point.sub(drag.from)
    movePickup([Math.max(-1, Math.min(1, x + point.x)),
      Math.max(0, Math.min(.8, y + point.y)), Math.max(-1, Math.min(1, z + point.z))])
  }, options)
  for (const name of ['pointerup','pointercancel','lostpointercapture'] as const)
    canvas.addEventListener(name, e => {
      if (e.pointerId !== drag?.pointer) return
      e.stopImmediatePropagation()
      finish(name !== 'pointerup')
    }, options)
  canvas.ownerDocument?.defaultView?.addEventListener('blur', () => finish(true), options)
  canvas.ownerDocument?.defaultView?.addEventListener('keydown', e => { if (e.key === 'Escape') finish(true) }, options)
  return {
    get active() { return !!drag },
    dispose() { events.abort(); finish(true) },
  }
}
