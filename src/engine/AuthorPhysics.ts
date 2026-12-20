import type { Object3D } from 'three'

export interface ChainPhysics {
  damping: number; elasticity: number; stiffness: number; inert: number; hz: number
  gx: number; gy: number; gz: number
}

export function physicsFileKey(source: string | File | ArrayBuffer) {
  if (typeof source !== 'string') return
  try {
    const path = decodeURIComponent(new URL(source, 'https://asset.invalid/').pathname)
    return /(?:^|\/)((?:studio-models|story-actors|jp-actors)\/[^/]+\.glb)$/i.exec(path)?.[1]
  } catch { return }
}

type Associations = {get(node: Object3D): {nodes?: number} | undefined}
export async function bindFilePhysics(key: string, gltf: {nodes?: {name?: string}[]}, associations: Associations, root: Object3D) {
  const { default: data } = await import('../data/RecastPhysicsChunk')
  // The generated JSON arrays validate below; TypeScript infers mixed arrays, not fixed tuples.
  const files = data.files as unknown as Readonly<Record<string, [number, number[][]]>>
  const entry = files[key]
  if (!entry || entry[0] !== gltf.nodes?.length) return
  const actual = new Map<number, Object3D>()
  root.traverse(node => {
    const i = associations.get(node)?.nodes
    if (i !== undefined) actual.set(i, node)
  })
  const result = new Map<Object3D, ChainPhysics>()
  for (const [i, name, profile, rootIndex, rootName] of entry[1]) {
    if (gltf.nodes[i]?.name !== data.names[name] || gltf.nodes[rootIndex]?.name !== data.names[rootName]) continue
    const bone = actual.get(i), anchor = actual.get(rootIndex)
    if (!bone || !anchor || !anchor.getObjectById(bone.id)) continue
    const [damping, elasticity, stiffness, inert, hz, gx, gy, gz] = data.coeffs[profile]
    result.set(bone, { damping, elasticity, stiffness, inert, hz, gx, gy, gz })
  }
  return result
}
