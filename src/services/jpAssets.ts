function directory(base: string) {
  return base.replace(/\/+$/, '') + '/'
}

export function jpAssetDirectories(pageBase: string, assetBase?: string, actorBase?: string, localActors = false) {
  const root = directory(assetBase || pageBase)
  return {
    camera: root + 'ex-camera/',
    motions: root + 'jp-ex/',
    actors: actorBase ? directory(actorBase) : (assetBase || localActors) ? root + 'jp-actors/' : undefined,
  }
}

export const jpAssets = jpAssetDirectories(
  import.meta.env?.BASE_URL ?? './',
  import.meta.env?.VITE_JP_ASSET_BASE,
  import.meta.env?.VITE_JP_ACTOR_BASE,
  import.meta.env?.JP_LOCAL_ACTORS === true,
)
