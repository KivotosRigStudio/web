import test from 'node:test'
import assert from 'node:assert/strict'
import { cafeSources, cafeFileUrl, readCafeIndex, isCafeOverlay, CAFE_OVERLAY, verifyCafeOverlay, cafeOverlayGlbs } from '../src/services/cafeAssetSource.ts'
const page='https://site.test/preview/sub/index.html'
const pinned='https://data.test/datasets/site/resolve/main/jp-cafe/r98-7213edc/'
test('versioned release uses exactly five overlay files at the installed site base and the pinned data host for all others',async()=>{
 const s=cafeSources(page,'/preview/sub/',pinned),local='https://site.test/preview/sub/jp-cafe/'
 assert.equal(s.canOverlay,true)
 const requested=[];const res=await readCafeIndex(s,async url=>{requested.push(url.href);return {overlay:CAFE_OVERLAY,rows:[1]}}, d=>d.rows, async()=>true)
 assert.deepEqual(res,{entries:[1],usingOverlay:true});assert.deepEqual(requested,[local+'index.json'])
 for(const file of ['index.json','models/210391.glb','models/211311.glb','models/211325.glb','motion/10155--7639150215815240083.glb'])
   assert.equal(cafeFileUrl(file,s,true).href,local+file)
 for(const file of ['models/211314.glb','models/207312.glb','motion/10155-1.glb'])assert.equal(cafeFileUrl(file,s,true).href,pinned+file)
})
test('different user archive, a similarly named release and default local directory never mix',async()=>{
 for(const root of ['https://mine.test/resources/','https://mine.test/jp-cafe/r98-7213edc-2/','https://mine.test/jp-cafe/r99-abcd/','']) {
  const s=cafeSources(page,'./',root)
  assert.equal(s.canOverlay,false);const urls=[]
  const res=await readCafeIndex(s,async url=>{urls.push(url.href);return ['custom']}, d=>d)
  assert.deepEqual(res,{entries:['custom'],usingOverlay:false})
  assert.deepEqual(urls,[new URL('index.json',s.data).href]); assert.equal(cafeFileUrl('models/211325.glb',s,true).href,new URL('models/211325.glb',s.data).href)
 }
 assert.equal(cafeSources(page,'./',pinned.slice(0,-1)).data.href,pinned)
})
test('JS-only deploys and stale local files fall back to the complete pinned archive rather than leaking patched models',async()=>{
 const s=cafeSources(page,'./',pinned)
 for(const output of [undefined,{overlay:{base:CAFE_OVERLAY.base,revision:'other'}},{overlay:CAFE_OVERLAY,invalid:true},'html']){
  const req=[]; const res=await readCafeIndex(s,async url=>{req.push(url.href);if(url.origin===s.site.origin){if(output==='html')throw SyntaxError();return output}return {rows:['old']}},d=>{if(!d.rows)throw TypeError();return d.rows},async()=>assert.fail('stale or malformed index must not request GLB headers'))
  assert.deepEqual(res,{entries:['old'],usingOverlay:false});assert.equal(req.length,2);assert.equal(cafeFileUrl('models/210391.glb',s,res.usingOverlay).href,pinned+'models/210391.glb')
 }
 assert.equal(isCafeOverlay(null),false)
})

test('range header preflight rejects a missing GLB, a wrong build or HTML; full-response hosts work without reading the whole file',async()=>{
 const site=new URL('https://site.test/jp-cafe/')
 const stub=(mode)=>(url,opts)=>{
  assert.equal(opts.headers.Range,'bytes=0-11');const key=url.pathname.slice('/jp-cafe/'.length),size=cafeOverlayGlbs[key]
  if(mode==='missing'&&key==='models/211325.glb')return new Response('missing',{status:404})
  const buf=new ArrayBuffer(12),d=new DataView(buf)
  d.setUint32(0,mode==='html'?0x3c68746d:0x46546c67,true);d.setUint32(4,2,true);d.setUint32(8,mode==='wrong'?size-4:size,true)
  return new Response(buf,mode==='full'?{status:200,headers:{'Content-Length':String(size)}}:{status:206,headers:{'Content-Range':'bytes 0-11/'+size}})
 }
 for(const [mode,ok] of [['partial',true],['full',true],['missing',false],['html',false],['wrong',false]])assert.equal(await verifyCafeOverlay(site,stub(mode)),ok)
 const s=cafeSources(page,'./',pinned), hit=[]
 const result=await readCafeIndex(s,async u=>{hit.push(u.href);return {overlay:u.origin==='https://site.test'?CAFE_OVERLAY:null,rows:u.origin==='https://site.test'?533:525}},r=>r.rows,async()=>false)
 assert.equal(result.usingOverlay,false);assert.equal(result.entries,525);assert.equal(hit.length,2)
})
