import { Euler, Matrix4, Quaternion, Vector3, type PerspectiveCamera } from 'three'

export type Curve = number | number[] | { begin: number; rate: number; values: number[] }
interface Binding {
  offset: number
  attr: number
  curves: Curve[]
  delta?: number[]
  translation?: number[]
}
interface Clip {
  lo: number
  hi: number
  begin: number
  finish: number
  start: number
  stop: number
  origin: number
  rate: number
  loop: boolean
  mixStart?: number
  mixEnd?: number
  mixIn?: number
  mixOut?: number
  bindings: Binding[]
}
export interface DirectorCameraData {
  duration: number
  lens: number
  target: number
  parents: number[]
  base: number[]
  tracks: Clip[][]
}

export function curve(c: Curve, t: number) {
  if (typeof c === 'number') return c
  if (!Array.isArray(c)) {
    const x = Math.max(0, Math.min(c.values.length - 1, (t - c.begin) * c.rate))
    const i = Math.floor(x)
    return c.values[i] + (x - i) * (c.values[Math.min(i + 1, c.values.length - 1)] - c.values[i])
  }
  // Streamed Unity keys store time, cubic, quadratic, tangent and value.
  let lo = 0, hi = c.length / 5
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (c[mid * 5] <= t) lo = mid
    else hi = mid
  }
  const i = lo * 5
  const d = c[i] < -1e30 ? 0 : t - c[i]
  return ((c[i + 1] * d + c[i + 2]) * d + c[i + 3]) * d + c[i + 4]
}

function ease(x: number) {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}

const radians = Math.PI / 180
const reflect = new Matrix4().makeScale(-1, 1, 1)
const flipZ = new Vector3(1, 1, -1)

export class ExDirectorCamera {
  private readonly data: DirectorCameraData
  private readonly values: Float64Array
  private readonly weights: Float64Array
  private readonly world: Matrix4[]
  private readonly v = new Vector3()
  private readonly scale = new Vector3()
  private readonly q = new Quaternion()
  private readonly prior = new Quaternion()
  private readonly delta = new Quaternion()
  private readonly euler = new Euler()
  private readonly x = new Vector3()
  private readonly y = new Vector3()
  private readonly z = new Vector3()
  private readonly rotation = new Matrix4()
  private readonly roll = new Matrix4()

  constructor(data: DirectorCameraData) {
    this.data = data
    this.values = new Float64Array(data.base.length)
    this.weights = new Float64Array(data.base.length)
    this.world = data.parents.map(() => new Matrix4())
  }

  private apply(b: Binding, t: number, weight: number) {
    const { values, weights, q, v } = this
    const { offset: i, curves: c, attr } = b
    const previous = weights[i]
    weights[i] += weight
    const mix = previous > 1e-12 ? weight / weights[i] : 1
    if (attr === 2 || attr === 4) {
      if (attr === 2) q.set(curve(c[0], t), curve(c[1], t), curve(c[2], t), curve(c[3], t)).normalize()
      else q.setFromEuler(this.euler.set(curve(c[0], t) * radians, curve(c[1], t) * radians, curve(c[2], t) * radians, 'YXZ'))
      if (b.delta) q.premultiply(this.delta.fromArray(b.delta))
      if (mix < 1) q.copy(this.prior.fromArray(values, i).slerp(q, mix))
      q.toArray(values, i)
    } else if (attr) {
      v.set(curve(c[0], t), curve(c[1], t), curve(c[2], t))
      if (b.delta) v.applyQuaternion(this.delta.fromArray(b.delta)).add(this.scale.fromArray(b.translation!))
      if (mix < 1) v.copy(this.scale.fromArray(values, i).lerp(v, mix))
      v.toArray(values, i)
    } else {
      values[i] += (curve(c[0], t) - values[i]) * mix
    }
  }

  sample(camera: PerspectiveCamera, seconds: number) {
    const { data, values, world, x, y, z } = this
    const time = Math.min(data.duration, Math.max(0, seconds))
    values.set(data.base)
    for (const track of data.tracks) {
      this.weights.fill(0)
      for (let i = 0; i < track.length; i++) {
        const c = track[i]
        if (time < c.lo - 1e-8 || (i === track.length - 1 ? time > c.hi + 1e-8 : time >= c.hi - 1e-8)) continue
        const clock = Math.max(c.begin, Math.min(c.finish, time))
        const span = c.stop - c.start
        let local = (clock - c.origin) * c.rate
        if (c.loop && span > 0) {
          local = (local - c.start) % span
          local = c.start + (local < 0 ? local + span : local)
        }
        local = Math.max(c.start, Math.min(c.stop, local))
        let w = 1
        if (c.mixIn) w *= ease((clock - c.mixStart!) / c.mixIn)
        if (c.mixOut) w *= ease((c.mixEnd! - clock) / c.mixOut)
        for (const b of c.bindings) this.apply(b, local, w)
      }
    }
    for (let i = 0; i < world.length; i++) {
      const o = 10 * i
      world[i].compose(this.v.fromArray(values, o), this.q.fromArray(values, o + 3).normalize(),
        this.scale.fromArray(values, o + 7))
      if (data.parents[i] >= 0) world[i].premultiply(world[data.parents[i]])
    }
    const offset = world.length * 10
    const lens = world[data.lens]
    camera.position.setFromMatrixPosition(lens)
    const look = values[offset + 3] > 0.5
    if (look) {
      z.setFromMatrixPosition(world[data.target]).sub(camera.position)
      y.set(0, 1, 0)
    } else {
      z.setFromMatrixColumn(lens, 2)
      y.setFromMatrixColumn(lens, 1)
    }
    z.normalize()
    x.crossVectors(y, z).normalize()
    y.crossVectors(z, x)
    this.rotation.makeBasis(x, y, z)
    if (look) this.rotation.multiply(this.roll.makeRotationZ(-values[offset + 4] * radians))
    // Reflect Unity's X axis and account for the Three.js camera facing local -Z.
    this.rotation.premultiply(reflect).scale(flipZ)
    camera.position.x *= -1
    camera.quaternion.setFromRotationMatrix(this.rotation)
    camera.fov = values[offset]
    camera.near = values[offset + 1]
    camera.far = values[offset + 2]
    return camera
  }
}
