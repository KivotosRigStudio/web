import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TopBar } from '../src/components/TopBar.tsx'
import { JpExLibrary } from '../src/components/JpExLibrary.tsx'
import { gizmoShortcut } from '../src/components/Viewport3D.tsx'
import { AdjustInspector } from '../src/components/AdjustInspector.tsx'
import { jpStudents, jpMotionStudent } from '../src/engine/jpRoster.ts'
import { GuideDialog, toggleGuideShortcut } from '../src/components/GuideModal.tsx'
import { StudioCast } from '../src/components/recast/CastPicker.tsx'
import { CropOverlay } from '../src/components/CropOverlay.tsx'
import { useStudioStore as store } from '../src/store/useStudioStore.ts'
import { languages, translate } from '../src/i18n/index.ts'
import { matchingActors, emptyActorFilters } from '../src/services/catalogSearch.ts'
import { extraOutfitTags, filterCharacters, snapshotModels } from '../src/services/wikiCatalog.ts'

test('the guide shortcut toggles inside the guide, and respects editors, modifiers and other open dialogs', () => {
  let otherDialog = false
  globalThis.HTMLElement = class {
    constructor(ancestors) {
      this.ancestors = ancestors
    }
    closest(selectors) {
      return selectors.split(',').some((tag) => this.ancestors.includes(tag.trim()))
    }
  }
  globalThis.document = {
    querySelector(selector) {
      if (selector === 'dialog[open]') return store.getState().ui.guideOpen || otherDialog
      assert.equal(selector, 'dialog[open]:not(.guide-modal)')
      return otherDialog
    },
  }
  function press(target, patch = {}) {
    let consumed = false
    toggleGuideShortcut({
      key: '?',
      target,
      preventDefault() {
        consumed = true
      },
      ...patch,
    })
    return consumed
  }
  const body = new HTMLElement(['body'])
  const guideBody = new HTMLElement(['div', 'dialog', 'body'])
  assert.equal(press(body), true)
  assert.equal(store.getState().ui.guideOpen, true)
  assert.equal(press(guideBody), true)
  assert.equal(store.getState().ui.guideOpen, false)
  for (const tag of ['input', 'textarea', 'select'])
    assert.equal(press(new HTMLElement(['span', tag])), false)
  assert.equal(press(Object.assign(new HTMLElement(['div']), { isContentEditable: true })), false)
  for (const flag of ['repeat', 'isComposing', 'ctrlKey', 'altKey', 'metaKey', 'defaultPrevented'])
    assert.equal(press(body, { [flag]: true }), false)
  otherDialog = true
  assert.equal(press(guideBody), false)
  assert.equal(store.getState().ui.guideOpen, false)
})

test('all localized guide steps render their image, shortcuts, arrows and final action under the deployment base', (t) => {
  // Zustand reads its initial snapshot for React server renders.
  const snapshot = store.getInitialState()
  const original = snapshot.language
  t.after(() => {
    snapshot.language = original
  })
  const pages = [
    'casting', 'filters', 'motion', 'recast', 'ex', 'face', 'victory', 'lineup',
    'joint', 'cafe', 'props', 'pickup', 'story', 'music', 'mobile', 'export',
  ]
  const seen = new Set()
  for (const lang of languages) {
    snapshot.language = lang
    for (let index = 0; index < pages.length; index++) {
      const html = renderToStaticMarkup(createElement(GuideDialog, { index, setIndex() {} }))
      const file = 'guide/' + lang + '/' + pages[index] + '.webp'
      assert.ok(html.includes('/kivotos-rig-studio/' + file))
      const image = readFileSync(new URL('../public/' + file, import.meta.url))
      assert.equal(image.toString('ascii', 8, 12), 'WEBP')
      const digest = createHash('sha256').update(image).digest('hex')
      assert.ok(!seen.has(digest), 'A guide screenshot has been reused: ' + file)
      seen.add(digest)
      assert.equal(html.includes('class="guide-shortcuts"'), pages[index] !== 'mobile')
      const arrows = html.match(/class="guide-arrow-line"/g) ?? []
      const boxes = html.match(/class="guide-highlight"/g) ?? []
      assert.equal(boxes.length, index === 0 ? 5 : 4)
      assert.equal(arrows.length, boxes.length)
      const footer = html.slice(html.indexOf('<footer'))
      assert.ok(footer.includes(translate(lang, index === pages.length - 1 ? 'guideDone' : 'guideNext')))
      assert.equal(footer.includes('lucide-chevron-right'), index < pages.length - 1)
    }
  }
})

