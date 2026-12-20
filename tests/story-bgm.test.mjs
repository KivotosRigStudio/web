import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  bgmCueAt,
  bgmCuesCrossed,
  bgmSourceTimeAt,
  bgmStateAt,
  loopRegion,
  sortBgmCues,
} from '../src/engine/StoryBgm.ts'

const data = JSON.parse(fs.readFileSync(new URL('../src/data/storyBgm.json', import.meta.url), 'utf8'))
const configs = data.configs
const cutCues = sortBgmCues(data.timelineCues['1354428'])
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps

test('P6.2: cutscene 1354428 switches to 10029 at 57.23333 and mutes at 87.76667', () => {
  assert.equal(cutCues.length, 2)
  assert.equal(cutCues[0].bgmId, 10029)
  assert.equal(cutCues[1].bgmId, 999)
  assert.ok(close(cutCues[0].start, 57.23333))
  assert.ok(close(cutCues[1].start, 87.76666666666667))
  // Before the first cue there is no BGM cue at all.
  assert.equal(bgmStateAt(cutCues, configs, 57.23332).action, 'none')
  // First cue: 10029 Theme_314_Short2, plays with volume 1.
  const play = bgmStateAt(cutCues, configs, 57.23333)
  assert.equal(play.bgmId, 10029)
  assert.equal(play.action, 'play')
  assert.equal(play.config.name, 'Theme_314_Short2.ogg')
  assert.equal(play.volume, 1)
  assert.ok(close(play.transition, 0.20000000298023224))
  // Still 10029 just before the cut.
  const still = bgmStateAt(cutCues, configs, 87.76666666666667 - 1e-4)
  assert.equal(still.bgmId, 10029)
  assert.equal(still.action, 'play')
  // At 87.76667: Mute.ogg, volume 0, action mute.
  const mute = bgmStateAt(cutCues, configs, 87.76666666666667)
  assert.equal(mute.bgmId, 999)
  assert.equal(mute.action, 'mute')
  assert.equal(mute.volume, 0)
  assert.equal(mute.config.name, 'Mute.ogg')
  // Mute persists after the last cue's clip stop (no automatic unmute).
  assert.equal(bgmStateAt(cutCues, configs, 95).action, 'mute')
  // Forward crossing lists both cues in (from,to].
  assert.deepEqual(bgmCuesCrossed(cutCues, 57.23333, 95).map((c) => c.bgmId), [999])
  assert.deepEqual(bgmCuesCrossed(cutCues, 0, 95).map((c) => c.bgmId), [10029, 999])
  assert.equal(bgmCueAt(cutCues, 0), undefined)
})

test('bgm_id 0 keeps the current music, unknown ids are reported missing', () => {
  const cues = [{ start: 0, bgmId: 10029 }, { start: 5, bgmId: 0 }, { start: 9, bgmId: 424242 }]
  const keep = bgmStateAt(cues, configs, 6)
  assert.equal(keep.action, 'keep')
  assert.equal(keep.bgmId, 0)
  assert.equal(keep.config, undefined)
  // State does not fabricate a track for a bgm_id 0 row.
  assert.equal(keep.volume, 1)
  const missing = bgmStateAt(cues, configs, 10)
  assert.equal(missing.action, 'missing')
  assert.equal(missing.bgmId, 424242)
  assert.equal(missing.volume, 0)
  // 999 is always mute even if a caller passes a nonzero cue volume.
  const forced = bgmStateAt([{ start: 0, bgmId: 999, volume: 1 }], configs, 1)
  assert.equal(forced.action, 'mute')
  assert.equal(forced.volume, 0)
})

