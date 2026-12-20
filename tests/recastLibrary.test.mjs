import test from 'node:test'
import assert from 'node:assert/strict'
import { cardsFor, carryCast, categoryFor, loadEntries, matches, motionGroup, inMotionGroup, sections, sectionFor, soloGroups } from '../src/components/recast/library.ts'
import { screenOrder, screenSide } from '../src/components/recast/positions.ts'
import { newProp } from '../src/engine/PropTypes.ts'
import { roleSlot, stagePerformance } from '../src/services/recastStage.ts'
import { setStoryView } from '../src/services/recastStory.ts'
import { createSlot, initialRuntime, useStudioStore as store } from '../src/store/useStudioStore.ts'

test('action categories keep context for idle and skill phases, including the common shortcuts', () => {
  assert.equal(motionGroup('Cafe_Idle'), 'motionDaily')
  assert.equal(motionGroup('Normal_Attack'), 'motionBattle')
  assert.equal(motionGroup('Exs_01_Idle'), 'motionSkill')
  assert.equal(motionGroup('Band_Keyboard'), 'motionOther')
  assert.equal(inMotionGroup('Cafe_Idle', 'motionCommon'), true)
  assert.equal(inMotionGroup('Cafe_Idle', 'motionBattle'), false)
  assert.equal(inMotionGroup('Band_Keyboard', 'all'), true)
})

const racing = 'group/racing'
const roles = ['ch0379', 'ch0380']
const member = (id, actor, headActor) => ({
  ...createSlot(id, actor), headActor, recast: { scene: racing, role: roles[id - 1] },
})
const seats = () => [member(1, 'Hina', 'Mika'), member(2, 'Aru')]
const station = 'scene/sccutscene-13000-02-original'

test('category routing separates model story aliases, pickups and motion sources', () => {
  const cats = Object.values(sections).flat()
  assert.equal(new Set(cats).size, cats.length)
  for (const key of cats) assert.ok(sections[sectionFor(key)].includes(key))
  assert.ok(soloGroups.every(k => cats.includes(k)))
  for (const [scene, expected] of [
    [racing, 'groups'], [station, 'performances'], ['story/hina', 'takes'],
    ['formation/aru-pickup', 'formation'], ['formation/aru-idle', 'idle'],
    ['model/NPC%20Ayame/0', 'model'], ['combo/toramaru', 'groups'],
    ['combo/Riding_Attack_Delay', 'ride'], ['furniture/5/0', 'furniture'],
  ]) assert.equal(categoryFor({ recast: { scene } }), expected)
  assert.equal(categoryFor({ recast: { scene: 'model/A/1', nativeClip: { story: 'story/a' } } }), 'aliases')
})

test('battle clips keep shared scene references separate from their individual timings', () => {
  const clip = { kind: 'npc', source: 'motion', roles: ['main'], actors: [undefined], duration: 14 + 2/3,
    id: 'npc/twinsturret-highlander-mg-phasechange-cutin', name: 'TwinsTurret_highlander_MG_Phasechange_Cutin' }
  const native = { ...clip, source: 'model', id: 'model/Miyako/31', actors: ['Miyako'],
    name: 'RabbitofCaerbannog_part2_OP', duration: 22 + 1/3 }
  const cards = cardsFor([clip, native, { ...clip, id: 'npc/other', name: 'Other_OP' }], 'cutins', [], 'zh')
  assert.equal(cards[0].directors.length, 2)
  assert.equal(cards[0].missingActor, true)
  assert.match(cards[0].subtitle, /仅动作.*合体模型待补/)
  assert.equal(cards[2].missingActor, false)
  const op = { ...clip, id: 'npc/twinsturret-highlander-mg-op-cutin' }
  const lineup = cardsFor([op, { ...op, actors: ['TwinsTurret_highlander_MG'] }], 'npc', [], 'zh')
  assert.deepEqual(lineup.map(c => c.missingActor), [true, false])
  assert.equal(matches(cards, '海兰德 双子', 'Timeline_TwinsTurret_highlander_MG_Phasechange_KaiserPMC')[0].id, clip.id)
  assert.equal(matches(cards, '橘希望 CH0242 7013013')[0].id, clip.id)
  assert.match(cards[0].title, /光＆望/)
  assert.deepEqual(matches(cards, '', '-').map(c => c.id), ['npc/other'])
  const [fox] = matches(cards, 'FOX', 'Timeline_RabbitofCaerbannog_part2_OP')
  assert.equal(fox.duration, native.duration)
  assert.equal(fox.directors[0].duration, 23)
  assert.equal(categoryFor({ recast: { scene: native.id } }), 'cutins')
  assert.equal(categoryFor({ recast: { scene: 'npc/goz-origianl-battleready' } }), 'cutins')
  const bound = cards[0].directors.map((d, i) => ({ ...d, stage: 'scene/' + i, rig: 'test' }))
  const [linked] = cardsFor([{ ...clip, directors: bound }], 'cutins', [], 'zh')
  assert.deepEqual(linked.directors.map(d => d.stage), ['scene/0', 'scene/1'])
})