test('the single cast picker shows localized halo modes, donor errors and collapsed fine tuning in every language', (t) => {
  const snapshot = store.getInitialState()
  const { slots, language, runtime } = snapshot
  t.after(() => Object.assign(snapshot, { slots, language, runtime }))
  snapshot.runtime = { 1: { haloDonorError: true } }
  for (const lang of languages) {
    snapshot.language = lang
    for (const source of ['actorA', 'motionB', 'donorC', 'hidden']) {
      snapshot.slots = [{ ...slots[0], halo: { ...slots[0].halo, source, donor: 'Airi' } }]
      const html = renderToStaticMarkup(createElement(StudioCast))
      for (const field of ['actor', 'head', 'weapon', 'halo'])
        assert.equal(html.split('data-picker="part-' + field + '"').length, 2)
      const halo = html.split('data-picker="part-halo"')[1].split('</details>')[0]
      const mode = { actorA: 'followBody', motionB: 'followMotion', donorC: 'donor', hidden: 'hide' }[source]
      assert.ok(halo.includes(translate(lang, 'haloPart')))
      assert.ok(halo.includes(translate(lang, mode)))
      assert.equal(halo.includes('role="alert"'), source === 'donorC')
      assert.equal(halo.includes(translate(lang, 'haloFailed')), source === 'donorC')
      assert.ok(halo.includes('<details class="disclosure grip-offset" data-part="halo">'))
      assert.ok(halo.includes(renderToStaticMarkup(translate(lang, 'haloOffset'))))
      assert.ok(halo.includes('accept=".glb"'))
      assert.equal((halo.match(/type="range"/g) ?? []).length, source === 'hidden' ? 0 : 7)
    }
  }
})

