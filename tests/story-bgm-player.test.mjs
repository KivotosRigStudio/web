import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { StoryBgmPlayer } from '../src/engine/StoryBgmPlayer.ts'

const data = JSON.parse(fs.readFileSync(new URL('../src/data/storyBgm.json', import.meta.url), 'utf8'))
const configs = data.configs
const cutCues = data.timelineCues['1354428']

class FakeAudio {
  constructor() { this.src = ''; this.currentTime = 0; this.volume = 1; this.paused = true; this.playCalls = 0; this.pauseCalls = 0 }
  play() { this.paused = false; this.playCalls++; return Promise.resolve() }
  pause() { this.paused = true; this.pauseCalls++ }
}

function makePlayer(cues = cutCues) {
  const audio = new FakeAudio()
  let now = 0
  const scheduled = new Map()
  let nextId = 1
  const player = new StoryBgmPlayer(configs, cues, {
    createAudio: () => audio,
    now: () => now,
    schedule: (cb) => { const id = nextId++; scheduled.set(id, cb); return id },
    cancel: (id) => { scheduled.delete(id) },
  })
  return { player, audio, scheduled, setNow: (v) => { now = v }, advance: (ms) => { now += ms } }
}

test('StoryBgmPlayer follows 1354428 cues: none → 10029 Theme_314_Short2 → 999 mute', () => {
  const { player, audio, setNow, advance } = makePlayer()
  player.play(0)
  assert.equal(player.state().action, 'none')
  assert.equal(audio.paused, true)
  setNow(57.23333 * 1000)
  player.update()
  assert.equal(player.state().bgmId, 10029)
  assert.equal(player.state().action, 'play')
  assert.ok(audio.src.endsWith('/story-audio/audio/media_patch/331581568165082205_4127512924.ogg'), audio.src)
  assert.equal(audio.paused, false)
  assert.equal(audio.volume, 1)
  assert.ok(Math.abs(audio.currentTime) < 0.3)
  advance(5000)
  player.update()
  assert.ok(Math.abs(audio.currentTime - 5) < 0.3, 'source time tracks elapsed ' + audio.currentTime)
  // jump to the mute cue
  player.seek(87.76667)
  player.update()
  assert.equal(player.state().bgmId, 999)
  assert.equal(player.state().action, 'mute')
  assert.equal(audio.paused, true)
  assert.equal(audio.volume, 0)
  // back before the mute: resumes the play cue at its start
  player.seek(57.23333)
  player.update()
  assert.equal(player.state().action, 'play')
  assert.equal(audio.paused, false)
  assert.ok(Math.abs(audio.currentTime) < 0.3)
  // pause freezes the transport clock and pauses the element
  player.pause()
  const frozen = player.time
  advance(1000)
  assert.equal(player.time, frozen)
  assert.equal(audio.paused, true)
})

test('StoryBgmPlayer loop wrap and non-loop 10000 are reflected in the audio element', () => {
  const cues = [{ start: 0, bgmId: 10029 }, { start: 200, bgmId: 10000 }]
  const { player, audio } = makePlayer(cues)
  player.play(configs['10029'].duration + 0.5)
  player.update()
  assert.equal(player.state().bgmId, 10029)
  assert.ok(Math.abs(audio.currentTime - 0.5) < 0.3, 'wrapped source time ' + audio.currentTime)
  // 10000 does not loop: playback position clamps at its duration.
  player.seek(200 + configs['10000'].duration + 5)
  player.update()
  assert.equal(player.state().bgmId, 10000)
  assert.ok(Math.abs(audio.currentTime - configs['10000'].duration) < 0.3)
})

test('StoryBgmPlayer reports play() failures without throwing and disposes cleanly', async () => {
  const bad = new FakeAudio()
  bad.play = () => Promise.reject(new Error('blocked'))
  const player = new StoryBgmPlayer(configs, cutCues, { createAudio: () => bad, now: () => 0, schedule: () => 1, cancel: () => {} })
  player.play(57.23333)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(player.error instanceof Error)
  player.dispose()
  assert.equal(bad.paused, true)
  assert.equal(player.playing, false)
})
