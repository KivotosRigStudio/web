import { Quaternion, type Object3D } from 'three'
import source from '../data/recastRotations.json' with { type: 'json' }
import type { RigSettings } from './RigDefinition'
type Row = [number, string, number, string]
const catalog = source as unknown as Readonly<Record<string, [number, Row[]]>>
type Index = {get(node: Object3D): {nodes?:number}|undefined}
export interface RotationLink {node: Object3D; source: Object3D}

export function originalRotationLinks(key: string, doc: {nodes?: {name?:string}[]}, associations: Index, root: Object3D) {
  const group=catalog[key]
  if (!group || doc.nodes?.length !== group[0]) return []
  const pool=new Map<number,Object3D>()
  root.traverse(n=>{const i=associations.get(n)?.nodes;if(i!==undefined)pool.set(i,n)})
  const links:RotationLink[]=[]
  for (const [i,name,j,ref] of group[1]) {
    const node=pool.get(i), source=pool.get(j)
    if (!node?.parent || !source || doc.nodes[i]?.name!==name || doc.nodes[j]?.name!==ref || node.getObjectById(source.id)) continue
    links.push({node,source})
  }
  return links
}

// Unity's full-weight, all-axis RotationConstraint with no offset locks the
// target's rotation to the source, not its position. Remain in actor space:
// an arbitrarily rotated or non-uniformly scaled Studio slot is not an IK target.
export class BorrowedRotationLinks {
  private saved = new Map<Object3D,Quaternion>()
  private inv = new Quaternion()
  private target = new Quaternion()
  constructor(readonly root:Object3D, readonly links:readonly RotationLink[]) {}
  private inActor(node:Object3D,q:Quaternion) {
    q.identity()
    for (let b:Object3D|null=node;b!==this.root;b=b.parent) {
      if(!b || Math.min(Math.abs(b.scale.x),Math.abs(b.scale.y),Math.abs(b.scale.z))<1e-7)return false
      q.premultiply(b.quaternion)
    }
    return true
  }
  restore(){
    for (const [n,q] of this.saved){n.quaternion.copy(q);n.updateWorldMatrix(true,true)}
    this.saved.clear()
  }
  apply(rig:RigSettings) {
    for(const {node,source} of this.links) {
      if(!node.parent || rig.overrides[node.name] || !this.inActor(node.parent,this.inv) || !this.inActor(source,this.target))continue
      this.saved.set(node,node.quaternion.clone())
      node.quaternion.copy(this.inv.invert()).multiply(this.target).normalize()
      node.updateWorldMatrix(true,true)
    }
  }
}
