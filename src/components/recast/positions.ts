import type { Slot } from '../../store/useStudioStore'
import type { Label } from './labels'

export function seatLabel(slot: Slot, index: number, l: (key: Label) => string) {
  const track = slot.recast
  const role = track?.role ?? ''
  const side = track && screenSide(track.scene, role)
  if (side) return l(side)
  if (role === 'rider') return l('rider')
  if (role === 'main') return l('main')
  if (/^copy\d+$/.test(role)) return l('copy') + ' ' + role.slice(4)
  if (/^partner\d+$/.test(role)) return l('partner') + ' ' + role.slice(7)
  return index === 0 ? l('main') : l('partner') + ' ' + index
}

// Screen order in the front view differs from the motion bundle order.
export const marks = new Map<string, readonly string[]>([
  ['group/racing', ['ch0380', 'ch0379']],
  ['group/swimsuit', ['ch0347', 'ch0346']],
  ['group/magical', ['ch0325', 'ch0326', 'ch0327']],
])

export function screenOrder<T>(id: string, rows: readonly T[], key: (item: T) => string): T[] {
  const order = marks.get(id)
  if (!order) return [...rows]
  return [...rows].sort((a, b) => order.indexOf(key(a)) - order.indexOf(key(b)))
}

export function screenSide(id: string, role: string) {
  const order = marks.get(id)
  const i = order?.indexOf(role)
  if (!order || i === undefined || i === -1) return
  return i === 0 ? 'left' : i === order.length - 1 ? 'right' : 'front'
}
