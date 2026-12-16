import { Box3, Vector3 } from 'three'

/** Support distances to the four sides of the perspective frustum, across all sampled poses. */
export class CameraFitBounds extends Box3 {
  private readonly limits: number[]
  constructor(readonly planes: readonly Vector3[]) {
    super()
    this.limits = planes.map(() => -Infinity)
  }
  override makeEmpty() {
    this.limits.fill(-Infinity)
    return super.makeEmpty()
  }
  override expandByPoint(point: Vector3) {
    for (let i = 0; i < this.planes.length; i++)
      this.limits[i] = Math.max(this.limits[i], point.dot(this.planes[i]))
    return super.expandByPoint(point)
  }
  override union(box: Box3) {
    if (box instanceof CameraFitBounds)
      for (let i = 0; i < this.planes.length; i++) this.limits[i] = Math.max(this.limits[i], box.limits[i])
    return super.union(box)
  }
  distanceFrom(center: Vector3) {
    return Math.max(...this.planes.map((plane, i) => this.limits[i] - plane.dot(center)))
  }
}
