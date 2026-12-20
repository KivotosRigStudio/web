import { Matrix4, type Camera } from 'three'
import type { Rect, Viewport } from './exportSpec'

export interface CaptureRaster { left: number; top: number; width: number; height: number }
export interface CaptureWindow {
  view: Viewport; crop: Rect; pixels: CaptureRaster; buffer: [number,number]; projection: Matrix4
}
/**
 * Render the requested crop directly at its output pixel density, not a giant
 * WebGL canvas containing both sidebars. Keep a small guard band for bloom/edges.
 * Orthographic and perspective preview matrices have the same clip-space affine.
 */
export function captureWindow(view: Viewport, rect: Rect, w: number, h: number): CaptureWindow | undefined {
  if (!(rect.width>0 && rect.height>0 && w>0 && h>0) ||
      rect.x < -1e-5 || rect.y < -1e-5 || rect.x+rect.width>view.width+1e-5 || rect.y+rect.height>view.height+1e-5) return
  if(Math.abs(view.width-rect.width)<1e-5 && Math.abs(view.height-rect.height)<1e-5)return
  const sx=w/rect.width, sy=h/rect.height
  const pad=(available:number,scale:number)=>Math.max(0,Math.min(96,Math.floor(available*scale+1e-7)))
  const left=pad(rect.x,sx),top=pad(rect.y,sy),
    right=pad(view.width-rect.x-rect.width,sx),bottom=pad(view.height-rect.y-rect.height,sy)
  const targetW=w+left+right,targetH=h+top+bottom
  const outer={x:rect.x-left/sx,y:rect.y-top/sy,width:targetW/sx,height:targetH/sy}
  const crop={x:left/sx,y:top/sy,width:rect.width,height:rect.height}
  const scaleX=view.width/outer.width,scaleY=view.height/outer.height
  const tx=(view.width-outer.width-2*outer.x)/outer.width,ty=(2*outer.y+outer.height-view.height)/outer.height
  const projection=new Matrix4().set(scaleX,0,0,tx, 0,scaleY,0,ty, 0,0,1,0, 0,0,0,1)
  return {view:{width:outer.width,height:outer.height,dpr:view.dpr,safe:crop},crop,
    pixels:{left,top,width:w,height:h},buffer:[targetW,targetH],projection}
}

export function withCaptureView<T>(camera: Camera, window: CaptureWindow | undefined, draw:()=>T): T {
  if(!window)return draw()
  const matrix=camera.projectionMatrix.clone(),inverse=camera.projectionMatrixInverse.clone()
  camera.projectionMatrix.premultiply(window.projection)
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  try{return draw()}
  finally{camera.projectionMatrix.copy(matrix);camera.projectionMatrixInverse.copy(inverse)}
}
