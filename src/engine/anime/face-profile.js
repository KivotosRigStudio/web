import * as T from 'three'

// Shared vertex buffers include the whole student. Only inspect the indices
// actually drawn by this material.
function vertices(mesh) {
  const g = mesh.geometry
  return [...new Set(g.index?.array ?? Array.from({ length: g.attributes.position.count }, (_, i) => i))]
}
export function measureFace(face, eyes) {
  const bounds = new T.Box3(),
    point = new T.Vector3()
  for (const i of vertices(face))
    bounds.expandByPoint(point.fromBufferAttribute(face.geometry.attributes.position, i))
  const mid = (bounds.max.x + bounds.min.x) / 2,
    radius = (bounds.max.x - bounds.min.x) / 2
  const attr = eyes.geometry.attributes
  const mask = new T.BufferAttribute(new Float32Array(attr.position.count), 1)
  const sides = [0, 1].map(() => ({ iris: new T.Box3(), all: [] }))
  for (const i of vertices(eyes)) {
    point.fromBufferAttribute(attr.position, i)
    const side = sides[point.x > mid ? 1 : 0]
    let strength = 0
    for (let k = 0; k < 4; k++) {
      const bone = eyes.skeleton.bones[attr.skinIndex.getComponent(i, k)]?.name || ''
      const w = attr.skinWeight.getComponent(i, k)
      if (/Xtra_eye[LR]|Eyering_[LR]/i.test(bone)) strength += w
    }
    mask.setX(i, strength)
    if (strength > 0.45) side.iris.expandByPoint(point)

    side.all.push(i)
  }
  const centers = sides.map((side) => {
    if (side.iris.isEmpty()) {
      for (const i of side.all) {
        point.fromBufferAttribute(attr.position, i)
        if (point.z < bounds.min.z + radius * 1.32) side.iris.expandByPoint(point)
        mask.setX(i, 1)
      }
    }
    if (side.iris.isEmpty()) throw Error('眼部网格无法定位')
    return side.iris.getCenter(new T.Vector3())
  })
  if (!(radius > 0)) throw Error('Invalid face bounds')
  const eyeZ = (centers[0].z + centers[1].z) / 2
  const halfHeight = T.MathUtils.clamp(eyeZ - bounds.min.z, radius * 0.62, radius * 0.94)
  const profile = new T.Vector4(mid, eyeZ, radius, halfHeight)
  const landmarks = centers.map((center, i) => {
    const size = sides[i].iris.getSize(new T.Vector3())
    return new T.Vector4(
      center.x,
      center.z,
      Math.max(radius * 0.16, size.x * 0.5),
      Math.max(radius * 0.13, size.z * 0.5),
    )
  })
  const openness = new T.Vector2(1, 1)
  // The iris can remain full-sized behind the moving lids. Calibrate
  // independent L/R gaps in head space so turns don't look like blinks.
  const pairs = ['R', 'L'].map((id) => {
    const bone = (tail) => eyes.skeleton.bones.find((b) => b.name.endsWith('_' + tail))
    return { upper: bone('eye_' + id), lower: bone('bone_eye_D_' + id) }
  })
  function gap(pair, inv) {
    if (!pair.upper || !pair.lower) return 1
    const z = pair.upper.getWorldPosition(point).applyMatrix4(inv).z
    return z - pair.lower.getWorldPosition(point).applyMatrix4(inv).z
  }
  // Normalize against bind-space face size without seeking the user's timeline.
  function update(inv) {
    pairs.forEach((pair, i) => {
      openness.setComponent(
        i,
        pair.upper && pair.lower ? T.MathUtils.smoothstep(gap(pair, inv) / radius, 0.055, 0.18) : 1,
      )
    })
  }
  return { profile, landmarks, openness, update, mask }
}
