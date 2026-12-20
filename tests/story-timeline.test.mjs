import test from 'node:test'
import assert from 'node:assert/strict'
import {
  attachedStoryTimelineDetails,
  captureStoryTimeline,
  detachStoryTimeline,
  storyTimelineGraph,
  storyTimelineSnapshot,
  syncStoryTimeline,
  timelineRuntimeProbe,
} from '../src/services/storyTimeline.ts'

const OP = 'scene/twinsturret-highlander-mg-op'
const PHASE = 'scene/twinsturret-highlander-mg-phasechange'
const D = 14.666666666666666
const baseState = (overrides = {}) => ({
  time: 0, duration: D, trimStart: 0, trimEnd: 1, speed: 1, loop: false, seekRevision: 1, ...overrides,
})
const signature = (list) => list.map((d) => [d.type, d.clipId ?? d.cueId ?? d.reason, Math.round(d.time * 1e6) / 1e6])
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps

test('scene registry maps the two Highlander performances to their source graphs', () => {
  const op = storyTimelineGraph(OP)
  const phase = storyTimelineGraph(PHASE)
  assert.equal(op.root, 'Timeline_TwinsTurret_highlander_MG_OP')
  assert.equal(phase.root, 'Timeline_TwinsTurret_highlander_MG_Phasechange')
  assert.deepEqual(Object.keys(phase.directors), [
    'Timeline_TwinsTurret_highlander_MG_Phasechange',
    'Timeline_TwinsTurret_highlander_MG_Phasechange_Squad',
  ])
  assert.equal(storyTimelineGraph('scene/not-a-timeline'), undefined)
  assert.equal(storyTimelineGraph(undefined), undefined)
})

test('preview sync advances the attached runtime, seeks without dispatch on scrubs and rebuilds on trim', () => {
  detachStoryTimeline()
  let state = baseState()
  let runtime = syncStoryTimeline(PHASE, state)
  assert.ok(runtime)
  assert.equal(attachedStoryTimelineDetails().scene, PHASE)
  assert.equal(runtime.issues.length, 0)
  runtime.play()
  for (let i = 1; i <= 124; i++) runtime.advance(1 / 60)
  assert.ok(close(runtime.time, 124 / 60, 1e-9))
  const activation = runtime.log.find((d) => d.type === 'activate' && d.clipId === 34081)
  assert.ok(activation)
  assert.equal(activation.frame, 124)
  assert.ok(close(activation.emittedAt, 124 / 60, 1e-9))

  // Store time follows the runtime: no seek, no extra dispatch.
  const logLength = runtime.log.length
  state = { ...state, time: runtime.time }
  const same = syncStoryTimeline(PHASE, state)
  assert.equal(same, runtime)
  assert.equal(runtime.log.length, logLength)

  // A store seek bumps seekRevision: restore at 4 s, no replay, paused.
  state = { ...state, time: 4, seekRevision: 2 }
  const afterSeek = syncStoryTimeline(PHASE, state)
  assert.equal(afterSeek, runtime)
  assert.equal(runtime.time, 4)
  assert.equal(runtime.playing, false)
  assert.equal(runtime.log.length, logLength)
  assert.equal(runtime.activeInstances().length, runtime.sample().active.length)
  assert.ok(runtime.activeInstances().some((i) => i.clipId === 34081 && i.restored))

  // Play resumes from 4 s; already-restored clips are not activated again.
  runtime.play()
  while (runtime.playing) runtime.advance(1 / 60)
  assert.equal(runtime.ended, true)
  assert.equal(runtime.activeInstances().length, 0)
  assert.ok(!runtime.log.slice(logLength).some((d) => d.type === 'activate' && d.clipId === 34081))

  // Trim window change rebuilds the runtime at the store time inside the new range.
  state = { ...state, time: 4, trimStart: 0.25, seekRevision: 3 }
  const rebuilt = syncStoryTimeline(PHASE, state)
  assert.ok(rebuilt)
  assert.notEqual(rebuilt, runtime)
  const details = attachedStoryTimelineDetails()
  assert.ok(close(details.rangeStart, 0.25 * D))
  assert.ok(close(details.rangeEnd, D))
  assert.equal(rebuilt.time, 4)
  assert.equal(rebuilt.log.length, 0)
  // A scene without a graph detaches the runtime.
  assert.equal(syncStoryTimeline('scene/not-a-timeline', state), undefined)
  assert.equal(attachedStoryTimelineDetails(), undefined)
  detachStoryTimeline()
})

