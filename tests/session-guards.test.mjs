import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { animatedGlb } from './fixtures.mjs'
import { jointCombos } from '../src/data/jointCombos.ts'
import { jointSlug, loadJoint } from '../src/services/jointLoader.ts'
import { newProp } from '../src/engine/PropTypes.ts'
import { jpStudent } from '../src/engine/jpRoster.ts'
import { useStudioStore as store } from '../src/store/useStudioStore.ts'
import { closeExport, exportReady, exportDonorError, startExport, useExportSession } from '../src/store/exportSession.ts'
import { ExportInspector } from '../src/components/ExportInspector.tsx'

test.beforeEach(() => store.setState(store.getInitialState(), true))

const combo = jointCombos.find((item) => !item.native)
const local = new Map(combo.members.map(({ model, start, end }) => [
  jointSlug(model), new File([animatedGlb([start, end])], 'joint.glb'),
]))

for (const [change, edit] of Object.entries({
  actor: (s) => s.assign('actor', 'Aru'),
  motion: (s) => s.assign('motion', 'Miyu'),
  clip: (s) => s.setClip('Formation_Idle'),
  prop: (s) => s.upsertProp(newProp('stool')),
  placement: (s) => s.upsertProp({ ...s.props[0], position: [1, 2, 3] }),
  cast: (s) => s.addSlot(),
  formation: (s) => s.loadFormation(jointCombos.find((item) => item.native), []),
  library: (s) => s.updateUI({ left: 'characters' }),
})) {
  test('a late joint load cannot replace a newer ' + change + ' choice', async () => {
    store.getState().updateUI({ left: 'joint' })
    store.getState().upsertProp(newProp('bench'))
    const loading = loadJoint(combo, local)
    edit(store.getState())
    const edited = store.getState()
    assert.equal(await loading, false)
    assert.equal(store.getState(), edited)
  })
}

test('provisional clips, prop readiness, closing the drawer and playback do not cancel a joint load', async () => {
  const s = store.getState()
  const prop = newProp('bench')
  s.upsertProp(prop)
  const loading = loadJoint(combo, local)
  s.updateRuntime(1, { status: 'ready', clips: [{ name: 'Idle', duration: 1 }] })
  s.upsertProp({ ...prop, status: 'ready' })
  s.updateUI({ leftOpen: false })
  s.setTimeline({ time: 0.5 })
  assert.equal(await loading, true)
  assert.equal(store.getState().joint.comboId, combo.id)
})

function renderExport() {
  // Zustand reads the initial snapshot during server rendering.
  const snapshot = store.getInitialState()
  const original = { ...snapshot }
  try {
    Object.assign(snapshot, store.getState(), { language: 'zh' })
    return renderToStaticMarkup(createElement(ExportInspector))
  } finally {
    Object.assign(snapshot, original)
  }
}

test('framing retains the EX camera for the whole sequence but stays available for standalone skills', () => {
  const s = store.getState()
  const donor = jpStudent('10155')
  const cut = donor.cutins[0], battle = donor.battles[0]
  s.updateSlot(1, { jpEx: donor.id, clip: cut.name, exCamera: cut.shot.id, exEffects: cut.shot.id, exBattle: battle.name })
  s.updateRuntime(1, { status: 'ready', clips: [cut, battle] })
  s.seek(cut.duration + 0.1)
  const slots = store.getState().slots
  assert.match(renderExport(), /class="frame-button" disabled=""/)
  s.setCamera('fitCrop')
  assert.equal(store.getState().slots, slots)
  assert.equal(store.getState().slots[0].exCamera, cut.shot.id)
  assert.equal(store.getState().slots[0].exEffects, cut.shot.id)
  s.setClip(battle.name)
  assert.match(renderExport(), /class="frame-button">/)
  s.setCamera('front')
  assert.equal(store.getState().slots[0].exCamera, undefined)
  assert.match(renderExport(), /class="frame-button">/)
})

test('the 3-second trim shortcut uses the output duration, including speed and trim, independent of fps', () => {
  const s = store.getState()
  for (const [fps, speed, trimEnd, visible] of [[60, 1, 0.25, false], [15, 1, 0.5, true], [60, 2, 0.6, false]]) {
    s.setExport({ fps })
    s.setTimeline({ duration: 10, speed, trimEnd })
    const html = renderExport()
    assert.equal(html.includes('裁成 3 秒'), visible)
    assert.equal(html.includes('class="trim-tip"'), visible)
  }
})

for (const [kind, flag, reason] of [['halo', 'haloDonorError', 'haloFailed'], ['weapon', 'donorError', 'propFailed']]) {
  test(kind + ' donor errors block exports even on an inactive slot until the source changes', async (t) => {
    t.after(closeExport)
    const s = store.getState()
    const ready = { status: 'ready', clips: [{ name: 'Cafe_Reaction', duration: 2 }] }
    s.addSlot()
    for (const id of [1, 2]) s.updateRuntime(id, ready)
    assert.ok(exportReady(store.getState()))
    const borrowed = { ...s.slots[0][kind], source: 'donorC', donor: 'missing' }
    s.updateSlot(1, { [kind]: borrowed })
    assert.equal(exportReady(store.getState()), false)
    const key = kind === 'halo' ? 'loadedHalo' : 'loadedWeapon'
    s.updateRuntime(1, { [key]: borrowed.donor })
    assert.equal(exportReady(store.getState()), true)
    s.updateSlot(1, { [kind]: { ...borrowed, donor: 'other' } })
    assert.equal(exportReady(store.getState()), false)
    s.updateSlot(1, { [kind]: borrowed })
    s.updateRuntime(1, { [flag]: true })
    assert.equal(exportDonorError(store.getState()), reason)
    assert.equal(exportReady(store.getState()), false)
    await startExport('png')
    assert.equal(useExportSession.getState().job.message, reason)
    s.updateSlot(1, { [kind]: { ...borrowed, scale: 1.2 } })
    s.focusSlot(1)
    s.assign('motion', 'Aru')
    s.updateRuntime(1, ready)
    assert.equal(exportReady(store.getState()), false)
    s.updateSlot(1, { [kind]: { ...borrowed, source: 'actorA' } })
    assert.equal(exportReady(store.getState()), true)
    assert.equal(store.getState().runtime[1][flag], false)
  })
}