test('racing and swimsuit casts follow the screen and keep track identities', () => {
  const slots = seats()
  assert.deepEqual(screenOrder(racing, slots, x => x.recast.role).map(x => x.actor), ['Aru', 'Hina'])
  assert.equal(screenSide(racing, 'ch0379'), 'right')
  assert.equal(screenSide(racing, 'ch0380'), 'left')
  assert.equal(screenSide('group/swimsuit', 'ch0347'), 'left')
  assert.equal(screenSide('group/magical', 'ch0326'), 'front')
  assert.equal(screenSide(station, 'hina_original'), undefined)
  assert.deepEqual(carryCast(slots, 1, 'group/swimsuit', ['ch0346', 'ch0347']), {
    actors: { ch0347: 'Aru', ch0346: 'Hina' }, heads: { ch0346: 'Mika' },
  })
  assert.deepEqual(carryCast(slots, 1, 'story/a', ['main']), { actors: { main: 'Hina' }, heads: { main: 'Mika' } })
  assert.deepEqual(carryCast(slots, 1, 'group/lineup', ['guest', 'ch0380', 'third']), {
    actors: { ch0380: 'Aru', guest: 'Hina' }, heads: { guest: 'Mika' },
  })
  assert.deepEqual(slots.map(s => s.id), [1, 2])
})

test('a surviving second slot takes the lead in a new EX and leaves both partners original', async t => {
  const before = store.getState()
  t.after(() => store.setState(before, true))
  const s = store.getState()
  s.addSlot()
  s.removeSlot(1)
  s.assign('actor', 'Airi')
  const last = store.getState().slots[0]
  assert.equal(last.id, 2)
  const keys = ['main', 'partner1', 'partner2']
  const carry = () => carryCast(store.getState().slots, 2, 'ex/new', keys, true)
  assert.deepEqual(carry().actors, { main: 'Airi' })
  s.updateSlot(2, { recast: { scene: 'ex/old', role: 'partner1' }, headActor: 'Akane',
    halo: { ...last.halo, source: 'donorC', donor: 'Mika' }, randomLocks: { halo: true } })
  const cast = carry()
  assert.deepEqual(cast.actors, { main: 'Airi' })
  assert.deepEqual(cast.heads, { main: 'Akane' })
  assert.equal(cast.equipment.main.halo.donor, 'Mika')
  assert.equal(cast.equipment.main.randomLocks.halo, true)
  const originals = ['Aru', 'Hina', 'Mika']
  await stagePerformance(cast, async () => ({
    slots: keys.map((key, i) => roleSlot(i + 1, 'ex/new', key, originals[i], cast)), duration: 3,
  }))
  assert.deepEqual(store.getState().slots.map(s => s.actor), ['Airi', 'Hina', 'Mika'])
  assert.equal(store.getState().activeId, 1)
  const ordered = [store.getState().slots[2], store.getState().slots[1], store.getState().slots[0]]
  assert.deepEqual(carryCast(ordered, 1, 'ex/pair', keys.slice(0, 2)).actors, { main: 'Mika', partner1: 'Hina' })
})

test('keeping a cast carries borrowed parts and offsets with the selected actor', () => {
  const slots = seats()
  slots[0].halo = { ...slots[0].halo, source: 'donorC', donor: 'Mika', position: [.12, 0, 0] }
  slots[0].weapon = { ...slots[0].weapon, source: 'hidden' }
  slots[0].randomLocks = { halo:true }
  const cast = carryCast(slots, 1, 'ex/10000', ['main'], true)
  assert.equal(cast.actors.main, 'Hina')
  assert.deepEqual(cast.equipment.main, { halo: slots[0].halo, weapon: slots[0].weapon, randomLocks:{ halo:true } })
  const pair = carryCast(slots, 1, 'group/swimsuit', ['ch0346', 'ch0347'], true)
  assert.equal(pair.equipment.ch0346.halo.donor, 'Mika')
  assert.equal(pair.equipment.ch0347.halo.source, 'actorA')
})

