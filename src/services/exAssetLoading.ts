// The same deadline covers the headers and the rest of the HTTP response body.
export function fetchExAsset(url: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(45_000)
  return fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
}

export async function loadExImage<T>(loader: { loadAsync(url: string): Promise<T> }, url: string, signal?: AbortSignal) {
  if (/^(?:data|blob):/i.test(url)) return loader.loadAsync(url)
  const response = await fetchExAsset(url, signal)
  if (!response.ok) throw Error('effectLoadFailed')
  const objectURL = URL.createObjectURL(await response.blob())
  try {
    return await loader.loadAsync(objectURL)
  } finally {
    URL.revokeObjectURL(objectURL)
  }
}
