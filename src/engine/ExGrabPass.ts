import {
  HalfFloatType, LinearFilter, Mesh, RawShaderMaterial, Scene, WebGLRenderTarget,
  type BufferGeometry, type PerspectiveCamera, type WebGLRenderer,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// The JP GrabpassRenderer copies its camera color after transparent geometry,
// then draws only the GrabPass shader tag, with no depth attachment.
export class ExGrabPass {
  private readonly scene = new Scene()
  readonly particles = new Scene()
  get active() { return this.particles.children.some(o => o.visible) }
  private readonly draws: { source: Mesh<BufferGeometry, RawShaderMaterial>; proxy: Mesh }[] = []
  private readonly copy = new RawShaderMaterial({
    uniforms: { image: { value: null } },
    depthTest: false, depthWrite: false,
    vertexShader: 'attribute vec3 position; attribute vec2 uv; varying vec2 coord; void main(){coord=uv;gl_Position=vec4(position,1.);}',
    fragmentShader: 'precision highp float; varying vec2 coord; uniform sampler2D image; void main(){gl_FragColor=texture2D(image,coord);}',
  })
  private readonly blit = new FullScreenQuad(this.copy)
  private readonly texture = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false,
  })

  bind(source: Mesh<BufferGeometry, RawShaderMaterial>) {
    const proxy = new Mesh(source.geometry, source.material)
    proxy.matrixAutoUpdate = false
    proxy.frustumCulled = false
    proxy.renderOrder = source.renderOrder
    proxy.material.depthTest = proxy.material.depthWrite = false
    this.draws.push({ source, proxy })
    this.scene.add(proxy)
  }

  render(renderer: WebGLRenderer, camera: PerspectiveCamera, target: WebGLRenderTarget) {
    let visible = false
    for (const { source, proxy } of this.draws) {
      proxy.visible = source.visible && source.material.visible
      if (!proxy.visible) continue
      proxy.matrix.copy(source.matrixWorld)
      proxy.matrixWorldNeedsUpdate = true
      proxy.renderOrder = source.renderOrder
      source.material.uniforms._ScaledScreenParams.value.set(target.width, target.height,
        1 + 1 / target.width, 1 + 1 / target.height)
      source.material.uniforms._GrabPassTexture.value = this.texture.texture
      visible = true
    }
    if (!visible && !this.active) return
    for (const object of this.particles.children) {
      if (!object.visible) continue
      const uniforms = (object as Mesh<BufferGeometry, RawShaderMaterial>).material.uniforms
      uniforms._GrabPassTexture.value = this.texture.texture
      uniforms.resolution.value.set(target.width, target.height)
    }
    this.texture.setSize(Math.max(1, Math.floor(target.width / 2)), Math.max(1, Math.floor(target.height / 2)))
    this.copy.uniforms.image.value = target.texture
    const previous = renderer.getRenderTarget(), clear = renderer.autoClear
    try {
      renderer.autoClear = false
      renderer.setRenderTarget(this.texture)
      this.blit.render(renderer)
      renderer.setRenderTarget(target)
      if (visible) renderer.render(this.scene, camera)
      if (this.active) renderer.render(this.particles, camera)
    } finally {
      renderer.setRenderTarget(previous)
      renderer.autoClear = clear
    }
  }

  dispose() {
    this.scene.clear()
    this.particles.clear()
    this.draws.length = 0
    this.texture.dispose()
    this.copy.dispose()
    // FullScreenQuad shares its triangle geometry across instances.
  }
}
