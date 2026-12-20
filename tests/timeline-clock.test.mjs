import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  TimelineRuntime,
  prepareTimeline,
  sampleTimeline,
  sampleClipAt,
  stepPlaybackClock,
  firstFrameAtOrAfter,
  frameTimeAt,
  eventFrameAt,
} from '../src/engine/TimelineClock.ts'

const fixture = JSON.parse(fs.readFileSync(new URL('../src/data/storyTimelines.json', import.meta.url), 'utf8'))
const OP = fixture.graphs.op
const PHASE = fixture.graphs.phasechange
const EPS = 1e-9
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps
const ids = (prepared, graph) => new Set(prepared.directors[graph.root].clips.map((c) => c.clip.id))
const dispatched = (ticks) => ticks.flatMap((tick) => tick.dispatches)
const signature = (list) => list.map((d) => [d.type, d.clipId ?? d.cueId ?? d.reason, Math.round(d.time * 1e6) / 1e6])

function frameRun(rt, fps, seconds) {
  const ticks = []
  const limit = Math.ceil(seconds * fps) + 2
  for (let i = 0; i < limit; i++) {
    ticks.push(rt.advance(1 / fps))
    if (!rt.playing) break
  }
  return ticks
}

test('P1.1 clip windows: half-open start/end, mute inheritance and child director time', () => {
  const prepared = prepareTimeline(PHASE)
  assert.equal(prepared.issues.length, 0)
  const root = prepared.directors[PHASE.root]
  assert.equal(root.clips.length, 19) // 22 source clips minus 3 on muted tracks
  assert.deepEqual(root.clips.filter((c) => c.clip.id === 34078 || c.clip.id === 34079).length, 0)

  // FX_Speedline_01 (34078, 34079) is on the muted track 5027163. Never active.
  for (let frame = 0; frame <= 880; frame++) {
    const sample = sampleTimeline(prepared, frame / 60)
    assert.ok(!sample.active.some((a) => a.clipId === 34078 || a.clipId === 34079), 'muted speedline at frame ' + frame)
  }
  // FX_Speedline_02 (34081): start 2.066666666666667, end 7.500000000000001.
  const activeFrames = []
  for (let frame = 0; frame <= 880; frame++) {
    const sample = sampleTimeline(prepared, frame / 60)
    if (sample.active.some((a) => a.clipId === 34081)) activeFrames.push(frame)
  }
  assert.equal(activeFrames[0], 124)
  assert.equal(activeFrames.at(-1), 449)
  assert.equal(activeFrames.length, 326)
  assert.ok(!sampleTimeline(prepared, 123 / 60).active.some((a) => a.clipId === 34081))
  assert.ok(sampleTimeline(prepared, 124 / 60).active.some((a) => a.clipId === 34081))
  assert.ok(sampleTimeline(prepared, 449 / 60).active.some((a) => a.clipId === 34081))
  assert.ok(!sampleTimeline(prepared, 450 / 60).active.some((a) => a.clipId === 34081))
  const atStart = sampleTimeline(prepared, 124 / 60).active.find((a) => a.clipId === 34081)
  assert.ok(close(atStart.localTime, 0, 1e-6))
  const atLast = sampleTimeline(prepared, 449 / 60).active.find((a) => a.clipId === 34081)
  assert.ok(close(atLast.localTime, (449 - 124) / 60, 1e-6))

  // Main director -> Phasechange_Squad via clip 34091 (start 0, duration 14.666666666666666).
  const start = sampleTimeline(prepared, 0)
  assert.deepEqual(start.directors.map((d) => d.id), [PHASE.root, 'Timeline_TwinsTurret_highlander_MG_Phasechange_Squad'])
  const squadAtStart = start.directors[1]
  assert.deepEqual(squadAtStart.via, { trackId: 5027159, clipId: 34091 })
  const mid = sampleTimeline(prepared, 5)
  assert.ok(close(mid.directors[1].localTime, 5))
  assert.equal(mid.active.filter((a) => a.directorId === squadAtStart.id).length, 4) // four Squad animator clips
  const lastFrame = sampleTimeline(prepared, 879 / 60)
  assert.ok(close(lastFrame.directors[1].localTime, 879 / 60))
  const end = sampleTimeline(prepared, 14.666666666666)
  assert.deepEqual(end.directors.map((d) => d.id), [PHASE.root]) // child is inactive at the exclusive end
  assert.equal(end.active.length, 0)
  const rt = new TimelineRuntime(PHASE, { fps: 60 })
  rt.seek(14.666666666666)
  assert.equal(rt.ended, true)
  assert.equal(rt.activeInstances().length, 0)

  // OP: Float32 start offsets (≈2.36e-16) must not hide clips on frame 0.
  const opPrepared = prepareTimeline(OP)
  assert.equal(opPrepared.issues.length, 0)
  const opStart = sampleTimeline(opPrepared, 0)
  assert.ok(opStart.active.some((a) => a.clipId === 34052 && a.kind === 'animation'))
  assert.ok(opStart.active.some((a) => a.clipId === 34053))
  assert.ok(opStart.directors.some((d) => d.id === 'Timeline_TwinsTurret_highlander_MG_OP_Squad'))
  // A clip fully inside the timeline: 34057 starts at 52/60 and ends at 4.0.
  const op = opPrepared
  assert.equal(firstFrameAtOrAfter(0.8666666666666667, 60), 52)
  assert.ok(!sampleTimeline(op, 51 / 60).active.some((a) => a.clipId === 34057))
  assert.ok(sampleTimeline(op, 52 / 60).active.some((a) => a.clipId === 34057))
  assert.ok(sampleTimeline(op, 239 / 60).active.some((a) => a.clipId === 34057))
  assert.ok(!sampleTimeline(op, 240 / 60).active.some((a) => a.clipId === 34057))
  const opEnd = sampleTimeline(op, 5.333333333332)
  assert.deepEqual(opEnd.directors.map((d) => d.id), [OP.root])
  assert.equal(opEnd.active.length, 0)
})