test('keeping face sources leaves the destination rig and original settings intact', async t => {
  const before = store.getState()
  t.after(() => store.setState(before, true))
  const source = seats()[0]
  Object.assign(source.rig, {
    eyeSource: 'donorC', mouthSource: 'donorC', faceDonor: 'Hina', mouthDonor: 'Airi', expressionSync: false,
    mirror: true, selectedBone: 'Bip001_Head',
  })
  const options = carryCast([source], source.id, 'ex/10000', ['main'], true)
  await stagePerformance(options, async () => ({
    slots: [roleSlot(1, 'ex/10000', 'main', 'Aru', options)], duration: 7.5,
  }))
  const { slots: [{ rig }], joint } = store.getState()
  assert.deepEqual([rig.eyeSource, rig.mouthSource, rig.faceDonor, rig.mouthDonor, rig.expressionSync],
    ['donorC', 'donorC', 'Hina', 'Airi', false])
  assert.deepEqual([rig.rootMode, rig.mirror, rig.selectedBone], ['prop-locked', false, ''])
  assert.deepEqual([joint.original[0].rig.eyeSource, joint.original[0].rig.mouthSource], ['actorA', 'auto'])
})

test('switching source, clip or A/B from a performance keeps independent parts, locks and pause', t => {
  const before = store.getState()
  t.after(() => store.setState(before, true))
  for (const change of [s => s.assign('motion', 'Airi'), s => s.setClip('Cafe_Walk'), s => s.swap()]) {
    const slot = seats()[0]
    slot.motion = 'Aru'
    slot.headActor = 'Akane'
    slot.randomLocks = { halo: true }
    slot.halo = { ...slot.halo, source: 'donorC', donor: 'Mika', position: [.12, 0, 0] }
    slot.weapon = { ...slot.weapon, source: 'hidden' }
    store.setState({ slots: [slot], activeId: slot.id, runtime: {}, timeline: { ...before.timeline, playing: false } })
    change(store.getState())
    const { slots: [next], timeline } = store.getState()
    assert.equal(next.recast, undefined)
    assert.equal(next.headActor, 'Akane')
    assert.deepEqual(next.randomLocks, { halo: true })
    assert.deepEqual(next.halo, slot.halo)
    assert.equal(next.weapon.source, 'hidden')
    assert.equal(timeline.playing, false)
  }
})

test('translated story titles, aliases and duplicate numbers survive filtering', () => {
  const row = { id: station, roles: ['hina_original', 'ch0258'], actors: ['Hina', 'Hoshino (Battle)'],
    source: 'scene', name: 'Station', duration: 32, kind: 'story' }
  const cards = cardsFor([row], 'performances', [], 'zh')
  assert.equal(matches(cards, '车站　日奈')[0].id, station)
  assert.equal(matches(cards, 'HINA ０２ Original')[0].id, station)
  assert.equal(matches(cards, '柚子').length, 0)
  const dup = cardsFor([1, 2].map(n => ({ ...row, id: 'story/take-' + n, name: 'CutIn_A_01',
    stage: station, rig: 'ch0258', roles: ['main'], actors: ['Hoshino (Battle)'] })), 'takes', [], 'zh')
  assert.deepEqual(dup.map(c => c.title.slice(0, 2)), ['01', '02'])
  assert.deepEqual(matches(dup, 'story/take-2').map(c => c.title), [dup[1].title])
  const [group] = cardsFor([{ ...row, id: racing, roles, actors: ['Hifumi', 'Azusa'] }], 'groups', [], 'en')
  assert.equal(group.subtitle, 'Azusa / Hifumi')
  assert.deepEqual(group.names, ['Hifumi', 'Azusa'])
})

test('leaving an authored performance removes only its slots and synchronized prop', t => {
  const previous = store.getState()
  t.after(() => store.setState(previous, true))
  const [one, two] = seats(), extra = createSlot(3, 'Mika')
  const owned = newProp('desk'), manual = newProp('bag'), linked = newProp('other')
  one.recast.ownedProp = owned.id
  extra.socket = { slotId: two.id, bone: 'Bip001', pitch: 0 }
  linked.slotId = two.id
  store.setState({
    slots: [one, two, extra], activeId: 2, runtime: { 1: initialRuntime(), 2: initialRuntime(), 3: initialRuntime() },
    props: [owned, manual, linked], selectedProp: owned.id,
    timeline: { ...previous.timeline, time: 5, duration: 30, chainStartEnd: true },
    camera: { ...previous.camera, recastFocus: { slot: 2, face: true } },
  })
  store.getState().leaveRecast(1)
  const s = store.getState()
  assert.deepEqual(s.slots.map(slot => [slot.id, slot.actor]), [[1, 'Hina'], [3, 'Mika']])
  assert.ok(s.slots.every(slot => !slot.socket && !slot.recast && !slot.headActor))
  assert.deepEqual(Object.keys(s.runtime), ['3'])
  assert.equal(s.activeId, 1)
  assert.deepEqual(s.props, [manual])
  assert.equal(s.selectedProp, null)
  assert.equal(s.timeline.time, 0)
  assert.equal(s.timeline.chainStartEnd, false)
  assert.equal(s.camera.recastFocus, undefined)
})

