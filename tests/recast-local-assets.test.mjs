import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises'
import {join, dirname} from 'node:path'
import {tmpdir} from 'node:os'
import test from 'node:test'
import {localRecastAssets} from '../tools/recastLocalAssets.mjs'

async function fixtures(t, paths, options = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'recast-http-'))
  const root = join(folder, 'web'), publicDir = join(root, 'public')
  await mkdir(root)
  for (const [name, content] of Object.entries(paths)) {
    const path = join(folder, name)
    await mkdir(dirname(path), {recursive: true}); await writeFile(path, content)
  }
  const middleware = localRecastAssets({root, publicDir, ...options})
  const server = createServer((req,res) => middleware(req,res,() => res.writeHead(200,{'Content-Type':'text/html'}).end('SPA')))
  await new Promise((ok, fail) => {server.once('error',fail);server.listen(0, '127.0.0.1', ok)})
  t.after(async () => {server.closeAllConnections(); await new Promise(ok=>server.close(ok)); await rm(folder,{force:true,recursive:true})})
  const base = 'http://127.0.0.1:'+server.address().port
  return (path, init) => fetch(base+path, init)
}

test('actor, model and joint archives are independent of Highlander scene overlays', async t=>{
  const input = {
    'kivotos-studio-data-story-actors/story-actors/KeiPrototype-rigged-face.glb': 'glTF-kei',
    'kivotos-studio-data-story-actors/story-actors/Arona-a21f6f0a4234.glb': 'glTF-story',
    'kivotos-studio-data-studio-assets/studio-models/Airi (Band).glb': 'glTF-airi',
    'kivotos-studio-data-studio-assets/studio-models/catalog.json': '{"characters":["Airi"]}',
    'kivotos-studio-data-studio-assets/studio-joints/hikari.glb': 'glTF-joint',
    'kivotos-studio-data/jp-recast/r98-e36ce345b2/index.json':'{"version":1}',
  }
  const get=await fixtures(t,input,{base:'/studio/'})
  for(const [path, expected] of Object.entries({
    '/studio/story-actors/KeiPrototype-rigged-face.glb':'glTF-kei','/studio/story-actors/Arona-a21f6f0a4234.glb':'glTF-story',
    '/studio/studio-models/Airi%20(Band).glb?v=1':'glTF-airi','/studio/studio-joints/hikari.glb':'glTF-joint',
  })){
    const r=await get(path)
    assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'model/gltf-binary');assert.equal(await r.text(),expected)
    const h=await get(path,{method:'HEAD'})
    assert.equal(h.status,200);assert.equal(h.headers.get('Content-Length'),String(expected.length));assert.equal(await h.text(),'')
  }
  assert.deepEqual(await (await get('/studio/jp-recast/index.json')).json(),{version:1})
  assert.deepEqual(await (await get('/studio/studio-models/catalog.json')).json(),{characters:['Airi']})
  assert.equal((await get('/studio/studio-models/unlisted.json')).status,404)
})
test('an absent asset is a real 404; the SPA still handles normal page requests', async t=>{
  const get=await fixtures(t,{})
  for(const path of ['/story-actors/NotInstalled.glb','/studio-models/Airi.glb','/jp-cafe/models/1234.glb','/studio-joints/hikari.glb','/jp-ex/missing.glb.gz']) {
    const response=await get(path);assert.equal(response.status,404);assert.doesNotMatch(await response.text(),/SPA/)
  }
  assert.equal(await (await get('/?library=recast')).text(),'SPA')
})
test('use shipped public files, local Highlander overlay, then the r98 catalog',async t=>{
  const key='aa/aaaaaaaaaaaaaaaaaaaaaaaa.glb.gz'
  const get=await fixtures(t,{
    'Highlander-Camera/recast/index.json':'overlay',
    'kivotos-studio-data/jp-recast/r98-e36ce345b2/index.json':'fallback',
    ['kivotos-studio-data/jp-recast/r98-e36ce345b2/'+key]:'compressed',
    'web/public/story-actors/KeiPrototype-rigged-face.glb':'public-kei',
  })
  assert.equal(await (await get('/jp-recast/index.json')).text(),'overlay')
  assert.equal(await (await get('/jp-recast/'+key)).text(),'compressed')
  assert.equal(await (await get('/story-actors/KeiPrototype-rigged-face.glb')).text(),'public-kei')
})
