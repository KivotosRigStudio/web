// The static Space serves the catalog and artwork with the page. Animation bundles use a release on the Hub.
export const usesStudioMirror = import.meta.env?.VITE_STUDIO_MIRROR === '1'
export const studioDataBase = import.meta.env?.VITE_STUDIO_DATA_BASE ||
  (import.meta.env?.LOCAL_STORY_ASSETS && typeof document !== 'undefined' ? document.baseURI : undefined)

/** @param {string} path */
export function studioURL(path) {
  const base = import.meta.env?.VITE_WEB_MEDIA || document.baseURI
  return new URL(path, base).href
}

/** @param {string} path */
export function studioDataURL(path) {
  const page = typeof document === 'undefined' ? undefined : document.baseURI
  return new URL(path, new URL(studioDataBase || './', page)).href
}

/** @param {string | undefined} url */
export function studioImage(url) {
  if (!usesStudioMirror || !url?.startsWith('https://')) return url
  const source = new URL(url)
  return studioURL('studio-media/' + source.hostname + source.pathname)
}