test('P1.2 continuous playback fires each crossed boundary once and leaves no instances', () => {
  const prepared = prepareTimeline(PHASE)
  const usable = [...ids(prepared, PHASE)].sort()
  const rt = new TimelineRuntime(PHASE, { fps: 60 })
  rt.seek(0)
  rt.play()
  const ticks = frameRun(rt, 60, 20)
  assert.equal(ticks.length, 880)
  assert.equal(rt.ended, true)
  assert.equal(rt.playing, false)
  assert.ok(close(rt.time, 14.666666666666, 1e-9))
  const all = dispatched(ticks)
  const activates = all.filter((d) => d.type === 'activate')
  const deactivates = all.filter((d) => d.type === 'deactivate')
  assert.deepEqual(activates.map((d) => d.clipId).sort(), usable)
  assert.deepEqual(deactivates.map((d) => d.clipId).sort(), usable)
  // Muted clips never dispatch either.
  assert.ok(!all.some((d) => d.clipId === 34074 || d.clipId === 34078 || d.clipId === 34079))
  // Speedline_02 activation and deactivation land on the first due frame.
  const fxOn = activates.find((d) => d.clipId === 34081)
  const fxOff = deactivates.find((d) => d.clipId === 34081)
  assert.equal(fxOn.frame, 124)
  assert.equal(fxOff.frame, 450)
  assert.ok(close(fxOn.time, 2.066666666666667))
  assert.ok(close(fxOff.time, 7.500000000000001, 1e-9))
  // Each activation carries an instance id, and that instance is released by the matching deactivate.
  assert.ok(fxOn.instanceId && fxOn.instanceId === fxOff.instanceId)
  assert.equal(rt.activeInstances().length, 0)
  assert.ok(rt.instances.every((i) => i.releasedAt !== undefined))
  // Every instance ever created is accounted for; child clips are reconciled without dispatch.
  const activeEver = new Set(rt.instances.map((i) => i.id))
  assert.equal(activeEver.size, rt.instances.length)

  // Pause: a paused clock emits nothing and does not advance.
  const paused = new TimelineRuntime(PHASE, { fps: 60 })
  paused.seek(2)
  paused.play()
  paused.advance(0.1)
  paused.pause()
  const frozen = paused.time
  const frozenLog = paused.log.length
  const frozenFired = paused.fired.length
  for (let i = 0; i < 5; i++) {
    const tick = paused.advance(1)
    assert.equal(tick.dispatches.length, 0)
    assert.equal(tick.from, frozen)
    assert.equal(tick.to, frozen)
  }
  assert.equal(paused.time, frozen)
  assert.equal(paused.log.length, frozenLog)
  assert.equal(paused.fired.length, frozenFired)
  paused.play()
  paused.advance(12.6)
  assert.equal(paused.ended, true)
  assert.equal(paused.activeInstances().length, 0)

  // One large step across many boundaries == frame stepping to the same time.
  const ref = new TimelineRuntime(PHASE, { fps: 60 })
  ref.seek(0)
  ref.play()
  const refTicks = []
  for (let i = 0; i < 720; i++) refTicks.push(ref.advance(1 / 60))
  const refDispatches = dispatched(refTicks).filter((d) => d.time <= 12 + 1e-6)
  const jump = new TimelineRuntime(PHASE, { fps: 60 })
  jump.seek(0)
  jump.play()
  const jumped = jump.advance(12)
  assert.ok(close(jump.time, 12, 1e-6))
  assert.deepEqual(signature(jumped.dispatches), signature(refDispatches))
  jump.advance(10)
  assert.equal(jump.ended, true)
  assert.deepEqual(signature(jump.log), signature(dispatched(ticks)))

  // Rewind: restore active state at 4 s, never replay skipped cues/activations,
  // then forward crossing fires only what lies ahead.
  const rewind = new TimelineRuntime(PHASE, { fps: 60 })
  rewind.seek(0)
  rewind.play()
  frameRun(rewind, 60, 20)
  const logBefore = rewind.log.length
  const firedBefore = rewind.fired.length
  rewind.seek(4)
  assert.equal(rewind.log.length, logBefore)
  assert.equal(rewind.fired.length, firedBefore)
  const restored = rewind.activeInstances()
  assert.equal(restored.length, rewind.sample().active.length)
  assert.ok(restored.some((i) => i.clipId === 34081 && i.restored))
  assert.ok(restored.some((i) => i.clipId === 34080 && i.restored))
  rewind.play()
  const resumed = []
  for (let i = 0; i < 900 && rewind.playing; i++) resumed.push(rewind.advance(1 / 60))
  const resumedAll = dispatched(resumed)
  assert.ok(!resumedAll.some((d) => d.type === 'activate' && d.clipId === 34081), 'restored clip re-activated')
  assert.ok(resumedAll.some((d) => d.type === 'deactivate' && d.clipId === 34081))
  for (const d of resumedAll.filter((d) => d.type === 'activate')) {
    assert.ok(!restored.some((i) => i.clipId === d.clipId), 'restored clip re-activated: ' + d.clipId)
  }
  assert.equal(rewind.ended, true)
  assert.equal(rewind.activeInstances().length, 0)
  // Back to 0 and play again: one more complete round of boundaries.
  const roundBefore = rewind.log.length
  rewind.seek(0)
  rewind.play()
  frameRun(rewind, 60, 20)
  const round = rewind.log.slice(roundBefore)
  assert.deepEqual(round.filter((d) => d.type === 'activate').map((d) => d.clipId).sort(), usable)
  assert.deepEqual(round.filter((d) => d.type === 'deactivate').map((d) => d.clipId).sort(), usable)
})

