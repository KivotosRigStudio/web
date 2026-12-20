import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JpExLibrary, exPickerRoster } from '../src/components/JpExLibrary.tsx'
import { LeftDrawer } from '../src/components/LeftDrawer.tsx'
import { describeClip } from '../src/engine/AnimationUtils.ts'
import { exPairOptions, linkedExBattle } from '../src/engine/ExSequence.ts'
import { directorDuration } from '../src/engine/ExPerformance.ts'
import { exDonors, jpStudent, jpStudents } from '../src/engine/jpRoster.ts'
import { languages, translate } from '../src/i18n/index.ts'
import { modelLabel, normalizeSearch } from '../src/services/catalogSearch.ts'
import { snapshotModels } from '../src/services/wikiCatalog.ts'
import { useStudioStore as store } from '../src/store/useStudioStore.ts'

test('all JP skills and cut-ins belong to the EX filter, including clips without a camera', () => {
  for (const student of jpStudents) {
    for (const phase of [...student.cutins, ...student.battles]) {
      assert.equal(describeClip(phase).category, 'exs', phase.name)
    }
  }
})

test('every JP camera cut-in offers the valid sequence options for its own donor', () => {
  const initial = store.getInitialState().slots[0]
  for (const donor of exDonors) {
    const clips = [...donor.cutins, ...donor.battles].map(describeClip)
    for (const phase of donor.cutins) {
      const slot = { ...initial, motion: donor.studio, jpEx: donor.id, clip: phase.name, exCamera: phase.shot.id, externalClips: clips }
      const options = exPairOptions(slot, clips)
      if (!donor.battles.length) {
        assert.equal(options, undefined)
        continue
      }
      assert.equal(options.shot, phase.shot)
      assert.equal(options.cutin.name, phase.name)
      const playback = clips.map(c => c.name === phase.name
        ? { ...c, duration: directorDuration(phase.shot.id, phase.duration) } : c)
      assert.equal(exPairOptions(slot, playback)?.shot, phase.shot)
      assert.deepEqual(options.battles.map(b => b.name), donor.battles.map(b => b.name))
      for (const battle of options.battles) {
        assert.equal(linkedExBattle({ ...slot, exBattle: battle.name }, clips), battle)
        assert.equal(exPairOptions({ ...slot, clip: battle.name }, clips).shot, phase.shot)
      }
    }
  }
})

test('JP sequence picker rejects foreign, incomplete and mismatched clips', () => {
  const donor = jpStudent('10000')
  const [cut] = donor.cutins, [battle] = donor.battles
  const slot = { ...store.getInitialState().slots[0], jpEx: donor.id, motion: donor.studio, clip: cut.name }
  assert.equal(exPairOptions(slot, [cut]), undefined)
  assert.equal(exPairOptions(slot, [cut, jpStudent('10155').battles[0]]), undefined)
  assert.equal(exPairOptions(slot, [{ ...cut, duration: 0 }, battle]), undefined)
  assert.equal(exPairOptions(slot, [cut, { ...battle, duration: 0 }]), undefined)
  assert.equal(exPairOptions({ ...slot, endClip: 'Victory_End' }, [cut, battle]), undefined)
})

test('EX quick picks retain JP aliases and accept translated model labels and costumes', () => {
  for (const lang of languages) {
    const roster = exPickerRoster(snapshotModels, lang)
    for (const { donor, search } of roster) {
      const model = snapshotModels.find(m => m.id.normalize('NFKC') === donor.studio.normalize('NFKC'))
      for (const alias of [donor.zh, donor.ja, donor.en, model && modelLabel(model, lang)].filter(Boolean)) {
        assert.ok(normalizeSearch(alias).split(' ').every(term => search.includes(term)), alias)
      }
    }
  }
  const roster = exPickerRoster(snapshotModels, 'zh')
  assert.ok(roster.find(entry => entry.donor.id === '10026').search.includes('兔女郎'))
})

test('a collapsed EX drawer retains its player, linked selection, and total duration', t => {
  const initial = store.getInitialState()
  const { ui, slots } = initial
  t.after(() => Object.assign(initial, { ui, slots }))
  const donor = jpStudent('10086')
  const cut = donor.cutins[0], battle = donor.battles[2]
  initial.ui = { ...ui, left: 'jpLibrary', leftOpen: false }
  initial.slots = [{ ...slots[0], jpEx: donor.id, motion: donor.studio, clip: cut.name, exBattle: battle.name }]
  const html = renderToStaticMarkup(createElement(LeftDrawer))
  assert.ok(html.includes('class="ex-player"'))
  assert.ok(html.includes(translate(initial.language, 'exSequence')))
  assert.ok(html.includes((cut.duration + battle.duration).toFixed(2) + ' s'))
  assert.ok(html.includes('role="switch" aria-checked="true"'))
  const solo = exDonors.find(d => !d.battles.length)
  initial.slots = [{ ...slots[0], jpEx: solo.id }]
  assert.ok(!renderToStaticMarkup(createElement(JpExLibrary)).includes(translate(initial.language, 'exSequence')))
})
