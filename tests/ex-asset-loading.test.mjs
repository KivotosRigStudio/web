import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchExAsset, loadExImage } from '../src/services/exAssetLoading.ts'
import { NativeExGeometry, NativeExStream } from '../src/engine/NativeExGeometry.ts'

test('an EX deadline aborts a response body that stalls after successful headers', async t => {
  const deadline = new AbortController(), owner = new AbortController()
  t.mock.method(AbortSignal, 'timeout', value => {
    assert.ok(value > 0)
    return deadline.signal
  })
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => new Response(new ReadableStream({
    start(reader) {
      signal.addEventListener('abort', () => reader.error(signal.reason), { once: true })
    },
  })))
  const response = await fetchExAsset('/camera.bin', owner.signal)
  const body = response.arrayBuffer()
  deadline.abort(new DOMException('stalled', 'TimeoutError'))
  await assert.rejects(body, { name: 'TimeoutError' })
  assert.equal(owner.signal.aborted, false)
})

test('EX texture decoding releases the object URL on both success and failure', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(Uint8Array.of(42)))
  const alloc = t.mock.method(URL, 'createObjectURL', () => 'blob:fixture')
  const free = t.mock.method(URL, 'revokeObjectURL', url => assert.equal(url, 'blob:fixture'))
  assert.equal(await loadExImage({ loadAsync: async url => url }, '/image.png'), 'blob:fixture')
  await assert.rejects(loadExImage({ loadAsync: async () => { throw Error('bad image') } }, '/image.png'), /bad image/)
  assert.equal(alloc.mock.callCount(), 2)
  assert.equal(free.mock.callCount(), 2)
})

test('failed native preview chunks back off across draw frames and explicit preparation can retry immediately', async t => {
  const stream = new NativeExStream([{ file: 'part.fx.gz', start: 0, end: 20 }], '/')
  const fetcher = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }))
  const render = t.mock.fn()
  t.mock.method(NativeExGeometry, 'fromResponse', async () => ({ apply: render }))
  assert.equal(stream.apply(1, [], []), false)
  await new Promise(resolve => setImmediate(resolve))
  for (let f = 0; f < 8; f++) assert.equal(stream.apply(f, [], []), false)
  assert.equal(fetcher.mock.callCount(), 1)
  fetcher.mock.mockImplementation(async () => new Response('ok'))
  await stream.prepare(5)
  assert.equal(fetcher.mock.callCount(), 2)
  assert.equal(stream.apply(5, [], []), true)
  assert.equal(render.mock.callCount(), 1)
})


test('a pending EX accepts the automatic donor fallback and respects a newer manual clip choice', async t => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const { AnimationClip } = await import('three')
  const { useStudioStore } = await import('../src/store/useStudioStore.ts')
  const { selectJpEx } = await import('../src/services/jpEx.ts')
  const state = useStudioStore.getState(), id = state.activeId
  const clip = new AnimationClip('JP test cut-in', 1, [])
  const student = { id: '10153', en: 'Hifumi (Racing)', studio: 'Hifumi (Racing)', file: 'donor.glb' }
  t.mock.method(GLTFLoader.prototype, 'parseAsync', async () => ({ animations: [clip] }))
  let finishDownload
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finishDownload = () => resolve(new Response('motion')) }))
  for (const manual of [false, true]) {
    try {
      state.assign('motion', student.studio)
      state.setClip('Previous student action')
      const load = selectJpEx(id, student, clip, new AbortController().signal)
      state.updateRuntime(id, { status: 'ready', clips: [{ name: clip.name, duration: 1 }] })
      if (manual) state.setClip('Chosen while loading')
      finishDownload()
      await load
      const selected = useStudioStore.getState().slots.find(slot => slot.id === id)
      assert.equal(selected.clip, manual ? 'Chosen while loading' : clip.name)
      assert.equal(selected.jpEx, manual ? undefined : student.id)
    } finally {
      useStudioStore.setState(state, true)
    }
  }
})

test('EX starts the camera with the motion but never loads effects for an invalid motion', async t => {
  const { jpStudent } = await import('../src/engine/jpRoster.ts')
  const { useStudioStore } = await import('../src/store/useStudioStore.ts')
  const { selectJpEx } = await import('../src/services/jpEx.ts')
  const student = jpStudent('10000'), clip = student.cutins[0]
  const requested = []
  let finishMotion
  t.mock.method(globalThis, 'fetch', async url => {
    requested.push(String(url))
    if (String(url).includes('jp-ex/')) return new Promise(resolve => { finishMotion = resolve })
    return new Response(new Uint8Array((Math.round(clip.shot.duration * clip.shot.fps) + 1) * 32))
  })
  const pending = selectJpEx(useStudioStore.getState().activeId, student, clip, new AbortController().signal)
  assert.equal(requested.length, 2)
  assert.ok(requested.some(url => url.endsWith('/' + clip.shot.id + '.bin')))
  finishMotion(new Response('missing', { status: 404 }))
  await assert.rejects(pending, /jpExLoadFailed/)
  assert.equal(requested.length, 2)
})
