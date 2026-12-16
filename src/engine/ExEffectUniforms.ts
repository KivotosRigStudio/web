import { Vector4, type IUniform } from 'three'

export function exEffectUniforms(source: {
  floats: Record<string, number>
  vectors: Record<string, number[]>
  program: { vertex: string; fragment: string }
}, textureTransforms?: Record<string, number[]>) {
  const uniforms: Record<string, IUniform> = {}
  // Earlier baked packs omitted a texture's UV transform when the sampler was stripped.
  if (textureTransforms) {
    for (const [name, values] of Object.entries(textureTransforms)) {
      if (!(name in source.vectors)) uniforms[name] = { value: new Vector4().fromArray(values) }
    }
  }
  for (const [name, value] of Object.entries(source.floats)) uniforms[name] = { value }
  let scalarNames: Set<string> | undefined
  for (const [name, values] of Object.entries(source.vectors)) {
    if (Object.hasOwn(source.floats, name)) {
      // Unity keeps obsolete values in its serialized material even after the shader changes type.
      const declarations = /\b(?:UNITY_UNIFORM|uniform)\s+(?:(?:lowp|mediump|highp)\s+)?(?:float|int|uint|bool)\s+(\w+)\s*;/g
      scalarNames ??= new Set(Array.from((source.program.vertex + '\n' + source.program.fragment)
        .matchAll(declarations), match => match[1]))
      if (scalarNames.has(name)) continue
    }
    uniforms[name] = { value: new Vector4().fromArray(values) }
  }
  return uniforms
}
