// In a fresh studio dev tab at 320×568, 390×580, 360×640, 390×844, 667×375 or 844×390:
// await (await import('./tests/browser-mobile-layout.mjs')).checkMobileLayout()
export async function checkMobileLayout() {
  const one = selector => document.querySelector(selector)
  const all = selector => [...document.querySelectorAll(selector)]
  const tick = () => new Promise(resolve => setTimeout(resolve, 16))
  const box = el => el.getBoundingClientRect()
  const visible = el => box(el).width > 0
  const visiblePanel = selector => all(selector).find(visible)
  const check = (ok, message) => { if (!ok) throw Error(message + ' at ' + innerWidth + '×' + innerHeight) }
  const checkOverflow = () => check(document.documentElement.scrollWidth === innerWidth, 'Page overflow')
  async function click(el) {
    el.click()
    await tick()
  }
  async function select(el, value) {
    el.value = value
    el.dispatchEvent(new Event('change', { bubbles: true }))
    await tick()
  }
  function checkRow(parent, elements, minSize = 0) {
    const outer = box(parent)
    let last = outer.left
    for (const element of elements.filter(visible)) {
      const r = box(element)
      check(r.left >= last - 1 && r.right <= outer.right + 1, 'Horizontal overlap: ' + element.outerHTML.slice(0, 110))
      check(r.top < outer.top + outer.height / 2 && r.bottom > outer.top + outer.height / 2, 'Wrapped control')
      check(r.width >= minSize && r.height >= minSize, `Small touch target ${element.tagName}.${element.className} ${r.width}×${r.height}`)
      last = r.right
    }
  }
  function checkHit(button) {
    const r = box(button)
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    check(r.height > 0 && button.contains(hit), 'Control obscured: ' + button.outerHTML.slice(0, 110))
  }
  function checkSheet() {
    const panel = visiblePanel('.panel')
    const r = box(panel), dock = box(one('.timeline')), stage = box(one('.canvas-host'))
    const separate = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
    check(r.top >= box(one('.topbar')).bottom && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, 'Sheet bounds')
    check(separate(r, stage) && separate(r, dock) && separate(stage, dock), 'Panel, preview or timeline overlap')
    check(stage.width >= 180 && stage.height >= 120, 'Preview too small')
    check(panel.scrollWidth <= panel.clientWidth + 1, 'Sheet overflow')
    const tabs = panel.querySelector('.panel-tabs')
    check(tabs.scrollWidth <= tabs.clientWidth + 1, 'Clipped tabs')
    for (const button of tabs.children) checkHit(button)
    checkHit(one('.play-button'))
    checkOverflow()
  }
  async function checkClips() {
    const heading = one('.clip-heading')
    checkHit(heading)
    await click(heading)
    const clips = all('.clip-list .clip')
    check(heading.getAttribute('aria-expanded') === 'true' && clips.length && box(one('.clip-list')).height > 0, 'Clips failed to expand')
    for (const clip of [clips[0], clips.at(-1)]) {
      clip.scrollIntoView({ block: 'center' })
      await tick()
      checkHit(clip)
      checkHit(heading)
    }
    checkSheet()
    await click(heading)
    check(!one('.clip-list') && heading.getAttribute('aria-expanded') === 'false', 'Clips failed to collapse')
  }
  function countFullCardRows() {
    const grid = box(one('.character-scroll'))
    const rows = new Map()
    for (const card of all('.character-card')) {
      const r = box(card)
      if (r.top >= grid.bottom) break
      if (r.top < grid.top || r.bottom > grid.bottom || r.left < grid.left || r.right > grid.right) continue
      for (const selector of ['.card-identity strong', '.card-identity small']) {
        const label = card.querySelector(selector)
        check(label?.textContent.trim() && box(label).height > 0 && box(label).bottom <= r.bottom, 'Incomplete card label')
      }
      rows.set(r.top, (rows.get(r.top) || 0) + 1)
    }
    return [...rows.values()].filter(cards => cards === 2).length
  }

  check(innerWidth <= 900, 'Use a phone viewport')
  if (innerWidth > innerHeight) {
    await click(one('.reopen.left'))
    checkSheet()
    await checkClips()
    await click(one('.export-button'))
    check(visiblePanel('.inspector-panel') && !visiblePanel('.library-panel'), 'Export drawer exclusivity')
    checkSheet()
    return { width: innerWidth, height: innerHeight }
  }
  check(!visible(one('.viewport-label')), 'Viewport label overlaps reopen controls')
  const topbar = one('.topbar')
  if (innerWidth <= 520) {
    const style = getComputedStyle(topbar)
    const start = box(topbar).left + topbar.clientLeft + parseFloat(style.paddingLeft)
    check(!visible(one('.topbar-brand')) && Math.abs(box(one('.slot-controls')).left - start) <= 1, 'Unused brand space')
  }
  const controls = () => all('.brand img, .slot-controls button, .slot-controls select, .topbar-actions button, .topbar-actions a, .mobile-lang-select select')
  const link = one('.window-link')
  check(!!link === (window.self !== window.top), 'Embedded window action')
  if (link) check(link.href === location.href && link.target === '_blank' &&
    link.relList.contains('noopener') && link.relList.contains('noreferrer'), 'New window target')
  const lang = one('.mobile-lang-select select')
  check(lang.options.length === 4 && !visible(one('.languages')), 'Language picker')
  check(document.documentElement.lang === lang.value, 'Initial page language')
  check(one('meta[name="google"]')?.content === 'notranslate', 'Translation hint')
  checkRow(topbar, controls())
  checkRow(topbar, controls().filter(el => el.tagName !== 'IMG'), 32)
  for (let slots = 2; slots <= 4; slots++) {
    await click(one('.slot-controls > .icon-button'))
    const slot = one('.active-slot-select select')
    check(slot.options.length === slots, 'Slot count')
    checkRow(topbar, controls().filter(el => el.tagName !== 'IMG'), 32)
  }
  await select(one('.active-slot-select select'), '1')
  check(one('.active-slot-select select').value === '1' &&
    one('.active-slot-select .select-value').textContent.startsWith('1 · '), 'Active slot')
  const theme = () => document.documentElement.dataset.theme
  let guides = 0
  for (const mode of ['light', 'dark']) {
    if (theme() !== mode) await click(one('.topbar-actions > .icon-button'))
    check(theme() === mode, 'Theme change')
    for (const language of ['zh', 'ja', 'ko', 'en']) {
      await select(lang, language)
      check(document.documentElement.lang === language, 'Language change')
      checkRow(topbar, controls().filter(el => el.tagName !== 'IMG'), 32)
      checkRow(one('.transport'), [...one('.transport').children])
      await click(one('.guide-trigger'))
      check(all('.guide-tabs button').length === 16, 'Guide tab count')
      for (let step = 0; step < all('.guide-tabs button').length; step++) {
        await click(all('.guide-tabs button')[step])
        const modal = one('.guide-modal'), body = one('.guide-body')
        for (const button of all('.guide-tabs button')) checkHit(button)
        check(box(modal).left >= 0 && box(modal).right <= innerWidth && box(modal).height <= innerHeight - 15, 'Guide bounds')
        check(body.scrollWidth <= body.clientWidth + 1, 'Guide overflow')
        guides++
      }
      await click(one('.guide-header .icon-button'))
    }
  }
  await click(one('.reopen.left'))
  check(!visiblePanel('.inspector-panel'), 'Library exclusivity')
  checkSheet()
  check(!visible(one('.search-field kbd')), 'Mobile search shortcut hint')
  check(getComputedStyle(one('.search-field input')).fontSize === '16px', 'Search field zoom')
  const heading = one('.clip-heading')
  check(heading.getAttribute('aria-expanded') === 'false' && !one('.clip-list') && !one('.clip-chips'), 'Clips initially expanded')
  const fullRows = {}
  for (const language of ['zh', 'ja', 'ko', 'en']) {
    await select(lang, language)
    await document.fonts.ready
    checkSheet()
    fullRows[language] = countFullCardRows()
    if (innerHeight >= 580) check(fullRows[language] >= 1, 'No complete card row in ' + language)
  }
  await checkClips()
  for (const card of all('.character-card').slice(0, 5)) await click(card)
  check(all('.recent-picks button').length === 5, 'Recent picks missing')
  const scroller = one('.character-scroll')
  const secondRow = all('.character-card')[2]
  scroller.scrollTop += box(secondRow).top - box(scroller).top
  check(scroller.scrollTop > 0 && countFullCardRows() >= 1, 'Character cards cannot scroll after selection')
  scroller.scrollTop = 0
  checkSheet()
  for (const selector of ['.inspector-panel', '.library-panel']) {
    const switcher = visiblePanel('.panel').querySelector('.drawer-switch')
    const b = box(switcher)
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    check(hit?.closest('button') === switcher, 'Drawer switch covered')
    await click(switcher)
    check(visiblePanel(selector) && all('.panel').filter(visible).length === 1, 'Drawer switch failed')
    checkSheet()
  }
  await click(one('.export-button'))
  check(visiblePanel('.inspector-panel') && !visiblePanel('.library-panel'), 'Export drawer exclusivity')
  checkSheet()
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }))
  await tick()
  check(visiblePanel('.library-panel') && !visiblePanel('.inspector-panel'), 'Search shortcut exclusivity')
  const close = one('.library-panel .panel-header .icon-button:last-child')
  checkHit(close)
  await click(close)
  check(!visiblePanel('.panel'), 'Close panel')
  for (const button of all('.reopen')) check(box(button).width === 38 && box(button).height === 38, 'Reopen target')
  for (const [selector, width, height] of [['.trim-handle', 12, 20], ['.playhead', 15, 15]]) {
    const thumb = one(selector)
    check(box(thumb).width === width && box(thumb).height === height, 'Slider size')
    check(getComputedStyle(thumb, '::before').left === '-10px', 'Slider hit area')
    for (const handle of all(selector)) {
      const r = box(handle), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      check(hit === handle, 'Slider obscured: ' + handle.dataset.thumb)
    }
  }
  await click(one('.clip-caption'))
  check(visible(one('.library-panel')) && one('.clip-heading').getAttribute('aria-expanded') === 'true' &&
    visible(one('.clip-search input')), 'Caption opens clip search')
  checkOverflow()
  return { width: innerWidth, height: innerHeight, fullRows, guides }
}
