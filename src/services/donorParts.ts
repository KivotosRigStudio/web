import inventory from '../data/recastDonorMeshes.json' with { type: 'json' }

export type BorrowedPart = 'weapon' | 'halo'
/** Key relative to the deployment's GLB archive, content fingerprint, renderable mesh counts. */
const meshes = inventory as unknown as Record<string, [string, string, number, number]>

export function donorPartAvailable(part: BorrowedPart, id: string, url?: string): boolean | undefined {
  if (!Object.hasOwn(meshes, id) || id.startsWith('local:')) return undefined
  const [key, hash, weapon, halo] = meshes[id]
  if (url !== undefined) {
    // A new local/custom/remote variant is ungraded rather than presumed unavailable.
    try {
      const u = new URL(url, 'https://catalog.invalid/'), path = decodeURIComponent(u.pathname)
      const archive = path.endsWith('/' + key)
      const upstream = key.startsWith('studio-models/') && u.hostname === 'cdn.jsdelivr.net' &&
        path.endsWith('/BlueArchiveModels@main/' + key.slice('studio-models/'.length))
      if (!archive && !upstream) return undefined
      if (u.searchParams.has('v') && u.searchParams.get('v') !== hash) return undefined
    } catch { return undefined }
  }
  return (part === 'weapon' ? weapon : halo) > 0
}

export function choosePartDonor(part: BorrowedPart, preferred: string[], models: readonly { id: string; url: string }[], local: Readonly<Record<string, unknown>> = {}) {
  const byId = new Map(models.map(m => [m.id, m]))
  for (const id of preferred) {
    if (id.startsWith('local:') && !id.startsWith('local:motion:') && Object.hasOwn(local, id)) return id
    const model = byId.get(id)
    if (model && donorPartAvailable(part, id, model.url) !== false) return id
  }
  // Select a working catalog default when both on-stage actors lack this part;
  // unknown entries remain selectable and imported props still use their own meshes.
  return models.find(m => donorPartAvailable(part, m.id, m.url) === true)?.id ??
    models.find(m => donorPartAvailable(part, m.id, m.url) === undefined)?.id ?? ''
}
