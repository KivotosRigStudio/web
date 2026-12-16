import { MeshDepthMaterial, Vector3 } from 'three'

const lightDirection = { value: new Vector3() }
const bias = { value: new Vector3() }
const patched = new WeakSet<MeshDepthMaterial>()

export function resetExShadowCasterBias() {
  bias.value.set(0, 0, 0)
}

export function setExShadowCasterBias(direction: Vector3, depth: number, normal: number, texel: number) {
  lightDirection.value.copy(direction)
  bias.value.set(-depth * texel, -normal * texel, 1)
}

/** Offset the skinned world-space vertex exactly once, in the directional shadow draw. */
export function applyExShadowCasterBias(material: MeshDepthMaterial) {
  if (patched.has(material)) return material
  patched.add(material)
  const compile = material.onBeforeCompile
  const cacheKey = material.customProgramCacheKey() + '/exDirectionalShadowBias'
  material.customProgramCacheKey = () => cacheKey
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer)
    shader.uniforms.exCasterLightDirection = lightDirection
    shader.uniforms.exCasterBias = bias
    shader.vertexShader = 'uniform vec3 exCasterLightDirection, exCasterBias;\n' + shader.vertexShader
      .replace('#ifdef USE_DISPLACEMENTMAP', '#if 1')
      .replace('#include <project_vertex>', `#include <project_vertex>
        if (exCasterBias.z > 0.0) {
          vec3 n = normalMatrix * objectNormal;
          n *= inversesqrt(max(dot(n, n), 1.17549435e-38));
          vec3 l = mat3(viewMatrix) * exCasterLightDirection;
          mvPosition.xyz += l * exCasterBias.x + n * ((1.0 - clamp(dot(l, n), 0.0, 1.0)) * exCasterBias.y);
          gl_Position = projectionMatrix * mvPosition;
          gl_Position.z = max(gl_Position.z, -gl_Position.w);
        }`)
  }
  material.needsUpdate = true
  return material
}
