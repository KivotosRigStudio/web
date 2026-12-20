import { SkinnedMesh, type Object3D, type Mesh } from 'three'
import { canonicalBoneName, mirrorBoneName } from './RigDefinition'

const anatomical = /^bip001(?:_(?:head|neck|spine[012]?|pelvis|[lr]_(?:clavicle|upperarm|forearm|hand|thigh|calf|foot)))?$/
export function sourceBoneKey(node: Object3D) {
  // GLTFLoader must uniquify names used by AnimationMixer (e.g. Bip001_Head_1).
  // Its original raw glTF spelling is the semantic key; keep node.name for tracks/UI.
  return canonicalBoneName(typeof node.userData?.name === 'string' ? node.userData.name : node.name)
}

// Only the positive skin weights of a body renderer and their *actual* ancestors
// establish anatomical ownership. A halo template may contain an entire spare
// Biped with the same names; a palette entry with weight 0 proves nothing.
export function weightedOwner(nodes: readonly Object3D[], body: readonly Mesh[]) {
  const keys = new Set<string>(), ambiguous = new Set<string>()
  for(const n of nodes) {
    const k=sourceBoneKey(n)
    if (!anatomical.test(k)) continue
    if(keys.has(k))ambiguous.add(k);else keys.add(k)
  }
  const owns=new Set<Object3D>()
  if(!ambiguous.size)return owns
  for(const mesh of body) {
    if(!(mesh instanceof SkinnedMesh) || !/(?:^|_)(?:body|torso)(?:_|$)/i.test(mesh.name+'_'+[mesh.material].flat().map(m=>m?.name).join('_')))continue
    const idx=mesh.geometry.getAttribute('skinIndex'),wt=mesh.geometry.getAttribute('skinWeight')
    if(!idx || !wt)continue
    const used=new Set<number>()
    for(let v=0;v<wt.count;v++)for(let j=0;j<Math.min(4,wt.itemSize);j++)if(wt.getComponent(v,j)>1e-6)used.add(idx.getComponent(v,j))
    for(const i of used) {
      for(let n:Object3D|null=mesh.skeleton.bones[i];n;n=n.parent) {
        const k=sourceBoneKey(n)
        if(ambiguous.has(k))owns.add(n)
        if(k==='bip001')break
      }
    }
  }
  return owns
}

// Only structural prefixes differ between wardrobe variants; keep the full parent
// path available as evidence instead of binding to the last object of that name.
export function bonePath(node: Object3D, root: Object3D) {
  const path: string[] = []
  for (let n: Object3D | null = node; n && n !== root; n = n.parent)
    path.push(sourceBoneKey(n))
  return path
}

export interface NamedJoint { node: Object3D; key: string; path: string[]; primaryWeight?: boolean }

function preferred<T extends NamedJoint>(g:T[]){
  if(g.length <= 1 || !anatomical.test(g[0].key)) return g
  const weighted=g.filter(j=>j.primaryWeight)
  if(weighted.length===1)return weighted
  // In animation-only GLBs the secondary halo can have no body mesh at all.
  const body=g.filter(j=>!j.path.some(k=>k.includes('halo') || /^weapon(?:_|$)/.test(k)))
  return body.length?body:g
}
function sole<T>(groups: ReadonlyMap<string, T[]>, choose = (g:T[])=>g) {
  return new Map([...groups].flatMap(([key,g])=>{const v=choose(g);return v.length===1?[[key,v[0]] as const]:[]}))
}

export class RigBinding<T extends NamedJoint> {
  readonly families = new Map<string, T[]>()
  readonly byKey: ReadonlyMap<string, T>
  readonly byName: ReadonlyMap<string, T>
  constructor(joints: T[]) {
    const names = new Map<string, T[]>()
    for (const j of joints) {
      const family = this.families.get(j.key)
      if (family) family.push(j); else this.families.set(j.key, [j])
      const named = names.get(j.node.name)
      if (named) named.push(j); else names.set(j.node.name, [j])
    }
    this.byKey = sole(this.families,preferred)
    this.byName = sole(names)
  }
}

// On either repeated side require a unique, mutual best suffix match. Do not
// drive two unrelated branches with the same transform, even when one rig has
// just one hand. An unresolved binding leaves the actor in its authored pose.
export function mapBranches<T extends NamedJoint>(targets: RigBinding<T>, sources: RigBinding<T>, mirror: boolean) {
  const result = new Map<T, T>()
  const score = (a: T, b: T) => {
    const p = a.path, q = b.path, limit = Math.min(p.length, q.length)
    let i = 0
    while (i < limit && (mirror ? mirrorBoneName(p[i]) : p[i]) === q[i]) i++
    return i
  }
  const best = (from: T, candidates: T[], reverse: boolean) => {
    let found: T | undefined, value = 1
    for (const c of candidates) {
      const v = reverse ? score(c, from) : score(from, c)
      if (v > value) { value = v; found = c } else if (v === value) found = undefined
    }
    return found
  }
  for (const [key, original] of targets.families) {
    const raw=sources.families.get(mirror ? mirrorBoneName(key) : key)
    if(!raw?.length)continue
    const dst=preferred(original),src=preferred(raw)
    if (dst.length === 1 && src.length === 1) { result.set(dst[0], src[0]); continue }
    for (const j of dst) {
      const s = best(j, src, false)
      if (s && best(s, dst, true) === j) result.set(j, s)
    }
  }
  return result
}
