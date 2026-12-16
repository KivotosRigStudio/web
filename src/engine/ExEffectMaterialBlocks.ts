import { DiscreteInterpolant, Vector4, type IUniform } from 'three'

// Each key holds its native frame and either a scalar, a vector, or no value
// when Unity clears the override and restores the material's authored value.
export type EffectMaterialBlocks = Record<string, Record<string, number[][]>>

export class ExEffectMaterialBlocks {
  private bindings: { uniform: IUniform; vector?: Vector4; sampler: DiscreteInterpolant }[] = []

  bind(properties: Record<string, number[][]> | undefined, uniforms: Record<string, IUniform>) {
    for (const [name, keys] of Object.entries(properties ?? {})) {
      const uniform = uniforms[name]
      if (!uniform || !keys.length) continue
      const vector = uniform.value instanceof Vector4 ? uniform.value : undefined
      if (!vector && typeof uniform.value !== 'number') continue
      const defaults: number[] = vector ? vector.toArray() : [uniform.value]
      const frames: number[] = [], values: number[] = []
      if (keys[0][0] > 0) {
        frames.push(0)
        values.push(...defaults)
      }
      for (const [frame, ...sample] of keys) {
        if (sample.length && sample.length !== defaults.length) throw Error('invalidEffectMaterialBlock')
        frames.push(frame)
        values.push(...(sample.length ? sample : defaults))
      }
      const sampler = new DiscreteInterpolant(new Float32Array(frames), new Float32Array(values), defaults.length)
      this.bindings.push({ uniform, vector, sampler })
    }
  }

  sample(frame: number) {
    for (const { uniform, vector, sampler } of this.bindings) {
      const value = sampler.evaluate(frame)
      if (vector) vector.fromArray(value)
      else uniform.value = value[0]
    }
  }

  clear() { this.bindings.length = 0 }
}
