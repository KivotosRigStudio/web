import { Matrix4, Object3D, Quaternion, Vector3 } from 'three'
import profiles from '../data/jpExHaloFollowers.json' with { type: 'json' }
import animation from '../data/jpExHaloAnimation.json' with { type: 'json' }
import type { StudioModel } from './ModelLoader'

interface Follower {
  node: string[]; target: string[]
  position: number[]; rotation: number[]; min: number[]; max: number[]
  positionPower: number; rotationPower: number; fixY: boolean; forward: number[]; initial: number[]
}
const authored: Record<string, Follower[]> = profiles
const ticksPerSecond = 60
const rawName = (o: Object3D) => o.userData.name ?? o.name
const pathNode = (root: Object3D, path: string[]) =>
  path.reduce<Object3D | undefined>((node, name) => node?.children.find(child => rawName(child) === name), root)

interface HaloAnimation {
  enabled?: number[]
  offsetX?: number[]
  offsetY?: number[]
  offsetZ?: number[]
  positionPower?: number[]
  rotationPower?: number[]
  localPosition?: number[]
  localRotation?: number[]
  localScale?: number[]
}
const curves: Record<string, HaloAnimation> = animation

function value(lane: number[] | undefined, frame: number, rest: number, stride = 1, channel = 0) {
  if (!lane) return rest
  const i = Math.min(Math.max(frame, 0), lane.length / stride - 1)
  const first = Math.floor(i), second = Math.ceil(i)
  const a = lane[first * stride + channel], b = lane[second * stride + channel]
  return a + (b - a) * (i - first)
}

function vector(out: Vector3, lane: number[] | undefined, frame: number, rest: Vector3) {
  return out.set(value(lane, frame, rest.x, 3), value(lane, frame, rest.y, 3, 1), value(lane, frame, rest.z, 3, 2))
}

interface Pose { pos: Vector3; rot: Quaternion; enabled: boolean }
const pose = (): Pose => ({ pos: new Vector3(), rot: new Quaternion(), enabled: true })
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

