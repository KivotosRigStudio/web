import test from 'node:test'
import assert from 'node:assert/strict'
import { MeshDepthMaterial, ShaderLib, ShaderMaterial, Vector3 } from 'three'
import { applyExShadowCasterBias, resetExShadowCasterBias, setExShadowCasterBias } from '../src/engine/ExShadowCaster.ts'
import { bindExShadows } from '../src/engine/ExLighting.ts'

test('native caster bias uses the directional texel size and is cleared on leaving the cut-in', () => {
  const depth = new MeshDepthMaterial()
  const shader = { vertexShader: ShaderLib.depth.vertexShader, uniforms: {} }
  applyExShadowCasterBias(depth)
  applyExShadowCasterBias(depth)
  depth.onBeforeCompile(shader, {})
  assert.equal((shader.vertexShader.match(/uniform vec3 exCasterLightDirection, exCasterBias;/g) ?? []).length, 1)
  assert.match(shader.vertexShader, /clamp\(dot\(l, n\), 0.0, 1.0\)/)
  setExShadowCasterBias(new Vector3(0, 0, -1), .25, .18, .125)
  assert.deepEqual(shader.uniforms.exCasterLightDirection.value.toArray(), [0, 0, -1])
  assert.deepEqual(shader.uniforms.exCasterBias.value.toArray(), [-.03125, -.0225, 1])
  resetExShadowCasterBias()
  assert.deepEqual(shader.uniforms.exCasterBias.value.toArray(), [0, 0, 0])
  const receiver = new ShaderMaterial()
  bindExShadows(receiver)
  assert.deepEqual(receiver.uniforms._ShadowCoordModifier.value.toArray(), [0, 0, 0, 0])
})
