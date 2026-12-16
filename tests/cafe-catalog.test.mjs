import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCafeCatalog, cafeName } from '../src/services/cafeCatalog.ts'

const motion = () => ({ student: 10086, clip: 'Piano', file: 'motion/10086--123.glb',
  offset: [0, 0, 0], yaw: 0, start: 0, duration: 16, clipIn: 0 })
const item = () => ({ id: '15305', model: 'models/15305.glb',
  names: { zh: '豪华钢琴', ja: 'ピアノ', ko: '피아노', en: 'Grand piano' }, motions: [motion()] })

test('café index supports localized furniture, official motions, and unavailable rows', () => {
  const piano = item()
  const rows = parseCafeCatalog({ version: 1, items: [piano,
    { ...item(), id: '15306', model: undefined, motions: [] }] })
  assert.equal(rows.length, 2)
  assert.equal(cafeName(rows[0], 'zh'), '豪华钢琴')
  assert.equal(rows[0].motions[0].file, 'motion/10086--123.glb')
  assert.equal(rows[1].motions.length, 0)
})
test('café catalog rejects duplicates, unsafe asset paths and malformed placement', () => {
  for (const rows of [
    [item(), item()],
    [{ ...item(), model: '../15305.glb' }],
    [{ ...item(), motions: [{ ...motion(), file: 'https://elsewhere.example/a.glb' }] }],
    [{ ...item(), motions: [{ ...motion(), offset: [0, 0] }] }],
  ]) assert.throws(() => parseCafeCatalog({ version: 1, items: rows }), /invalid café item/)
})

test('partner segments share a track, overlap the active window, and retain their source time', async () => {
  const { cafePartnerTracks } = await import('../src/services/cafeCatalog.ts')
  const selected = { role: '10001', track: 'RequiredTrack_10001_10002', start: 3, duration: 6 }
  const partner = { ...selected, role: '10002', start: 1, duration: 4, clipIn: 2 }
  const next = { ...partner, start: 5, duration: 6, clipIn: 0 }
  const unrelated = { ...partner, track: 'OnlyTrack_10002' }
  const entry = { motions: [next, unrelated, selected, partner, { ...next, start: 9 }] }
  assert.deepEqual([...cafePartnerTracks(entry, selected)], [
    ['10002', [{ motion: partner, at: 0, inPoint: 4, duration: 2 }, { motion: next, at: 2, inPoint: 0, duration: 4 }]],
  ])
})