test('P1.3 speed changes do not change state at the same director time; frame due index is ceil', () => {
  const prepared = prepareTimeline(PHASE)
  for (const speed of [0.5, 1, 2]) {
    const rt = new TimelineRuntime(PHASE, { fps: 60, speed })
    rt.seek(0)
    rt.play()
    // Wall delta that lands exactly on director time 2.5, 5.0 and 9.4.
    for (const target of [2.5, 5.0, 9.4]) {
      rt.advance((target - rt.time) / speed)
      assert.ok(close(rt.time, target, 1e-9))
      const state = rt.sample()
      const reference = sampleTimeline(prepared, target)
      assert.deepEqual(state.active.map((a) => a.clipId).sort(), reference.active.map((a) => a.clipId).sort())
      assert.deepEqual(state.directors.map((d) => d.id), reference.directors.map((d) => d.id))
      for (let i = 0; i < state.active.length; i++) assert.ok(close(state.active[i].localTime, reference.active[i].localTime, 1e-9))
      for (let i = 0; i < state.directors.length; i++) assert.ok(close(state.directors[i].localTime, reference.directors[i].localTime, 1e-9))
    }
  }
  // Frame simulation at each speed: Speedline_02 activation lands on the first frame at/after 2.0666…
  for (const speed of [0.5, 1, 2]) {
    const rt = new TimelineRuntime(PHASE, { fps: 60, speed })
    rt.seek(0)
    rt.play()
    const due = eventFrameAt(2.066666666666667, 60, 0, speed)
    let firedAt = -1
    for (let frame = 0; frame < Math.ceil(880 / speed) + 5; frame++) {
      const tick = rt.advance(1 / 60)
      const hit = tick.dispatches.find((d) => d.type === 'activate' && d.clipId === 34081)
      if (hit) {
        firedAt = frame
        assert.equal(hit.frame, due)
        break
      }
    }
    assert.equal(firedAt, due - 1, 'speed ' + speed + ' fired at ' + firedAt + ' due ' + due)
  }
  // Frame-time helper: frame 124 at speed 1 reaches 2.066666…; frame 123 does not.
  assert.equal(firstFrameAtOrAfter(2.066666666666667, 60), 124)
  assert.ok(frameTimeAt(124, 60) >= 2.066666666666667 - 1e-9)
  assert.ok(frameTimeAt(123, 60) < 2.066666666666667 - 1e-9)
  assert.equal(eventFrameAt(2.066666666666667, 60, 0, 2), 62)
  assert.equal(eventFrameAt(2.066666666666667, 60, 0, 0.5), 248)
  assert.equal(eventFrameAt(2.066666666666667, 60, 2.066666666666667, 1), 0)
})

