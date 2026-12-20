import test from 'node:test'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nativeGeometryPath } from '../src/engine/NativeExGeometry.ts'

const root = process.env.JP_EX_FIXTURE_DIR || fileURLToPath(new URL('../public/', import.meta.url))
const remote = process.env.JP_EX_FIXTURE_BASE
// The integration tests mock the player's fetch. Keep the real reader for remote fixtures.
const fetchFixture = globalThis.fetch
const configured = remote || process.env.JP_EX_FIXTURE_DIR ||
  existsSync(join(root, 'ex-camera')) || existsSync(join(root, 'jp-ex'))

export function jpAssetTest(name, run) {
  return test(name, { skip: configured ? false : 'set JP_EX_FIXTURE_DIR or JP_EX_FIXTURE_BASE for JP assets' }, run)
}

export async function readJpFixture(file) {
  const relative = file.replace(/^\.\//, '')
  if (relative.startsWith('ex-r98/')) {
    const local = new URL('../public/' + relative, import.meta.url)
    if (existsSync(local)) return readFile(local)
    if (process.env.WEB_RUNTIME_DIR) return readFile(join(process.env.WEB_RUNTIME_DIR, relative))
  }
  const published = relative.startsWith('ex-r98/') ? 'web-r98/' + relative : relative.startsWith('ex-camera/')
    ? 'ex-camera/' + nativeGeometryPath(relative.slice('ex-camera/'.length), true)
    : relative
  if (remote) {
    const url = new URL(published, remote.replace(/\/?$/, '/'))
    const response = await fetchFixture(url)
    if (!response.ok) throw new Error(`HTTP ${response.status} reading ${url}`)
    return Buffer.from(await response.arrayBuffer())
  }
  try {
    return await readFile(join(root, relative))
  } catch (error) {
    if (error.code !== 'ENOENT' || relative === published) throw error
    return readFile(join(root, published))
  }
}
