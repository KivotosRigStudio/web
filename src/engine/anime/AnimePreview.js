import { animeDefaults as defaults } from './settings'
import * as T from 'three'
import { measureFace } from './face-profile.js'
import { hairLight } from './hair-light.js'
import { material, uniforms } from './shader.js'

function prepare(actor, scene, target) {
  const parts = actor.bodyMeshes.flatMap((mesh) => {
    const src = actor.previewSource(mesh)
    return mesh.isSkinnedMesh && src?.map && !/weapon|halo|skillprop|^FX_MAT/i.test(src.name)
      ? [{ mesh, src, geometry: mesh.geometry }]
      : []
  })
  const skin = parts.find(
    (p) => /_Face$/i.test(p.src.name) && !(p.mesh.morphTargetInfluences?.[0] > 0.95),
  )?.mesh
  const eyes = parts.find((p) => /_EyeMouth$/i.test(p.src.name))?.mesh
  const head = skin?.skeleton.bones.findIndex((b) => /Bip001[ _]Head$/i.test(b.name))
  if (!eyes || !(head >= 0)) return
  let face
  try {
    face = measureFace(skin, eyes)
  } catch {
    return
  }
  const u = uniforms()
  u.depth.value = target.depthTexture
  u.regions.value = target.texture
  u.lit.value = 1
  u.profile.value = face.profile
  u.eyeA.value = face.landmarks[0]
  u.eyeB.value = face.landmarks[1]
  u.openness.value = face.openness
  const hair = hairLight(
    parts.filter((p) => /_Hair$/i.test(p.src.name)).map((p) => p.mesh),
    u,
  )
  for (const part of parts) {
    const { mesh, src } = part
    const make = (pass) => {
      const m = material(src, u, pass)
      if (mesh.geometry.hasAttribute('clothOffset')) m.defines.USE_CLOTH_OFFSET = 1
      return m
    }
    part.lit = make()
    if (/Mouth_\d/i.test(src.name)) {
      Object.assign(part.lit, { polygonOffset: true, polygonOffsetUnits: -8, polygonOffsetFactor: -1 })
      part.lit.uniforms.cut.value = 0.12
    }
    const proxy = (part.proxy = mesh.clone(false))
    proxy.matrixAutoUpdate = false
    proxy.frustumCulled = false
    proxy.morphTargetInfluences = mesh.morphTargetInfluences
    proxy.material = new T.MeshBasicMaterial({
      color: /_Hair$/i.test(src.name) ? 0xff0000 : 0,
      map: src.alphaTest ? src.map : null,
      alphaTest: src.alphaTest,
      side: src.side,
    })
    scene.add(proxy)
    if (/_(Eyebrow[0-9]*|EyeMouth)$/i.test(src.name)) {
      const eye = (part.overlay = mesh.clone(false))
      eye.morphTargetInfluences = mesh.morphTargetInfluences
      eye.material = make('OVERLAY')
      eye.renderOrder = 5
    }
    part.outline = mesh.children.find((c) => c.userData.isOutline && c.material.uniforms?.outlineWidth)
    if (part.outline && /_(Hair|Face|Body)$/i.test(src.name)) part.ink = make('HULL')
  }
  const bind = new T.Matrix4(),
    inv = new T.Matrix4(),
    dir = new T.Vector3()
  function local(out, v) {
    v.transformDirection(inv)
    out.set(v.x, v.z, -v.y)
  }
  return {
    parts,
    apply(renderer, cam, size, stage, undo) {
      const t = ((stage.animeAngle ?? 55) * Math.PI) / 180
      u.sun.value.set(Math.sin(t), 0.42, Math.cos(t)).normalize()
      u.warm.value.set(1.12, 1.08, 1.13)
      u.cold.value.set(0.35, 0.29, 0.58)
      for (const key in defaults) u[key].value = (stage.animeLevels?.[key] ?? defaults[key]) / 100
      u.screen.value.copy(size)
      u.clipRange.value.set(cam.near, cam.far)
      const scale = renderer.getPixelRatio(),
        height = size.y / scale
      u.pixel.value = scale * T.MathUtils.clamp(height / 240, 2, 6)
      bind
        .copy(skin.matrixWorld)
        .multiply(skin.bindMatrixInverse)
        .multiply(skin.skeleton.bones[head].matrixWorld)
        .multiply(skin.skeleton.boneInverses[head])
        .multiply(skin.bindMatrix)
      inv.copy(bind).invert()
      face.update(inv)
      const profile = face.profile
      dir.set(profile.x, 0, profile.y).applyMatrix4(bind).applyMatrix4(cam.matrixWorldInverse)
      const diameter = (profile.z * cam.projectionMatrix.elements[5]) / Math.max(0.01, -dir.z)
      u.width.value =
        ((stage.width / 25) * 0.58 * 4.45 * T.MathUtils.clamp(Math.sqrt(diameter / 0.23), 0.68, 1.52)) /
        height
      u.inkColor.value.set(stage.color)
      local(u.faceLight.value, dir.copy(u.sun.value).transformDirection(cam.matrixWorld))
      local(u.faceView.value, cam.getWorldDirection(dir).negate())
      if (u.bangs.value) hair.render(renderer, cam, bind, profile)
      const g = eyes.geometry,
        old = g.getAttribute('irisWeight')
      undo.push(() => (old ? g.setAttribute('irisWeight', old) : g.deleteAttribute('irisWeight')))
      g.setAttribute('irisWeight', face.mask)
      for (const { mesh, lit, proxy, overlay, outline, ink } of parts) {
        proxy.visible = mesh.visible && mesh.material.visible
        for (let parent = mesh.parent; parent && proxy.visible; parent = parent.parent)
          proxy.visible = parent.visible
        if (!proxy.visible) continue
        proxy.matrix.copy(mesh.matrixWorld)
        const original = mesh.material
        undo.push(() => {
          mesh.material = original
        })
        mesh.material = lit
        if (outline && ink) {
          const prior = outline.material,
            visible = outline.visible
          undo.push(() => {
            outline.material = prior
            outline.visible = visible
          })
          outline.material = ink
          outline.visible = stage.outline && stage.width > 0
        }
        if (overlay && u.through.value) {
          overlay.matrixAutoUpdate = false
          overlay.matrix.copy(mesh.matrix)
          mesh.parent.add(overlay)
          undo.push(() => overlay.removeFromParent())
        }
      }
    },
    dispose() {
      hair.dispose()
      for (const p of parts) {
        p.proxy.removeFromParent()
        p.proxy.material.dispose()
        p.lit.dispose()
        p.ink?.dispose()
        p.overlay?.material.dispose()
      }
    },
  }
}

