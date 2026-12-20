import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'

/** Explicit bake used by optional integration tests; the unconfigured unit suite is unchanged. */
export const nativeFixtureRoot = resolve(process.env.RECAST_FIXTURE_DIR || 'public/jp-recast') + sep
export function nativeFixtureFile(url) {
  const pathname = new URL(url,'http://localhost/').pathname
  const marker='/jp-recast/', index=pathname.indexOf(marker)
  if (index<0) throw Error('not_recast_fixture:' + pathname)
  const name=decodeURIComponent(pathname.slice(index+marker.length)), target=resolve(nativeFixtureRoot,name)
  if (!target.startsWith(nativeFixtureRoot) || !existsSync(target)) throw Error('missing_recast_fixture:' + name)
  return target
}
