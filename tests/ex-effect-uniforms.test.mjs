import test from 'node:test'
import assert from 'node:assert/strict'
import { exEffectUniforms } from '../src/engine/ExEffectUniforms.ts'

test('old material properties use the scalar or vector type declared by the active shader', () => {
  const source = {
    program: { vertex: 'UNITY_UNIFORM mediump float _SpecPower;', fragment: 'uniform highp vec4 _Color;' },
    floats: { _SpecPower: 195, _Color: 0 },
    vectors: { _SpecPower: [128, 512, 131.6, 128], _Color: [1, 0.75, 0.4, 1] },
  }
  const uniforms = exEffectUniforms(source)
  assert.equal(uniforms._SpecPower.value, 195)
  assert.deepEqual(uniforms._Color.value.toArray(), [1, 0.75, 0.4, 1])
})

test('legacy material packs restore serialized UV scales while a newly baked value takes precedence', () => {
  const old = { program: { vertex: '', fragment: '' }, floats: {}, vectors: {} }
  const serialized = { _Tex_Distort_ST: [3, 1, 0, 0] }
  const restored = exEffectUniforms(old, serialized)
  assert.deepEqual(restored._Tex_Distort_ST.value.toArray(), [3, 1, 0, 0])
  restored._Tex_Distort_ST.value.set(0, 0, 0, 0)
  assert.deepEqual(serialized._Tex_Distort_ST, [3, 1, 0, 0])
  const authored = exEffectUniforms({ ...old, vectors: { _Tex_Distort_ST: [1, 0.5, 0, 0] } }, serialized)
  assert.deepEqual(authored._Tex_Distort_ST.value.toArray(), [1, 0.5, 0, 0])
})
