import raw from '../data/nativePartOnly.json' with { type: 'json' }

export type NativeScope = 'parts' | 'detail'
type Row = [number, string, number, number, number, NativeScope, boolean]
const models = (raw as unknown as { models: Record<string, [string, string, Row[]]> }).models

/** Positive evidence only; a non-human or unfamiliar asset is not presumed motionless. */
export function nativeActuation(actor: string, clip: { name: string; duration?: number; index?: number }, url?: string): NativeScope | undefined {
  if (!Object.hasOwn(models, actor) || actor.startsWith('local:')) return
  const [key, hash, rows] = models[actor]
  if (url !== undefined) {
    try {
      const u = new URL(url, 'https://catalog.invalid/'), p = decodeURIComponent(u.pathname)
      const upstream = key.startsWith('studio-models/') && u.hostname === 'cdn.jsdelivr.net' &&
        p.endsWith('/BlueArchiveModels@main/' + key.slice('studio-models/'.length))
      if (!p.endsWith('/' + key) && !upstream || u.searchParams.has('v') && u.searchParams.get('v') !== hash) return
    } catch { return }
  }
  return rows.find(([i, name, d, , , , same]) => name === clip.name &&
    (clip.index === undefined ? same && clip.duration !== undefined : i === clip.index) &&
    (clip.duration === undefined || Math.abs(d - clip.duration) < .001))?.[5]
}
