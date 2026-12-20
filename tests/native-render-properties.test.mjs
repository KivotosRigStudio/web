import test from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,MeshBasicMaterial,PlaneGeometry} from 'three'
import {nativeRenderProperties,ditherThreshold,applyNativeRenderProperties,releaseNativeRenderProperties} from '../src/engine/NativeRenderProperties.ts'

test('original shader curves require exact actor, actual GLB ordinal and variant; cubics run in original seconds',()=>{
 const clip={name:'Public01',duration:7.1666665}
 const t=nativeRenderProperties('Akane (School Uniform)',clip,7)
 assert.ok(t)
 assert.equal(nativeRenderProperties('Akane (School Uniform)',clip,-1),undefined)
 assert.equal(nativeRenderProperties('Akane (School Uniform)',{name:clip.name,duration:7.2},7),undefined)
 assert.equal(nativeRenderProperties('Megu',clip,7),undefined)
 const keys=t[3].find(x=>x[1]==='CH0307_Body')[5]
 for(const [time,expected] of [[0,1],[.125,.84375],[.25,.5],[.5,0],[1,0],[6.85,.5],[0,1]])assert.ok(Math.abs(ditherThreshold(keys,time)-expected)<1e-6)
})
function make(){
 const shared=new MeshBasicMaterial({name:'original'}),other=new MeshBasicMaterial({name:'second'})
 const a=new Mesh(new PlaneGeometry(),shared),b=new Mesh(a.geometry,shared),c=new Mesh(a.geometry,[shared,other]),unowned=new Mesh(a.geometry,shared)
 const m={nativeRenderers:new Map([[7,{name:'Body',meshes:[a,c]}],[8,{name:'other',meshes:[b]}]]),materialNames:x=>x===c?['Original','Unrelated']:['Original'],allowNativeShadowRestore:()=>true}
 return {m,a,b,c,unowned,shared,other}
}
test('presentation only masks owned primitive and actual supported material; rewinds, leaves action, changes shading safely',()=>{
 const {m,a,b,c,unowned,shared,other}=make(), t=['clip',2,[0,0,1],[[7,'Body',[[0,0],[.4,1]],[[0,1],[1,0]],[['Original',0]],[[0,1,-1],[1,0]]],[8,'Body',[[0,0]],[[0,1]],[['Original',1]],[[0,1]]]]]
 a.visible=false;a.castShadow=b.castShadow=c.castShadow=unowned.castShadow=true
 applyNativeRenderProperties(m,t,.2)
 assert.equal(a.visible,false);assert.equal(a.castShadow,false);assert.equal(c.castShadow,false);assert.equal(b.castShadow,true)
 assert.notEqual(a.material,shared);assert.equal(c.material[1],other);assert.equal(b.material,shared);assert.equal(unowned.material,shared)
 assert.equal(shared.userData.kivotosNativeDither,undefined)
 const overlay=a.material
 assert.equal(overlay.userData.kivotosNativeDither.value,.8)
 const shader={vertexShader:'#include <project_vertex>',fragmentShader:'#include <clipping_planes_fragment>',uniforms:{}}
 overlay.onBeforeCompile(shader,{})
 assert.match(shader.fragmentShader,/333\.333344/);assert.equal(shader.uniforms.kivotosOriginalDither.value,.8)
 applyNativeRenderProperties(m,t,.6);assert.equal(a.material,overlay);assert.equal(a.material.userData.kivotosNativeDither.value,.4);assert.equal(a.castShadow,true)
 applyNativeRenderProperties(m,t,1);assert.equal(a.material,shared);assert.equal(c.material[0],shared)
 applyNativeRenderProperties(m,t,.2);assert.equal(a.material,overlay);assert.equal(a.castShadow,false)
 const replacement=new MeshBasicMaterial();a.material=replacement
 applyNativeRenderProperties(m,t,.2);assert.notEqual(a.material,replacement);assert.notEqual(a.material,overlay)
 let disposed=0;overlay.addEventListener('dispose',()=>disposed++)
 applyNativeRenderProperties(m,undefined,0)
 assert.equal(a.material,replacement);assert.equal(b.material,shared);assert.equal(c.material[0],shared);assert.equal(a.castShadow,true);assert.equal(disposed,1)
 releaseNativeRenderProperties(m);assert.equal(disposed,1)
})
test('real MXWeapon and ring use their supported source RGB/alpha, never legacy color on an opaque material',()=>{
 const hina=nativeRenderProperties('Hina',{name:'Public01',duration:2.6666667},31)
 assert.ok(hina)
 const h=hina[3].find(l=>l[6]),col=h[6][0][1]
 assert.deepEqual(col[3],[]);assert.ok(Math.abs(col[0][0][1]-.588)<1e-6)
 const {m,a,b,shared}=make()
 m.nativeRenderers=new Map([[h[0],{name:h[1],meshes:[a]}]])
 m.materialNames=()=>['Hina_Original_Weapon']
 applyNativeRenderProperties(m,hina,0);const own=a.material
 assert.ok(Math.abs(own.color.r-.588)<1e-6);assert.equal(own.opacity,1)
 applyNativeRenderProperties(m,hina,2.6);assert.ok(own.color.g<.07);assert.equal(b.material,shared);assert.equal(shared.color.r,1)
 releaseNativeRenderProperties(m);assert.equal(a.material,shared)
 const ring=nativeRenderProperties('Kikyou (Swimsuit) (Special)',{name:'Appear',duration:3.6666667},4)
 const l=ring[3].find(v=>v[6]);m.nativeRenderers=new Map([[l[0],{name:l[1],meshes:[a]}]]);m.materialNames=()=>['FX_MAT_CH0225_Halo']
 for(const [t,expected] of [[0,0],[.25,.5],[.6,1],[.25,.5]]){applyNativeRenderProperties(m,ring,t);assert.equal(a.material.opacity,expected);assert.equal(a.material.color.r,1)}
 releaseNativeRenderProperties(m);assert.equal(a.material,shared)
})
test('original keyword default applies only to explicitly enabled material; cinematic switches own subsequent shadows',()=>{
 const {m,a,c,shared}=make();a.castShadow=true
 const t=['clip',2,[0,0,1],[[7,'Body',[[0,0]],[],[['Original',0],['Unrelated',1]],[[0,1]]]]]
 applyNativeRenderProperties(m,t,.2);assert.equal(a.material,shared);assert.equal(c.material[0],shared);assert.equal(c.material[1].userData.kivotosNativeDither.value,1)
 m.allowNativeShadowRestore=()=>false;releaseNativeRenderProperties(m);assert.equal(a.castShadow,false)
})
