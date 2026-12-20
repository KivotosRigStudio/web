import { MathUtils, Mesh, Vector3, type Object3D } from 'three'
import type { StudioModel } from './ModelLoader'

// Only these independently animated objects were measured against their native
// performers. A table, seat, blanket or game screen is not a hand target.
const grips: Readonly<Record<string, readonly string[]>> = {
  Furniture_300391: ['my_event088_gamingspace_gamepad','my_event088_gamingspace_gameconsole','my_event088_gamingspace_gameboy'],
  Furniture_301325: ['my_event098_blanketset_stick'],
}
const live = new WeakMap<StudioModel,Map<string,FurnitureGripSurface|null>>()
export function furnitureGripSurface(model:StudioModel,clip:string) {
  if (!grips[clip]) return
  let cache=live.get(model)
  if(!cache) live.set(model,cache=new Map())
  if(!cache.has(clip)){
    const selected=model.bodyMeshes.concat(model.propMeshes).filter(m=>grips[clip].includes(m.name))
    // Furniture exports may classify unlabelled drawables outside the body lists.
    if(!selected.length)model.root.traverse(n=>{if(n instanceof Mesh && grips[clip].includes(n.name))selected.push(n)})
    cache.set(clip,selected.length?new FurnitureGripSurface([...new Set(selected)]):null)
  }
  return cache.get(clip)??undefined
}

export class FurnitureGripSurface {
  private batches: {mesh:Mesh; indices:number[]; points:Vector3[]; visible:boolean}[]
  constructor(meshes: readonly Mesh[]) {
    this.batches=meshes.map(mesh=>{
      const count=mesh.geometry.attributes.position?.count??0, n=Math.min(count,128)
      const indices=Array.from({length:n},(_,i)=>n===1?0:Math.round(i*(count-1)/(n-1)))
      return {mesh,indices,points:indices.map(()=>new Vector3()),visible:false}
    })
  }
  refresh() {
    for(const b of this.batches) {
      b.visible=true
      for(let n:Object3D|null=b.mesh;n;n=n.parent)if(!n.visible){b.visible=false;break}
      if(!b.visible)continue
      b.mesh.updateWorldMatrix(true,false)
      for(const [i,v] of b.points.entries())b.mesh.getVertexPosition(b.indices[i],v).applyMatrix4(b.mesh.matrixWorld)
    }
  }
  strength(palm:Vector3, forearm:number) {
    if (!(forearm>1e-6)) return 0
    let d=Infinity
    for(const b of this.batches)if(b.visible)for(const p of b.points)d=Math.min(d,palm.distanceToSquared(p))
    // Fade as the *original* hand releases. A different arm length must not
    // create a permanent magnet on the controller during the later gesture.
    return 1-MathUtils.smoothstep(Math.sqrt(d)/forearm,.20,.44)
  }
}

// Stable palm contact point when first-finger pivots exist, wrist fallback for minimal rigs.
export function palmPoint(hand:Object3D,out:Vector3) {
  hand.updateWorldMatrix(true,true);const base=out.setFromMatrixPosition(hand.matrixWorld)
  let x=0,y=0,z=0,k=0
  for (const child of hand.children) {
    if(!/(?:_|\s)finger(?:_?)[123](?:$|_?0$)/i.test(child.name))continue
    const v=child.matrixWorld.elements;x+=v[12];y+=v[13];z+=v[14];k++
  }
  if(k)base.set(.35*base.x+.65*x/k,.35*base.y+.65*y/k,.35*base.z+.65*z/k)
  return out
}