test('P1.4 missing target, empty animation and zero-duration object are diagnosed and never bound', () => {
  const graph = {
    root: 'director',
    directors: {
      director: {
        duration: 2,
        targets: ['seat-1'],
        tracks: [
          {
            id: 'seats', kind: 'control', name: 'seats',
            clips: [
              { id: 'valid', start: 0, duration: 1, target: 'seat-1', kind: 'control' },
              { id: 'missing-target', start: 0.25, duration: 1, target: 'gone', kind: 'control' },
              { id: 'zero', start: 0.5, duration: 0, target: 'seat-1', kind: 'control' },
              { id: 'empty-anim', start: 0.75, duration: 1, kind: 'animation', empty: true },
              { id: 'empty-source', start: 0.8, duration: 1, kind: 'animation', sourceDuration: 0 },
              { id: 'nan-start', start: NaN, duration: 1, kind: 'animation' },
              { id: 'negative', start: 0.9, duration: -1, kind: 'animation' },
            ],
          },
          {
            id: 'muted', kind: 'control', muted: true,
            clips: [{ id: 'muted-missing', start: 0, duration: 1, target: 'gone', kind: 'control' }],
          },
        ],
      },
    },
  }
  const prepared = prepareTimeline(graph)
  const codes = new Map(prepared.issues.map((i) => [i.clipId, i.code]))
  assert.equal(codes.get('missing-target'), 'missing_target')
  assert.equal(codes.get('zero'), 'zero_duration')
  assert.equal(codes.get('empty-anim'), 'empty_animation')
  assert.equal(codes.get('empty-source'), 'empty_animation')
  assert.equal(codes.get('nan-start'), 'invalid_time')
  assert.equal(codes.get('negative'), 'invalid_duration')
  assert.ok(!codes.has('valid'))
  assert.ok(!codes.has('muted-missing'), 'muted track clips are excluded, not diagnosed')
  const missing = prepared.issues.find((i) => i.clipId === 'missing-target')
  assert.equal(missing.directorId, 'director')
  assert.equal(missing.trackId, 'seats')
  assert.equal(missing.target, 'gone')
  assert.deepEqual(prepared.directors.director.clips.map((c) => c.clip.id), ['valid'])

  // Runtime: only the valid clip exists. It ends, releases, and never hangs.
  const rt = new TimelineRuntime(graph, { fps: 60 })
  rt.seek(0)
  assert.deepEqual(rt.activeInstances().map((i) => i.clipId), ['valid'])
  rt.play()
  const ticks = frameRun(rt, 60, 3)
  assert.equal(ticks.length, 120)
  assert.equal(rt.ended, true)
  const all = dispatched(ticks)
  assert.deepEqual(all.filter((d) => d.type === 'activate').map((d) => d.clipId), ['valid'])
  assert.deepEqual(all.filter((d) => d.type === 'deactivate').map((d) => d.clipId), ['valid'])
  assert.ok(!all.some((d) => d.target === 'gone'))
  assert.ok(!rt.sample().active.some((a) => a.target === 'gone'))
  assert.equal(rt.activeInstances().length, 0)
  assert.equal(sampleClipAt({ id: 'z', start: 0, duration: 0 }, 0), null)
})