export class AnimePreview {
  actors = new Map()
  scene = new T.Scene()
  size = new T.Vector2()
  target = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1),
    magFilter: T.NearestFilter,
    minFilter: T.NearestFilter,
  })

  render(renderer, scene, camera, actors, stage) {
    const prior = renderer.getRenderTarget(),
      scissor = renderer.getScissorTest()
    const size = prior ? this.size.set(prior.width, prior.height) : renderer.getDrawingBufferSize(this.size)
    this.target.setSize(size.x, size.y)
    for (const [a, item] of this.actors) {
      if (!actors.includes(a) || item?.parts.some((p) => p.mesh.geometry !== p.geometry)) {
        item?.dispose()
        this.actors.delete(a)
      }
    }
    scene.updateMatrixWorld(true)
    camera.updateMatrixWorld()
    const undo = []
    try {
      for (const actor of actors) {
        if (!this.actors.has(actor)) this.actors.set(actor, prepare(actor, this.scene, this.target))
        this.actors.get(actor)?.apply(renderer, camera, size, stage, undo)
      }
      if (this.scene.children.length) {
        renderer.setScissorTest(false)
        renderer.setRenderTarget(this.target)
        renderer.render(this.scene, camera)
        renderer.setRenderTarget(prior)
        renderer.setScissorTest(scissor)
      }
      renderer.render(scene, camera)
    } finally {
      for (const restore of undo.reverse()) restore()
      if (renderer.getRenderTarget() !== prior) renderer.setRenderTarget(prior)
      renderer.setScissorTest(scissor)
    }
  }

  dispose() {
    for (const item of this.actors.values()) item?.dispose()
    this.actors.clear()
    this.target.dispose()
  }
}