test('scenery and camera edits preserve the cast, pose and clock and reject outdated edits', async t => {
  const previous = store.getState()
  const doc = globalThis.document, originalFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = originalFetch
    if (doc) globalThis.document = doc
    else delete globalThis.document
    store.setState(previous, true)
  })
  globalThis.document = { baseURI: 'https://fixtures.invalid/' }
  const base = 'ab/' + 'a'.repeat(24)
  const camera = { file: base + '.bin', cuts: [], fps: 1 }
  const action = { id: 'story/one', stage: station, actor: 'Hina', name: 'CutIn', kind: 'story',
    rig: 'hina_original', duration: 1, matched: 6, paths: 7, file: base + '.glb.gz' }
  const parts = [{ at: 0, span: 1, speed: 1, offset: 0, action: action.id }]
  const scene = { id: station, kind: 'story', name: 'Station', duration: 1, supplemental: true, background: base + '.bg.gz', camera,
    roles: [{ key: action.rig, parts }] }
  const frame = [0, 0, 0, 0, 0, 0, 1, 50, .1, 50]
  const requests = []
  globalThis.fetch = async url => {
    requests.push(url.pathname)
    if (url.pathname.endsWith('index.json')) return Response.json({ version: 1, scenes: [scene], actions: [action] })
    if (url.pathname.endsWith('models.json')) return Response.json({ version: 1, models: [
      { actor: 'Hina', clips: [{ story: action.id, index: 0, name: 'CutIn', duration: 1 }] },
      { actor: 'Masked', combinedFace: true, clips: [{ index: 1, name: 'Idle', duration: 1 }] },
    ] })
    if (url.pathname.endsWith('.bin')) return new Response(new Float32Array([...frame, ...frame]))
    throw Error('Unexpected asset ' + url)
  }
  assert.deepEqual((await loadEntries('performances')).map(r => r.id), [station])
  assert.deepEqual((await loadEntries('takes')).map(r => r.id), [action.id])
  assert.deepEqual(requests, ['/jp-recast/index.json'])
  assert.equal((await loadEntries('takes'))[0].supplemental, true)
  assert.deepEqual((await loadEntries('aliases')).map(row => [row.stage, row.rig, row.supplemental]),
    [[station, 'hina_original', true]])
  assert.deepEqual((await loadEntries('model')).map(row => row.id), ['model/Masked/1'])
  const slot = member(1, 'Aru', 'Mika')
  const lens = { original: false }, set = {}
  slot.recast = { scene: action.id, role: 'main', storySource: { scene: station },
    storyClip: { stage: station, parts, follow: true }, camera: lens, background: set }
  store.setState({ slots: [slot], activeId: 1, timeline: { ...previous.timeline, duration: 1, time: .42, playing: false } })
  await setStoryView({ camera: false })
  const current = () => store.getState().slots[0].recast
  assert.equal(current().orbitFrom, lens)
  assert.equal(current().camera, undefined)
  assert.equal(current().background, set)
  store.getState().setCamera('front')
  assert.equal(current().orbitFrom, undefined)
  assert.equal(current().background, set)
  await setStoryView({ camera: 'original', background: false })
  assert.equal(current().camera.original, true)
  assert.equal(current().storyClip.follow, false)
  assert.equal(current().background, undefined)
  const old = setStoryView({ camera: false })
  const latest = setStoryView({ camera: true })
  await assert.rejects(old, { name: 'AbortError' })
  await latest
  assert.equal(current().storyClip.follow, true)
  assert.equal(current().camera.original, false)
  assert.equal(store.getState().timeline.time, .42)
  assert.equal(store.getState().timeline.playing, false)
  assert.equal(store.getState().slots[0].position, slot.position)
  assert.equal(store.getState().slots[0].actor, 'Aru')
  assert.equal(store.getState().slots[0].headActor, 'Mika')
  const change = setStoryView({ camera: false })
  store.setState({ slots: [createSlot(1, 'Mika')] })
  await assert.rejects(change, { name: 'AbortError' })
  await assert.rejects(setStoryView({ camera: false }), /no_recast_story/)
})
