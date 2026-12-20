import { BufferGeometry, type Object3D, type SkinnedMesh } from 'three'
import { canonicalBoneName, weaponKey } from './RigDefinition'

const equipmentBone = /^(?:bone_)?(?:magazine|buttstock|buttstack|shield|sheild|telescope|rocket)(?:_|\d|$)/
const trinityHandProps = /^(?:bone_)?(?:bag|phone)(?:_|\d|$)/

/** Some prefabs pack handheld equipment and the uniform into one skinned primitive. */
export function withoutBorrowedCutinGear(mesh: SkinnedMesh, group: string, weaponOnly = false) {
  const source = mesh.geometry
  const { skinIndex, skinWeight, position } = source.attributes
  if (!skinIndex || !skinWeight || !position) return
  const trinityFieldStudent = /^(?:OL_)?NP0024_Body$/i.test(group)
  const isGearRoot = (name: string) => {
    const key = canonicalBoneName(name)
    return weaponKey.test(key) || /^(?:bip001_(?:prop|weapon)|bone_weapon)_?\d+$/.test(key) ||
      (weaponOnly ? /^(?:bone_)?(?:magazine|buttstock|buttstack)(?:_|\d|$)/.test(key) :
        equipmentBone.test(key) || (trinityFieldStudent && trinityHandProps.test(key)))
  }
  const bikePrefab = !weaponOnly && /^(?:OL_)?Ladies(?:Boss)?_Biker_/i.test(group)
  const isGear = mesh.skeleton.bones.map(bone => {
    let vehicleBranch = bikePrefab
    for (let node: Object3D | null = bone; node; node = node.parent) {
      const key = canonicalBoneName(node.name)
      // The rider and motorcycle share bone_body. Character_root starts the
      // rider subtree, so only the vehicle's other branches count as props.
      if (key === 'character_root') vehicleBranch = false
      if ((vehicleBranch && key === 'bone_body') || isGearRoot(node.name)) return true
      if (node === mesh) break
    }
    return false
  })
  if (!isGear.some(Boolean)) return

  // Retain mixed triangles at sewn/worn seams. Only remove triangles whose
  // three vertices belong to the equipment, including its animated children.
  const gearVertices = new Map<number, boolean>()
  const isGearVertex = (vertex: number) => {
    const cached = gearVertices.get(vertex)
    if (cached !== undefined) return cached
    let gear = 0, total = 0
    for (let i = 0; i < skinWeight.itemSize; i++) {
      const weight = skinWeight.getComponent(vertex, i)
      total += weight
      if (isGear[skinIndex.getComponent(vertex, i)]) gear += weight
    }
    const result = total > 0 && gear >= total * 0.95
    gearVertices.set(vertex, result)
    return result
  }

  const sourceCount = source.index?.count ?? position.count
  const first = source.drawRange.start
  const end = Math.min(sourceCount, first + source.drawRange.count)
  const groups = source.groups.length ? source.groups : [{ start: first, count: end - first, materialIndex: 0 }]
  const index: number[] = []
  const filteredGroups: typeof source.groups = []
  let removed = false
  const vertex = (index: number) => source.index?.getX(index) ?? index
  for (const group of groups) {
    const start = index.length
    const stop = Math.min(end, group.start + group.count)
    for (let i = Math.max(first, group.start); i + 2 < stop; i += 3) {
      const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2)
      if (isGearVertex(a) && isGearVertex(b) && isGearVertex(c)) removed = true
      else index.push(a, b, c)
    }
    if (source.groups.length) filteredGroups.push({ start, count: index.length - start, materialIndex: group.materialIndex })
  }
  if (!removed) return

  const filtered = new BufferGeometry()
  for (const [key, value] of Object.entries(source.attributes)) filtered.setAttribute(key, value)
  filtered.morphAttributes = source.morphAttributes
  filtered.morphTargetsRelative = source.morphTargetsRelative
  filtered.boundingBox = source.boundingBox
  filtered.boundingSphere = source.boundingSphere
  filtered.setIndex(index)
  for (const group of filteredGroups) filtered.addGroup(group.start, group.count, group.materialIndex)
  return filtered
}
