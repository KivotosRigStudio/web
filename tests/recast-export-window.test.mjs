import test from 'node:test'
import assert from 'node:assert/strict'
import {OrthographicCamera,PerspectiveCamera,Vector3} from 'three'
import {captureWindow,withCaptureView} from '../src/engine/exportWindow.ts'
import {cropRect} from '../src/engine/exportSpec.ts'
const v={width:1280,height:720,dpr:1,safe:{x:320.390625,y:76,width:639.21875,height:554}}
for(const c of [new PerspectiveCamera(42,1280/720,.01,500),new OrthographicCamera(-1.4,1.4,.8,-.8,.01,500)]){
  test('pixel-identical coordinate transform for '+c.type+' at UHD in an off-center crop',()=>{
    c.position.set(.25,.17,3);c.lookAt(0,.3,0);c.setViewOffset(1280,720,23,-18,1280,720);c.updateMatrixWorld(true)
    const rect=cropRect(v,'16:9'),w=3840,h=2160,sx=w/rect.width,sy=h/rect.height,layout=captureWindow(v,rect,w,h)
    assert.ok(layout.buffer[0]<4200 && layout.buffer[1]<2500)
    const old=c.projectionMatrix.clone(),inv=c.projectionMatrixInverse.clone()
    for(const point of [new Vector3(0,.1,.2),new Vector3(-.3,.2,0),new Vector3(.7,-.35,-.3)]){
      const p=point.clone().project(c),x=((p.x+1)*v.width/2-rect.x)*sx,y=((1-p.y)*v.height/2-rect.y)*sy
      const q=withCaptureView(c,layout,()=>point.clone().project(c))
      assert.ok(Math.abs((q.x+1)*layout.buffer[0]/2-layout.pixels.left-x)<1e-8)
      assert.ok(Math.abs((1-q.y)*layout.buffer[1]/2-layout.pixels.top-y)<1e-8)
      assert.deepEqual(c.projectionMatrix.elements,old.elements);assert.deepEqual(c.projectionMatrixInverse.elements,inv.elements)
    }
    assert.throws(()=>withCaptureView(c,layout,()=>{throw Error('cancel')}),/cancel/);assert.deepEqual(c.projectionMatrix.elements,old.elements)
    assert.equal(captureWindow(v,{x:0,y:0,width:1280,height:720},3840,2160),undefined)
  })
}