/** The JP FxFollower advances once in LateUpdate and snaps to its target on enable. */
class HaloTrack {
  private readonly frames: Pose[] = []
  private readonly live = pose()
  private readonly local = new Matrix4()
  private readonly inverse = new Matrix4()
  private readonly stageInverse = new Matrix4()
  private readonly direction = new Vector3()
  private readonly previousQ = new Quaternion()
  private readonly targetQ = new Quaternion()
  private readonly rotation = new Quaternion()
  private readonly parentRotation = new Quaternion()
  private readonly stageRotation = new Quaternion()
  private readonly restPosition: Vector3
  private readonly restScale: Vector3
  private readonly restRotation: Quaternion
  private readonly offset: Vector3
  private readonly min: Vector3
  private readonly max: Vector3
  private readonly relative: Quaternion
  private readonly initial: Quaternion
  private readonly forward: Vector3
  constructor(private node: Object3D, private target: Object3D, private stage: Object3D, private f: Follower, private active: [number, number][][], private lanes?: HaloAnimation) {
    this.restPosition = node.position.clone()
    this.restScale = node.scale.clone()
    this.restRotation = node.quaternion.clone()
    this.offset = new Vector3().fromArray(f.position)
    this.min = new Vector3().fromArray(f.min)
    this.max = new Vector3().fromArray(f.max)
    this.relative = new Quaternion().fromArray(f.rotation)
    this.initial = new Quaternion().fromArray(f.initial)
    this.forward = new Vector3().fromArray(f.forward)
  }
  private advance(out: Pose, tick: number, previous?: Pose, fraction = 1) {
    const frame = tick * 60 / ticksPerSecond
    this.target.updateWorldMatrix(true, false)
    this.stageInverse.copy(this.stage.matrixWorld).invert()
    this.local.multiplyMatrices(this.stageInverse, this.target.matrixWorld)
    this.stage.getWorldQuaternion(this.stageRotation)
    this.target.getWorldQuaternion(this.targetQ).premultiply(this.rotation.copy(this.stageRotation).invert())
    const lanes = this.lanes
    const integer = Math.floor(frame + 1e-6)
    out.enabled = value(lanes?.enabled, integer, 1) >= .5 &&
      this.active.every(spans => spans.some(([start, end]) => integer >= start && integer < end))
    if (!out.enabled && this.node.parent) {
      const parent = this.node.parent
      parent.updateWorldMatrix(true, false)
      vector(out.pos, lanes?.localPosition, frame, this.restPosition).applyMatrix4(parent.matrixWorld).applyMatrix4(this.stageInverse)
      const q = this.restRotation, lane = lanes?.localRotation
      out.rot.set(value(lane, frame, q.x, 4), value(lane, frame, q.y, 4, 1),
        value(lane, frame, q.z, 4, 2), value(lane, frame, q.w, 4, 3)).normalize()
        .premultiply(parent.getWorldQuaternion(this.parentRotation)).premultiply(this.rotation.copy(this.stageRotation).invert())
      return
    }
    if (lanes) this.offset.set(value(lanes.offsetX, frame, this.f.position[0]),
      value(lanes.offsetY, frame, this.f.position[1]), value(lanes.offsetZ, frame, this.f.position[2]))
    if (!previous?.enabled) {
      out.pos.copy(this.offset).applyMatrix4(this.local)
      out.rot.copy(this.targetQ).multiply(this.relative).normalize()
      return
    }
    this.inverse.copy(this.local).invert()
    out.pos.copy(previous.pos).applyMatrix4(this.inverse)
      .lerp(this.offset, clamp01(value(lanes?.positionPower, frame, this.f.positionPower)) * fraction)
      .clamp(this.min, this.max).applyMatrix4(this.local)
    if (this.f.fixY) {
      this.direction.copy(this.forward).transformDirection(this.local)
      this.direction.y = 0
      if (this.direction.lengthSq())
        this.targetQ.setFromRotationMatrix(this.inverse.lookAt(this.direction, zero, up)).multiply(this.initial)
      else this.targetQ.copy(this.initial)
    } else this.targetQ.multiply(this.relative)
    const t = clamp01(value(lanes?.rotationPower, frame, this.f.rotationPower)) * fraction
    this.previousQ.copy(previous.rot)
    const sign = previous.rot.dot(this.targetQ) < 0 ? -1 : 1
    const a = this.previousQ, b = this.targetQ
    out.rot.set(a.x*(1-t)+sign*b.x*t, a.y*(1-t)+sign*b.y*t,
      a.z*(1-t)+sign*b.z*t, a.w*(1-t)+sign*b.w*t).normalize()
  }
  record() {
    const next = pose()
    this.advance(next, this.frames.length, this.frames.at(-1))
    this.frames.push(next)
  }
  apply(frame: number, fraction: number) {
    const prev = this.frames[frame]
    let result = prev
    if (fraction > 1e-5) {
      this.advance(this.live, frame + fraction, prev, fraction)
      result = this.live
    }
    const parent = this.node.parent
    if (!parent) return
    this.stage.updateWorldMatrix(true, false)
    parent.updateWorldMatrix(true, false)
    this.inverse.copy(parent.matrixWorld).invert().multiply(this.stage.matrixWorld)
    this.node.position.copy(result.pos).applyMatrix4(this.inverse)
    parent.getWorldQuaternion(this.parentRotation).invert()
    this.node.quaternion.copy(this.parentRotation).multiply(this.stage.getWorldQuaternion(this.stageRotation)).multiply(result.rot)
    if (this.lanes?.localScale) vector(this.node.scale, this.lanes.localScale, (frame + fraction) * 60 / ticksPerSecond, this.restScale)
    this.node.updateWorldMatrix(false, true)
  }
  restore() {
    this.node.position.copy(this.restPosition)
    this.node.scale.copy(this.restScale)
    this.node.quaternion.copy(this.restRotation)
    this.node.updateWorldMatrix(true, true)
  }
}
const zero = new Vector3(), up = new Vector3(0,1,0)

export class ExHaloMotion {
  private tracks: HaloTrack[] = []
  private count = 0
  constructor(stage: Object3D, models: StudioModel[], shot?: string) {
    for (const model of new Set(models)) {
      model.root.traverse(obj => {
        const list = authored[rawName(obj)]
        if (!Array.isArray(list)) return
        for (const f of list) {
          const node = pathNode(obj, f.node), target = pathNode(obj, f.target)
          if (node && target) {
            const lanes = shot && f.node.length === 1 && f.node[0] === 'HaloRoot' ? curves[shot] : undefined
            this.tracks.push(new HaloTrack(node, target, stage, f, model.exActivationSpans(shot, node), lanes))
          }
        }
      })
    }
  }
  /** Recreate skipped integer ticks once per clip and cast. Pausing does not advance the follower. */
  prepare(time: number, sample: (time: number) => void, checkpoint: () => () => void) {
    if (!this.tracks.length) return
    const tick = Math.max(0, time * ticksPerSecond)
    const needed = Math.ceil(tick - 1e-5)
    if (this.count >= needed) return
    const restore = checkpoint()
    try {
      for (; this.count < needed; this.count++) {
        sample(this.count / ticksPerSecond)
        for (const track of this.tracks) track.record()
      }
    } finally {
      restore()
    }
  }
  apply(time: number) {
    if (!this.tracks.length) return
    const tick = Math.max(0, time * ticksPerSecond), frame = Math.floor(tick + 1e-5)
    if (this.count === frame) {
      for (const track of this.tracks) track.record()
      this.count++
    }
    for (const track of this.tracks) track.apply(frame, Math.max(0,tick-frame))
  }
  restore() {
    for (const track of this.tracks) track.restore()
  }
}
