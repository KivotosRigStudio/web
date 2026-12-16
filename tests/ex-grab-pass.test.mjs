import assert from 'node:assert/strict'
import test from 'node:test'
import { BufferGeometry, HalfFloatType, LinearFilter, Mesh, PerspectiveCamera, RawShaderMaterial, Vector4, WebGLRenderTarget } from 'three'
import { ExGrabPass } from '../src/engine/ExGrabPass.ts'

test('the cut-in distortion reads a half-size copy and restores the caller’s render target', () => {
  const pass = new ExGrabPass()
  const source = new Mesh(new BufferGeometry(), new RawShaderMaterial({
    uniforms: { _ScaledScreenParams: { value: new Vector4() }, _GrabPassTexture: { value: null } },
  }))
  source.position.set(4, 2, 1)
  source.updateMatrixWorld()
  pass.bind(source)
  const camera = new PerspectiveCamera()
  const output = new WebGLRenderTarget(641, 359)
  const previous = new WebGLRenderTarget()
  const draws = []
  let target = previous
  const renderer = {
    autoClear: true,
    getRenderTarget: () => target,
    setRenderTarget: value => { target = value },
    render(object) {
      assert.equal(this.autoClear, false)
      draws.push({ target, object })
    },
  }
  try {
    source.visible = false
    pass.render(renderer, camera, output)
    assert.equal(draws.length, 0)
    source.visible = true
    pass.render(renderer, camera, output)
    assert.equal(draws.length, 2)
    const [copy, composite] = draws
    assert.deepEqual([copy.target.width, copy.target.height], [320, 179])
    assert.equal(copy.target.depthBuffer, false)
    assert.equal(copy.target.texture.type, HalfFloatType)
    assert.equal(copy.target.texture.minFilter, LinearFilter)
    assert.equal(copy.object.material.uniforms.image.value, output.texture)
    assert.equal(composite.target, output)
    const proxy = composite.object.children[0]
    assert.equal(proxy.material.uniforms._GrabPassTexture.value, copy.target.texture)
    assert.deepEqual(proxy.material.uniforms._ScaledScreenParams.value.toArray(), [641, 359, 1 + 1 / 641, 1 + 1 / 359])
    assert.equal(proxy.geometry, source.geometry)
    assert.deepEqual(proxy.matrix.elements, source.matrixWorld.elements)
    assert.equal(proxy.material.depthTest, false)
    assert.equal(proxy.material.depthWrite, false)
    assert.equal(renderer.autoClear, true)
    assert.equal(target, previous)
    renderer.render = () => { throw new Error('copy interrupted') }
    assert.throws(() => pass.render(renderer, camera, output), /copy interrupted/)
    assert.equal(renderer.autoClear, true)
    assert.equal(target, previous)
  } finally {
    pass.dispose()
    source.material.dispose()
    source.geometry.dispose()
    output.dispose()
    previous.dispose()
  }
})