test('P1.2 scheduling details: same-time order, cues with lifetimes, seek restore and loop cycles', () => {
  const graph = {
    root: 'root',
    directors: {
      root: {
        duration: 10, targets: ['x'],
        tracks: [{
          id: 't', kind: 'control',
          clips: [
            { id: 'a', start: 1, duration: 4, target: 'x', kind: 'control' },
            { id: 'b', start: 5, duration: 3, target: 'x', kind: 'control' },
          ],
        }],
        cues: [
          { id: 'sound-1', time: 2, kind: 'audio', target: 'x' },
          { id: 'sound-2', time: 2, kind: 'audio', target: 'x' },
          { id: 'burst', time: 1, kind: 'fx', target: 'x', duration: 2 },
        ],
      },
    },
  }
  // Order at equal times: deactivate -> release-cue -> activate -> cue; source order within a kind.
  const rt = new TimelineRuntime(graph, { fps: 60 })
  rt.seek(0)
  rt.play()
  const jumped = rt.advance(10)
  assert.deepEqual(
    signature(jumped.dispatches.filter((d) => d.time >= 0.99 && d.time <= 2.01)),
    [
      ['activate', 'a', 1], ['cue', 'burst', 1], ['cue', 'sound-1', 2], ['cue', 'sound-2', 2],
    ],
  )
  assert.ok(signature(jumped.dispatches).some((row) => row[0] === 'release' && row[1] === 'burst' && row[2] === 3))
  const at5 = jumped.dispatches.filter((d) => close(d.time, 5))
  assert.deepEqual(at5.map((d) => d.type), ['deactivate', 'activate'])
  assert.deepEqual(at5.map((d) => d.clipId), ['a', 'b'])
  assert.equal(rt.ended, true)
  assert.equal(rt.fired.length, 3)
  assert.deepEqual(rt.fired.map((f) => f.cueId), ['burst', 'sound-1', 'sound-2'])
  assert.deepEqual(rt.fired.map((f) => f.cycle), [0, 0, 0])
  assert.ok(rt.fired.every((f) => typeof f.time === 'number' && typeof f.emittedAt === 'number'))
  assert.ok(rt.fired[0].instanceId, 'duration cue owns an instance')
  assert.equal(rt.fired[1].instanceId, undefined)
  assert.equal(rt.activeInstances().length, 0)

  // Seek to 1.5: the burst (1..3) is restored as a live instance, but not re-fired.
  const seek = new TimelineRuntime(graph, { fps: 60 })
  seek.seek(1.5)
  const restored = seek.activeInstances()
  assert.ok(restored.some((i) => i.clipId === 'a' && i.restored))
  assert.ok(restored.some((i) => i.cueId === 'burst' && i.restored))
  assert.equal(seek.fired.length, 0)
  assert.equal(seek.log.length, 0)
  seek.play()
  seek.advance(1.4) // to 2.9: only the 2.0 one-shots are ahead
  assert.deepEqual(seek.fired.map((f) => f.cueId), ['sound-1', 'sound-2'])
  assert.ok(seek.activeInstances().some((i) => i.cueId === 'burst'))
  seek.advance(0.2) // to 3.1: restored burst expires at 3
  assert.ok(!seek.activeInstances().some((i) => i.cueId === 'burst'))

  // Loop: cues and clip boundaries fire once per cycle with an incrementing cycle index.
  const looped = {
    root: 'loop',
    directors: {
      loop: {
        duration: 2, targets: ['y'],
        tracks: [{ id: 'lt', kind: 'control', clips: [
          { id: 'la', start: 0, duration: 1, target: 'y', kind: 'control' },
          { id: 'lb', start: 1, duration: 1, target: 'y', kind: 'control' },
        ] }],
        cues: [{ id: 'ping', time: 0.5, kind: 'notification' }],
      },
    },
  }
  const loop = new TimelineRuntime(looped, { fps: 60, loop: true })
  loop.seek(0)
  loop.play()
  loop.advance(3)
  assert.ok(close(loop.time, 1, 1e-9))
  assert.equal(loop.cycle, 1)
  const cycles = loop.fired.map((f) => f.cycle)
  assert.deepEqual(cycles, [0, 1])
  const acts = loop.log.filter((d) => d.type === 'activate')
  assert.deepEqual(acts.map((d) => [d.clipId, d.cycle]), [['la', 0], ['lb', 0], ['la', 1], ['lb', 1]])
  assert.ok(loop.activeInstances().some((i) => i.clipId === 'lb'))
  assert.ok(!loop.activeInstances().some((i) => i.clipId === 'la'))
  loop.advance(1) // 1 -> 2 lands on the exclusive end, wraps to 0 of cycle 2
  assert.ok(close(loop.time, 0, 1e-9))
  assert.equal(loop.cycle, 2)
  assert.ok(loop.activeInstances().some((i) => i.clipId === 'la'))
  assert.ok(!loop.activeInstances().some((i) => i.clipId === 'lb'))
  loop.dispose()
  assert.equal(loop.activeInstances().length, 0)
})

