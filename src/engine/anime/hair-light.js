import * as T from 'three'

// Project only the animated hair from the light. The face shader is the
// only receiver, so the rear hair cannot tint the costume or eyes.
export function hairLight(hairs, uniforms) {
  const size = 512
  const target = new T.WebGLRenderTarget(size, size, { depthTexture: new T.DepthTexture(size, size) })
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 3)
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide, colorWrite: false })
  const proxies = hairs.map((source) => {
    const mesh = source.clone(false)
    mesh.morphTargetInfluences = source.morphTargetInfluences
    mesh.material = material
    mesh.matrixAutoUpdate = false
    mesh.frustumCulled = false
    scene.add(mesh)
    return { source, mesh }
  })
  uniforms.hairMap.value = target.depthTexture
  const direction = new T.Vector3(),
    center = new T.Vector3()
  function render(renderer, view, fromBind, profile) {
    const radius = profile.z
    center.set(profile.x, -radius * 0.5, profile.y).applyMatrix4(fromBind)
    direction.copy(uniforms.sun.value).transformDirection(view.matrixWorld)
    const width = radius * 1.46
    camera.position.copy(center).addScaledVector(direction, 6 * radius)
    camera.up.set(0, 1, 0).transformDirection(view.matrixWorld)
    camera.lookAt(center)
    Object.assign(camera, {
      left: -width,
      right: width,
      top: width,
      bottom: -width,
      near: radius,
      far: 11 * radius,
    })
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    uniforms.lightSpace.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    for (const { source, mesh } of proxies) {
      mesh.visible = source.visible
      mesh.matrix.copy(source.matrixWorld)
      mesh.bindMatrix.copy(source.bindMatrix)
      mesh.bindMatrixInverse.copy(source.bindMatrixInverse)
    }
    renderer.setScissorTest(false)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
  }
  return {
    render,
    dispose() {
      target.dispose()
      material.dispose()
    },
  }
}
