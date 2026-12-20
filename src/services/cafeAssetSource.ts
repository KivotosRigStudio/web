/** The precise extra files released beside this Web build, not a global override of a user's archive. */
export const CAFE_OVERLAY = { base: 'r98-7213edc', revision: 'cafe-533-v1' } as const
/** A marker-only or halfway-copied release must not expose a 533-row catalog with dead entries.
 * Request only the GLB header; streaming cancellation also handles static hosts ignoring Range. */
export const cafeOverlayGlbs = {
  'models/210391.glb': 1159288, 'models/211311.glb': 1194844, 'models/211325.glb': 645820,
  'motion/10155--7639150215815240083.glb': 2406960,
} as const
export async function verifyCafeOverlay(site: URL, read: typeof fetch = fetch) {
  const results = await Promise.all(Object.entries(cafeOverlayGlbs).map(async ([path,size]) => {
    try {
      const r = await read(new URL(path, site), {headers:{Range:'bytes=0-11'},signal:AbortSignal.timeout(7500)})
      const stream=r.body?.getReader()
      if(!stream)return false
      try {
        if(!r.ok || ![200,206].includes(r.status))return false
        if(r.status===206 && r.headers.get('Content-Range')!=='bytes 0-11/'+size)return false
        const len=r.headers.get('Content-Length')
        if(r.status===200 && len!==null && !r.headers.has('Content-Encoding') && Number(len)!==size)return false
        const header=new Uint8Array(12);let off=0
        while(off<12){
          const {done,value}=await stream.read();if(done)return false
          const chunk=value.subarray(0,12-off);header.set(chunk,off);off+=chunk.byteLength
        }
        const d=new DataView(header.buffer)
        return d.getUint32(0,true)===0x46546c67 && d.getUint32(4,true)===2 && d.getUint32(8,true)===size
      } finally { await stream.cancel().catch(()=>{}) }
    } catch { return false }
  }))
  return results.every(Boolean)
}
const overlayFiles = new Set(['index.json', ...Object.keys(cafeOverlayGlbs)])
export interface CafeSources { site: URL; data: URL; canOverlay: boolean }
const asDirectory = (url: URL) => {
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}
export function cafeSources(page: string, publicBase = './', configured?: string): CafeSources {
  const site = new URL('jp-cafe/', asDirectory(new URL(publicBase || './', page)))
  const data = configured ? asDirectory(new URL(configured, page)) : site
  return { site, data, canOverlay: site.href !== data.href && data.pathname.endsWith('/jp-cafe/' + CAFE_OVERLAY.base + '/') }
}
export function cafeFileUrl(path: string, sources: CafeSources, usingOverlay: boolean) {
  return new URL(path, sources.canOverlay && usingOverlay && overlayFiles.has(path) ? sources.site : sources.data)
}
export function isCafeOverlay(raw: unknown) {
  const o=(raw as { overlay?: { base?: unknown; revision?: unknown } } | null)?.overlay
  return o?.base === CAFE_OVERLAY.base && o?.revision === CAFE_OVERLAY.revision
}
/** A site deploy may ship only the JS. If the local overlay is absent, invalid, or is
 * from a different build, keep the complete older archive consistent for that session. */
export async function readCafeIndex<T>(sources: CafeSources, getJson: (url: URL) => Promise<unknown>, parse: (data: unknown) => T, complete: (site: URL) => Promise<boolean> = verifyCafeOverlay) {
  if (sources.canOverlay) try {
    const candidate = await getJson(new URL('index.json', sources.site))
    if (isCafeOverlay(candidate)) {
      const entries = parse(candidate)
      if (await complete(sources.site)) return { entries, usingOverlay: true }
    }
  } catch { /* A static SPA may return its fallback HTML page, not an index. */ }
  return { entries: parse(await getJson(new URL('index.json', sources.data))), usingOverlay: false }
}
