// In a fresh desktop dev tab with the local recast library installed:
// await (await import('./tests/browser-recast.mjs')).checkStoryLibrary()
// The supplied public API is used for assertions and scrubbing only. All
// actions are opened from the product's list, including paginated rows.
// Optionally supply { actorsById: { [entryId]: { [role]: actorId } },
// onFrame: async ({ id, index, time }) => ... } for a four-frame visual run.
export async function checkStoryLibrary({ actorsById = {}, onFrame } = {}) {
  const api = await window.kivotosRecast()
  const one = sel => document.querySelector(sel)
  const all = sel => [...document.querySelectorAll(sel)]
  const tick = () => new Promise(resolve => requestAnimationFrame(resolve))
  const ready = () => api.ready(AbortSignal.timeout(60_000))
  function check(pass, message) {
    if (!pass) throw Error(message)
  }
  async function until(test, context) {
    const limit = performance.now() + 60_000
    do {
      await tick()
      const alert = one('.rc-work [role=alert]')
      check(!alert, context + ': ' + alert?.textContent)
      if (test()) return
    } while (performance.now() < limit)
    throw Error('Timeout: ' + context)
  }
  await ready()
  api.setPlaying(false)
  one('.library-panel [data-tab=recast]').click()
  await until(() => one('.rc-kinds'), 'Open an empty studio with no prior performance')
  const story = await api.list({ kind: 'story' })
  const groups = [
    story.filter(c => c.source === 'scene'), story.filter(c => c.source === 'motion'),
    (await api.list({ source: 'model' })).filter(c => c.story),
  ]
  const results = []
  const seen = new Set()
  for (const [i, items] of groups.entries()) {
    const expected = new Map(items.map(item => [item.id, item]))
    check(expected.size > 0 && expected.size === items.length, 'Empty category or repeated manifest id ' + i)
    const category = ['performances', 'takes', 'aliases'][i]
    one(`.rc-kinds button[data-category="${category}"]`).click()
    await until(() => expected.has(one('.rc-entry')?.dataset.entry), 'Story category ' + i)
    while (one('.rc-more')) {
      const count = all('.rc-entry').length
      one('.rc-more').click()
      await until(() => all('.rc-entry').length > count, 'Load more ' + i)
    }
    const rows = all('.rc-entry').map(el => ({ id: el.dataset.entry, title: el.querySelector('strong').textContent }))
    check(rows.length === expected.size, 'Wrong number of rows in ' + i)
    for (const [n, { id, title }] of rows.entries()) {
      const item = expected.get(id)
      check(item && !seen.has(id), 'Unexpected entry ' + id)
      seen.add(id)
      const row = all('.rc-entry')[n]
      check(row?.dataset.entry === id, 'List order changed before ' + id)
      row.click()
      await until(() => one('.rc-now') && api.status()[0]?.scene === id, id)
      api.setPlaying(false)
      await ready()
      for (const [role, actor] of Object.entries(actorsById[id] ?? {})) {
        if (item.roles.length > 1) {
          const seat = all('.rc-seat').find(node => node.dataset.seat === role)
          check(seat, 'Missing role ' + id + ' ' + role)
          seat.querySelector('.rc-person').click()
          await until(() => seat.dataset.selected === 'true', 'Select ' + role)
        }
        one('.inspector-panel [data-picker="part-actor"]').click()
        await until(() => one('.actor-sheet input[type=search]'), 'Open model picker')
        const input = one('.actor-sheet input[type=search]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, actor)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        const actorButton = () => all('.actor-sheet [data-actor]').find(node => node.dataset.actor === actor)
        await until(actorButton, 'Find actor ' + actor)
        actorButton().click()
        await until(() => api.status().some(s => s.role === role && s.actor === actor), 'Cast ' + actor)
        await ready()
      }
      const times = onFrame ? [.125, .375, .625, .875] : [.375]
      for (const [index, phase] of times.entries()) {
        const time = item.duration * phase
        api.seek(time)
        await ready()
        check(Math.abs(api.timeline().time - time) < .002, 'Seek mismatch ' + id)
        if (onFrame) await onFrame({ id, index, time })
      }
      const seats = api.status()
      check(seats.length === item.roles.length &&
        seats.every((s, k) => s.role === item.roles[k] && s.scene === id && s.clip && s.status === 'ready'),
        'Unexpected cast ' + id)
      check(all('.rc-seat').length === (seats.length > 1 ? seats.length : 0) && one('.rc-now strong').textContent === title, 'Wrong card ' + id)
      check(one('.rc-image')?.getAttribute('aria-pressed') === 'true', 'Background disabled ' + id)
      const mode = one('.rc-view select')?.value
      check(mode === (i === 0 ? 'shot' : 'follow'), 'Unexpected camera ' + id)
      check(!one('.rc-work [role=alert]'), 'Load failure ' + id)
      results.push({ id, title, mode, actors: seats.map(s => s.actor), clips: seats.map(s => s.clip) })
      if (results.length % 10 === 0) console.info('Story checked', results.length, id)
      one('.rc-bar > .rc-link').click()
      await until(() => one('.rc-list'), 'Return to ' + id)
      check(one('.rc-entry[aria-pressed=true]')?.dataset.entry === id, 'Lost selection ' + id)
    }
  }
  return results
}
