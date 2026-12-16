// The static Space serves the catalog and artwork with the page. Animation bundles use a release on the Hub.
export const usesStudioMirror = import.meta.env?.VITE_STUDIO_MIRROR === '1'
export const studioDataBase = import.meta.env?.VITE_STUDIO_DATA_BASE

/** @param {string} path */
export function studioURL(path) {
  return new URL(path, document.baseURI).href
}

/** @param {string} path */
export function studioDataURL(path) {
  return new URL(path, studioDataBase).href
}

/** @param {string | undefined} url */
export function studioImage(url) {
  if (!usesStudioMirror || !url?.startsWith('https://')) return url
  const source = new URL(url)
  return studioURL('studio-media/' + source.hostname + source.pathname)
}