test('loop regions follow bgm_map: manual loop, file loop, 10000 exception and abnormal lengths', () => {
  assert.equal(loopRegion(configs['10000']), null) // source loop disabled for id 10000
  const theme9 = loopRegion(configs['9'])
  assert.ok(theme9 && !theme9.manual)
  assert.equal(theme9.begin, 0)
  assert.ok(close(theme9.end, configs['9'].duration))
  const r257 = loopRegion(configs['257'])
  assert.ok(r257 && r257.manual)
  assert.ok(close(r257.begin, 15.530666411916416))
  assert.ok(close(r257.end, 122.37999725341797))
  assert.ok(configs['257'].timingNote === 'end_after_file')
  const r1502 = loopRegion(configs['1502'])
  assert.ok(close(r1502.begin, 53.634667457143465))
  assert.ok(close(r1502.end, 110.36299896240234))
  const r10027 = loopRegion(configs['10027'])
  assert.ok(close(r10027.begin, 8.816666663686435))
  assert.ok(close(r10027.end, configs['10027'].duration))
  assert.equal(configs['10027'].timingNote, 'end_from_file')
  // transition larger than loop_end: the source values are kept as-is.
  assert.ok(close(loopRegion(configs['90001']).end, 0.6660000085830688))
  assert.equal(configs['90001'].timingNote, 'transition_before_start')
  // 10029 (Theme_314_Short2) loops over the whole file because sourceLoop is true.
  const r10029 = loopRegion(configs['10029'])
  assert.ok(r10029 && !r10029.manual && r10029.begin === 0 && close(r10029.end, configs['10029'].duration))
})

test('source-time/cycle for loop regions and non-looping 10000', () => {
  // 10029 full-file loop: duration 30.388594.
  const c10029 = configs['10029']
  const before = bgmSourceTimeAt({ start: 0 }, c10029, 10)
  assert.ok(close(before.sourceTime, 10) && before.cycle === 0 && !before.ended)
  const wrapped = bgmSourceTimeAt({ start: 0 }, c10029, c10029.duration + 0.5)
  assert.ok(close(wrapped.sourceTime, 0.5, 1e-5))
  assert.equal(wrapped.cycle, 1)
  assert.equal(wrapped.inLoop, true)
  // 10000 never loops: clamps at duration and reports ended.
  const c10000 = configs['10000']
  const ended = bgmSourceTimeAt({ start: 0 }, c10000, c10000.duration + 5)
  assert.equal(ended.ended, true)
  assert.ok(close(ended.sourceTime, c10000.duration))
  // manual loop starts repeating after scheduled_end
  const c257 = configs['257']
  const end = c257.scheduledEnd
  const atEnd = bgmSourceTimeAt({ start: 0 }, c257, end)
  assert.equal(atEnd.cycle, 1)
  assert.ok(close(atEnd.sourceTime, c257.scheduledBegin))
  const span = c257.scheduledEnd - c257.scheduledBegin
  const mid = bgmSourceTimeAt({ start: 0 }, c257, end + span * 2.5)
  assert.equal(mid.cycle, 3)
  assert.ok(close(mid.sourceTime, c257.scheduledBegin + span * 0.5, 1e-5))
  // cue offset: elapsed is measured from cue.start, negative elapsed clamps to 0
  assert.equal(bgmSourceTimeAt({ start: 100 }, c10029, 99).sourceTime, 0)
})

test('story BGM fixtures keep the source line order and mute/play actions', () => {
  assert.equal(data.storyCues['11000'].length, 8)
  assert.deepEqual(data.storyCues['11000'].map((c) => [c.line, c.bgmId, c.action]), [
    [1, 999, 'mute'], [15, 10034, 'play'], [85, 999, 'mute'], [91, 9, 'play'],
    [107, 999, 'mute'], [109, 11, 'play'], [203, 999, 'mute'], [205, 29, 'play'],
  ])
  assert.equal(data.storyCues['10013060'].length, 8)
  assert.equal(data.storyCues['10052155'].length, 4)
  assert.deepEqual(data.storyCues['10052155'].map((c) => [c.line, c.bgmId]), [[4, 999], [27, 65], [150, 999], [157, 312]])
})