test('a narrow crop overlay has a nonnegative label width', (t) => {
  const snapshot = store.getInitialState()
  const original = snapshot.viewport
  t.after(() => {
    snapshot.viewport = original
  })
  snapshot.viewport = { ...original, safe: { x: 0, y: 0, width: 6, height: 6 } }
  assert.match(renderToStaticMarkup(createElement(CropOverlay)), /max-width:0(?:px)?(?:;|")/)
})

test('actor filters combine schools, outfits, types and required resources while retaining model aliases', () => {
  const filters = { schools: ['gehenna'], outfits: ['Dress', 'Swimsuit'], types: ['student'], abilities: ['ex', 'weapon', 'halo'] }
  const ids = (query, facets = filters) => matchingActors(snapshotModels, query, facets).map(model => model.id)
  assert.deepEqual(ids('日奈'), ['Hina (Dress)', 'Hina (Swimsuit)'])
  for (const alias of ['Hina (Dress)', 'CH0230', '10086']) assert.deepEqual(ids(alias), ['Hina (Dress)'])
  assert.deepEqual(ids('日奈', { ...filters, types: ['npc'] }), [])
  assert.deepEqual(ids('日奈', { ...filters, schools: ['millennium'] }), [])
  assert.equal(ids('日奈', emptyActorFilters)[0], 'Hina')
  assert.ok(ids('', { ...emptyActorFilters, abilities: ['weapon', 'halo'] }).length < ids('', emptyActorFilters).length)
})

test('outfit chip options omit numeric disambiguators while search keeps both Shun variants', () => {
  const tags = extraOutfitTags(snapshotModels, ['Default'])
  assert.ok(tags.includes('Dress') && !tags.includes('Default'))
  assert.equal(
    tags.some((tag) => /^\d+$/.test(tag)),
    false,
  )
  for (const n of [1, 2]) {
    const matches = filterCharacters(snapshotModels, 'Shun Swimsuit ' + n, 'all', 'all')
    assert.ok(matches.some((model) => model.id === 'Shun (Swimsuit) (' + n + ')'))
  }
})

test('inspector controls and filter rows retain their layout rules', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
  const rule = (selector) => {
    const start = css.indexOf('\n' + selector + ' {')
    assert.ok(start !== -1, selector)
    return css.slice(start, css.indexOf('}', start))
  }
  assert.match(rule('.quiet-button'), /background:\s*var\(--control\)/)
  assert.match(rule('.quiet-button'), /border:\s*1px solid var\(--panel-border\)/)
  assert.match(rule('.bone-list'), /display:\s*grid/)
  assert.match(rule('.bone-list button'), /min-height:\s*36px/)
  assert.doesNotMatch(rule('.target-switch button'), /border-inline-start/)
  assert.match(rule('.clip-chips'), /flex-wrap:\s*wrap/)
  assert.match(rule('.scroll-chips'), /24px/)
})

test('EX filters and quick picks use the same playable camera roster in every language', (t) => {
  const snapshot = store.getInitialState()
  const { language, slots } = snapshot
  t.after(() => Object.assign(snapshot, { language, slots }))
  const donors = jpStudents.filter((student) => student.cutins.some((phase) => phase.shot))
  const filtered = filterCharacters(snapshotModels, '', 'all', 'hasEx')
  assert.ok(filtered.length > 0 && filtered.length < snapshotModels.length)
  assert.deepEqual(filtered, snapshotModels.filter((model) => jpMotionStudent(model.id)?.cutins.some((phase) => phase.shot)))

  for (const lang of languages) {
    snapshot.language = lang
    snapshot.slots = [{ ...slots[0], motion: 'local:unlisted' }]
    const empty = renderToStaticMarkup(createElement(JpExLibrary))
    assert.ok(empty.includes(translate(lang, 'jpNoCutin')))
    assert.equal((empty.match(/class="donor-identity" aria-pressed=/g) ?? []).length, donors.length)
    assert.ok(empty.includes(translate(lang, 'exSearch')))

    const donor = donors.find((item) => item.cutins.filter((phase) => phase.shot).length > 1)
    snapshot.slots = [{ ...slots[0], jpEx: donor.id }]
    const html = renderToStaticMarkup(createElement(JpExLibrary))
    assert.ok(html.includes('class="select-box"'))
    assert.ok(html.includes('class="donor-identity" aria-pressed="true"'))
    const phases = [...html.matchAll(/<option[^>]*title="([^"]+)"[^>]*>([^<]+)<\/option>/g)]
    assert.deepEqual(phases.map(([, source]) => source), donor.cutins.filter((phase) => phase.shot).map((phase) => phase.source))
    phases.forEach(([, source, name], i) => {
      assert.ok(name.startsWith(translate(lang, 'cutinPhase') + ' ' + (i + 1)))
      assert.ok(name.endsWith(' s') && !name.includes(source))
    })
  }
})

test('gizmo shortcuts toggle each mode and leave dialogs, text edits and browser shortcuts alone', (t) => {
  const ui = store.getState().ui
  const originalDocument = globalThis.document
  const originalElement = globalThis.HTMLElement
  t.after(() => {
    globalThis.document = originalDocument
    globalThis.HTMLElement = originalElement
    store.setState({ ui })
  })
  let dialog = false
  globalThis.document = { querySelector: () => dialog }
  globalThis.HTMLElement = class {
    constructor(tag) { this.tag = tag }
    closest(selector) { return selector.split(', ').includes(this.tag) }
  }
  function press(key, patch = {}) {
    let consumed = false
    gizmoShortcut({ key, target: new HTMLElement('body'), preventDefault() { consumed = true }, ...patch })
    return consumed
  }
  for (const [key, mode] of [['w', 'move'], ['e', 'rotate'], ['r', 'scale']]) {
    assert.ok(press(key))
    assert.equal(store.getState().ui.gizmo, mode)
    assert.ok(press(key))
    assert.equal(store.getState().ui.gizmo, 'off')
  }
  press('r')
  for (const tag of ['input', 'textarea', 'select', 'dialog']) {
    assert.equal(press('w', { target: new HTMLElement(tag) }), false)
  }
  for (const flag of ['repeat', 'isComposing', 'metaKey', 'ctrlKey', 'altKey', 'shiftKey', 'defaultPrevented'])
    assert.equal(press('w', { [flag]: true }), false)
  assert.equal(press('w', { target: Object.assign(new HTMLElement('div'), { isContentEditable: true }) }), false)
  dialog = true
  assert.equal(press('Escape'), false)
  assert.equal(store.getState().ui.gizmo, 'scale')
  dialog = false
  assert.ok(press('Escape'))
  assert.equal(store.getState().ui.gizmo, 'off')
})

test('root and bone offsets pair every slider with a bounded, editable number', (t) => {
  const snapshot = store.getInitialState()
  const { runtime, slots } = snapshot
  t.after(() => Object.assign(snapshot, { runtime, slots }))
  const bone = 'Bip001_Spine'
  snapshot.runtime = { [snapshot.activeId]: { propGroups: [], targetNames: [bone] } }
  snapshot.slots = [{ ...slots[0], rig: { ...slots[0].rig, selectedBone: bone } }]
  const html = renderToStaticMarkup(createElement(AdjustInspector))
  for (const [key, limit] of [['rootOffset', '0.5'], ['rotationOffset', '180']]) {
    const group = html.split('<fieldset class="axis-controls" aria-label="' + translate(snapshot.language, key) + '">').at(-1).split('</fieldset>')[0]
    const rows = [...group.matchAll(/<label class="slider-row"><span>([XYZ])<\/span><input type="range"[^>]*\/><input type="number"([^>]*)\/><\/label>/g)]
    assert.deepEqual(rows.map(([, axis]) => axis), ['X', 'Y', 'Z'])
    for (const [, , attrs] of rows) assert.ok(attrs.includes('min="-' + limit + '" max="' + limit + '"'))
  }
})

test('the export shortcut names the panel in every language and reflects its visibility', (t) => {
  const snapshot = store.getInitialState()
  const { ui, language } = snapshot
  t.after(() => Object.assign(snapshot, { ui, language }))
  for (const lang of languages) {
    snapshot.language = lang
    for (const [rightOpen, right] of [[false, 'export'], [true, 'adjust'], [true, 'export']]) {
      snapshot.ui = { ...ui, rightOpen, right }
      const html = renderToStaticMarkup(createElement(TopBar))
      const button = html.split('class="primary export-button"')[1].split('</button>')[0]
      assert.ok(button.includes('<span>' + translate(lang, 'export') + '</span>'))
      assert.ok(button.includes('aria-expanded="' + (rightOpen && right === 'export') + '"'))
      assert.ok(!button.includes('disabled') && !button.includes('GIF'))
    }
  }
})
