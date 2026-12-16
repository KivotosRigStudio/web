import { Matrix4, Mesh, Vector4, type Camera, type Object3D } from 'three'
import type { RenderItem } from 'three/src/renderers/webgl/WebGLRenderLists.js'

// Each key starts with a 60 Hz frame, followed by the native draw indices in back-to-front order.
export type ExDrawOrderKeys = number[][][]
type SortKey = { z: number; id: number }
const overrides = new WeakMap<Object3D, SortKey>()

export function exEffectRenderOrder(queue: number, order: number, fudge: number, layered: boolean) {
  const stride = 10000
  if (layered && queue === 3000) {
    // sortingFudge biases distance inside one sortingOrder. Keep its sign and ordering
    // while reserving half the interval on each side of the authored sortingOrder.
    const shoulder = stride / 4
    if (Math.abs(fudge) > shoulder) fudge = Math.sign(fudge) * (2 * shoulder - shoulder ** 2 / Math.abs(fudge))
  }
  return (queue - 3000) * 1000000 + order * stride - fudge
}

export function compareExTransparent(a: RenderItem, b: RenderItem) {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
  const left = overrides.get(a.object) ?? a
  const right = overrides.get(b.object) ?? b
  return right.z - left.z || left.id - right.id
}

function sampledOrder(keys: number[][], frame: number) {
  let lo = 0
  let hi = keys.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (keys[mid][0] <= frame) lo = mid + 1
    else hi = mid
  }
  return keys[lo - 1]
}

export class ExDrawOrder {
  private assigned: Mesh[] = []
  private readonly center = new Vector4()
  private readonly projection = new Matrix4()
  private readonly batch: Mesh[] = []
  private readonly depths: SortKey[] = []

  clear() {
    for (const mesh of this.assigned) overrides.delete(mesh)
    this.assigned.length = 0
  }

  apply(groups: ExDrawOrderKeys, frame: number, camera: Camera, meshes: Mesh[]) {
    this.clear()
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    for (const keys of groups) {
      const order = sampledOrder(keys, frame)
      if (!order || order.length < 3) continue
      this.batch.length = 0
      for (let i = 1; i < order.length; i++) {
        const mesh = meshes[order[i]]
        if (mesh?.visible) this.batch.push(mesh)
      }
      if (this.batch.length < 2) continue
      this.depths.length = 0
      // Permute only the existing transparent sort positions. An unrelated particle,
      // an actor, or a mesh in another queue keeps its position in the draw list.
      for (const mesh of this.batch) {
        const geometry = mesh.geometry
        if (!geometry.boundingSphere) geometry.computeBoundingSphere()
        mesh.updateWorldMatrix(true, false)
        const center = geometry.boundingSphere!.center
        this.center.set(center.x, center.y, center.z, 1)
        this.center.applyMatrix4(mesh.matrixWorld).applyMatrix4(this.projection)
        this.depths.push({ z: this.center.z, id: mesh.id })
      }
      this.depths.sort((a, b) => b.z - a.z || a.id - b.id)
      this.batch.forEach((mesh, i) => {
        overrides.set(mesh, this.depths[i])
        this.assigned.push(mesh)
      })
    }
  }
}

export interface OpaqueDrawPair {
  start: number
  end: number
  first: string
  last: string
}

export class ExOpaqueDrawOrder {
  private pairs: { source: OpaqueDrawPair; first: Mesh; last: Mesh; firstOrder: number; lastOrder: number }[] = []

  clear() {
    this.apply(-1, false)
    this.pairs = []
  }

  bind(rules: OpaqueDrawPair[] | undefined, meshes: Mesh[]) {
    this.clear()
    for (const source of rules ?? []) {
      const first = meshes.find(mesh => mesh.name === source.first)
      const last = meshes.find(mesh => mesh.name === source.last)
      if (first && last && first.renderOrder > last.renderOrder) {
        this.pairs.push({ source, first, last, firstOrder: first.renderOrder, lastOrder: last.renderOrder })
      }
    }
  }

  apply(frame: number, mainCamera: boolean) {
    for (const { source, first, last, firstOrder, lastOrder } of this.pairs) {
      // Only exchange the two occupied sort positions observed by the native camera.
      const swap = mainCamera && frame >= source.start && frame < source.end && first.visible && last.visible
      first.renderOrder = swap ? lastOrder : firstOrder
      last.renderOrder = swap ? firstOrder : lastOrder
    }
  }
}
