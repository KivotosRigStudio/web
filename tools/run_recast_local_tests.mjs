// Full offline suite using the downloaded sibling release rather than mutating public/ or mocking reads globally.
import { existsSync,readdirSync } from 'node:fs'
import { resolve,join,dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
const cwd=resolve(dirname(fileURLToPath(import.meta.url)),'..'), parent=dirname(cwd)
const env={...process.env}
env.JP_EX_FIXTURE_DIR ||= join(parent,'kivotos-studio-data')
env.CLOTH_MODEL_DIR ||= join(parent,'kivotos-studio-data-studio-assets','studio-models')
env.RECAST_FIXTURE_DIR ||= join(parent,'kivotos-studio-data','jp-recast','r98-e36ce345b2')
for(const [dir,file] of [['JP_EX_FIXTURE_DIR','ex-camera'],['RECAST_FIXTURE_DIR','index.json'],['CLOTH_MODEL_DIR','Hina (Dress).glb']]){
  if(!existsSync(join(env[dir],file)))throw Error('Missing real fixture: '+dir+'='+env[dir]+'; set '+dir+' to a local data directory')
}
// Never turn an explicit local run into a request to a remote fixture server.
delete env.JP_EX_FIXTURE_BASE
const files=readdirSync(join(cwd,'tests')).filter(name=>name.endsWith('.test.mjs')).sort().map(x=>'tests/'+x)
const result=spawnSync(process.execPath,['--experimental-transform-types','--import','./tests/loader.mjs',
  '--test','--test-concurrency=3',...files],{cwd,env,stdio:'inherit'})
if(result.error)throw result.error
process.exitCode=result.status??1
