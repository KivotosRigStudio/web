import type { Object3D } from 'three'
import { sourceBoneKey } from './RigBinding'

const roles = new WeakMap<Blob, string>()

export const turretCast = [
  {key:'hikari', actor:'Hikari', rig:'CH0242'},
  {key:'nozomi', actor:'Nozomi', rig:'CH0243'},
] as const

export function turretAction(scene: string) {
  if (/^scene\/twinsturret-highlander-mg-(op|phasechange)$/.test(scene))
    return 'npc/' + scene.slice(6) + '-cutin'
}

/** Preserve the catalog's source character without rewriting or retiming its GLB. */
export function tagMotionFile<T extends Blob>(file: T, rig: string): T {
  if (rig) roles.set(file, rig)
  return file
}

export function locateMotionBranch(source: string | ArrayBuffer | Blob, root: Object3D) {
  if (typeof source !== 'object') return
  const role = roles.get(source as Blob)?.toLowerCase()
  if (!role) return
  const twin = turretCast.find(t => t.rig.toLowerCase() === role)
  if (twin) {
    const branch = root.getObjectByName(twin.rig + '_root')
    if (!branch) throw Error('unresolved_recast_rig:' + role)
    // Preserve GLTFLoader's animation track names, remapping just the semantic keys.
    if (twin.key === 'nozomi') branch.traverse(node => {
      const name = node.userData.name ?? node.name
      if (/^Bip002(?:[ _]|$)/i.test(name))
        node.userData.name = name.replace(/^Bip002[ _]Prop1$/i, 'Bip001_Weapon').replace(/^Bip002/i, 'Bip001')
    })
    return branch
  }
  const branches: { name: string; node: Object3D }[] = []
  root.traverse(node => {
    const name = sourceBoneKey(node)
    // An ordinary model plus a HaloRoot sharing some humanoid names is not a
    // two-performer scene. Both hubs must declare an independently rooted biped.
    if (!name.startsWith('bone_root_') || !node.children.some(c => sourceBoneKey(c) === 'bip001')) return
    branches.push({ name: name.slice('bone_root_'.length), node })
  })
  if (branches.length < 2) return
  const selected = branches.filter(b => b.name === role)
  if (selected.length !== 1) throw Error('unresolved_recast_rig:' + role)
  return selected[0].node
}

export function motionBranchMembers(root: Object3D, branch?: Object3D) {
  if (!branch) return
  const included = new Set<Object3D>()
  branch.traverse(n => included.add(n))
  // Keep the stage and scene motion which parents this particular actor, not
  // its sibling actor's tracks. The original clip and both hierarchies remain.
  for (let n = branch.parent; n; n = n.parent) {
    included.add(n)
    if (n === root) break
  }
  return included
}