test('export capture follows absolute director time and matches the preview dispatch sequence', () => {
  // Preview reference: probe an isolated runtime at 60 fps.
  const graph = storyTimelineGraph(PHASE)
  const reference = timelineRuntimeProbe(graph, { fps: 60, loop: false })
  reference.seek(0)
  reference.play()
  const previewTicks = []
  for (let i = 0; i < 880; i++) previewTicks.push(reference.advance(1 / 60))
  const previewLog = reference.log
  assert.equal(previewLog.filter((d) => d.type === 'activate').length, 19)
  assert.equal(reference.ended, true)

  // Export path: the same graph through captureStoryTimeline (no runtime probe).
  detachStoryTimeline()
  const state = baseState({ time: 0, loop: true, seekRevision: 1 })
  syncStoryTimeline(PHASE, state)
  const runtime = attachedStoryTimelineDetails().runtime
  runtime.seek(0)
  runtime.pause()
  // Palette probes and explicit resets seek without dispatch.
  captureStoryTimeline(PHASE, state, 8, false)
  assert.equal(runtime.log.length, 0)
  captureStoryTimeline(PHASE, state, 0, false)
  assert.equal(runtime.log.length, 0)
  assert.equal(runtime.activeInstances().length, runtime.sample().active.length)

  const step = 1 / 60
  for (let i = 0; i < 880; i++) {
    captureStoryTimeline(PHASE, state, 0 + i * step, i > 0)
  }
  assert.ok(close(runtime.time, 879 / 60, 1e-9))
  // Capture forces a single pass over the trimmed range even when the store loops.
  assert.equal(runtime.loop, false)
  // Output frames cover [0, 879/60]; the preview reference also stepped to the
  // exclusive end at 880/60, so only compare boundaries inside the output range.
  assert.deepEqual(signature(runtime.log), signature(previewLog.filter((d) => d.time <= 879 / 60 + 1e-6)))
  assert.equal(runtime.activeInstances().length, runtime.sample().active.length)
  const on = runtime.log.find((d) => d.type === 'activate' && d.clipId === 34081)
  const off = runtime.log.find((d) => d.type === 'deactivate' && d.clipId === 34081)
  assert.equal(on.frame, 124)
  assert.equal(off.frame, 450)
  // After capture the preview sync restores the store state without dispatch.
  const logLength = runtime.log.length
  const resumed = syncStoryTimeline(PHASE, { ...state, time: 0 })
  assert.equal(resumed, runtime)
  assert.equal(runtime.time, 0)
  assert.equal(runtime.playing, false)
  assert.equal(runtime.log.length, logLength)
  assert.equal(runtime.loop, true)
  assert.equal(runtime.activeInstances().length, runtime.sample().active.length)
  detachStoryTimeline()

  // Speed 2 export: step in director time is 2/60 per frame; events keep their due frame.
  const fastState = baseState({ time: 0, loop: true, speed: 2, seekRevision: 1 })
  syncStoryTimeline(PHASE, fastState)
  const fast = attachedStoryTimelineDetails().runtime
  fast.seek(0)
  fast.pause()
  for (let i = 0; i < 440; i++) captureStoryTimeline(PHASE, fastState, (i * 2) / 60, i > 0)
  const fastOn = fast.log.find((d) => d.type === 'activate' && d.clipId === 34081)
  assert.ok(fastOn)
  assert.equal(fastOn.frame, 62)
  detachStoryTimeline()
})

test('storyTimelineSnapshot reports the attached live state and detach clears it', () => {
  detachStoryTimeline()
  assert.equal(storyTimelineSnapshot(), null)
  const state = baseState({ time: 0 })
  const runtime = syncStoryTimeline(PHASE, state)
  runtime.play()
  runtime.advance(5)
  const snapshot = storyTimelineSnapshot()
  assert.equal(snapshot.scene, PHASE)
  assert.equal(snapshot.scene, PHASE)
  assert.ok(snapshot.time > 4.9 && snapshot.time < 5.1)
  assert.equal(snapshot.speed, 1)
  assert.equal(snapshot.playing, true)
  assert.deepEqual(snapshot.issues, [])
  assert.ok(snapshot.directors.some((d) => d.id.endsWith('_Squad') && d.via?.clipId === 34091))
  assert.ok(snapshot.active.some((a) => a.clipId === 34081))
  assert.ok(snapshot.activeInstances.length > 0)
  assert.equal(snapshot.logLength, runtime.log.length)
  assert.ok(snapshot.log.length > 0)
  // Returned snapshot objects are copies: mutating them cannot alter the runtime.
  snapshot.active.length = 0
  snapshot.log.length = 0
  assert.ok(runtime.sample().active.length > 0)
  detachStoryTimeline(runtime)
  assert.equal(storyTimelineSnapshot(), null)
  assert.equal(runtime.activeInstances().length, 0)
})

test('timelineRuntimeProbe diagnoses malformed data and runs a valid subset without hanging', () => {
  const graph = {
    root: 'probe',
    directors: {
      probe: {
        duration: 2, targets: ['seat-1'],
        tracks: [
          { id: 'control', kind: 'control', clips: [
            { id: 'ok', start: 0, duration: 1, target: 'seat-1', kind: 'control' },
            { id: 'ghost', start: 0.2, duration: 1, target: 'missing-seat', kind: 'control' },
            { id: 'zero', start: 0.3, duration: 0, target: 'seat-1', kind: 'control' },
            { id: 'empty', start: 0.4, duration: 1, kind: 'animation', empty: true },
          ] },
        ],
      },
    },
  }
  const probe = timelineRuntimeProbe(graph, { fps: 60 })
  const byClip = Object.fromEntries(probe.issues.map((i) => [i.clipId, i.code]))
  assert.equal(byClip.ghost, 'missing_target')
  assert.equal(byClip.zero, 'zero_duration')
  assert.equal(byClip.empty, 'empty_animation')
  probe.seek(0)
  probe.play()
  let ticks = 0
  while (probe.playing && ticks < 500) { probe.advance(1 / 60); ticks++ }
  assert.equal(ticks, 120)
  assert.equal(probe.ended, true)
  assert.deepEqual(probe.log.filter((d) => d.type === 'activate').map((d) => d.clipId), ['ok'])
  assert.equal(probe.activeInstances().length, 0)
  // The probe is isolated from the attached live runtime.
  assert.equal(storyTimelineSnapshot(), null)
})