test('clock stepping: loop wrap, end clamp and speed scaling', () => {
  const plain = stepPlaybackClock({ time: 2.5, dt: 0.2, speed: 1, start: 0, end: 3, loop: false })
  assert.ok(close(plain.time, 2.7))
  assert.equal(plain.ended, false)
  const clamped = stepPlaybackClock({ time: 2.9, dt: 0.2, speed: 1, start: 0, end: 3, loop: false })
  assert.equal(clamped.time, 3)
  assert.equal(clamped.ended, true)
  const wrapped = stepPlaybackClock({ time: 2.5, dt: 1, speed: 1, start: 0, end: 3, loop: true })
  assert.ok(close(wrapped.time, 0.5))
  assert.equal(wrapped.wrapped, true)
  assert.equal(wrapped.wraps, 1)
  assert.deepEqual(wrapped.segments.map((s) => [s.from, s.to, s.cycle]), [[2.5, 3, 0], [0, 0.5, 1]])
  const twice = stepPlaybackClock({ time: 0, dt: 7, speed: 1, start: 0, end: 3, loop: true })
  assert.ok(close(twice.time, 1))
  assert.equal(twice.wraps, 2)
  const fast = stepPlaybackClock({ time: 0, dt: 1, speed: 2, start: 0, end: 10, loop: false })
  assert.ok(close(fast.time, 2))
  // A speed change mid-play keeps the same director state at the moment of change.
  const rt = new TimelineRuntime(PHASE, { fps: 60 })
  rt.seek(3)
  const before = rt.sample()
  rt.setSpeed(2)
  assert.deepEqual(signature(rt.sample().active.map((a) => ({ type: 'a', clipId: a.clipId, time: a.localTime }))),
    signature(before.active.map((a) => ({ type: 'a', clipId: a.clipId, time: a.localTime }))))
  // Enabling loop after a completed run resumes from the range start with a new cycle.
  const done = new TimelineRuntime(PHASE, { fps: 60 })
  done.seek(0)
  done.play()
  done.advance(100)
  assert.equal(done.ended, true)
  done.setLoop(true)
  done.play()
  done.advance(0.5)
  assert.equal(done.ended, false)
  assert.ok(close(done.time, 0.5, 1e-9))
  assert.equal(done.cycle, 1)
})
