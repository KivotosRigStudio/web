import {
  DepthTexture, WebGLRenderTarget, FrontSide, BackSide, type WebGLRenderer, type Scene, type PerspectiveCamera,
  CustomBlending, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor, DstColorFactor, ZeroFactor,
  AdditiveBlending, AmbientLight, BufferAttribute, BufferGeometry, DirectionalLight,
  Group, PointLight, SpotLight, Points, ShaderMaterial, Vector3, type Texture, Vector2, Vector4, Mesh, DoubleSide,
  InstancedBufferGeometry, InstancedBufferAttribute, NormalBlending, type Object3D,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { ExGrabPass } from './ExGrabPass'
import { canonicalBoneName } from './RigDefinition'
import type { BackgroundData, ParticleSampler, ParticleShader } from '../services/recastBackground'

// A sorted per-frame stream supports direct seeking and reverse scrubbing.
// Draw one batch per texture instead of allocating sprites for every spark.
function particleLayer(rows: Float32Array, camera: boolean, map?: Texture, mesh?: BufferGeometry, distort = false, basis?: Float32Array,
  atlas?: { frames: Float32Array; mask?: Texture; red?: boolean; additive?: boolean },
  fx?: { shader: ParticleShader; custom?: Float32Array; textures: Record<string, Texture>; fps: number }) {
  let capacity = 0, run = 0
  for (let i = 0; i < rows.length; i += 10) {
    run = i && rows[i] === rows[i - 10] ? run + 1 : 1
    capacity = Math.max(capacity, run)
  }
  const inst = mesh && new InstancedBufferGeometry()
  const geometry = inst ?? new BufferGeometry()
  if (inst && mesh) {
    inst.setIndex(mesh.index)
    inst.setAttribute('position', mesh.getAttribute('position'))
    inst.setAttribute('uv', mesh.getAttribute('uv'))
  }
  const rect = atlas && new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  if (rect) inst!.setAttribute('atlasRect', rect)
  const axes = basis ? [0,1,2].map(i => {
    const axis = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    inst!.setAttribute('axis' + i, axis)
    return axis
  }) : []
  const custom = fx?.custom ? [0, 1].map(i => {
    const attribute = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    inst!.setAttribute('custom' + i, attribute)
    return attribute
  }) : []
  const Attribute = mesh ? InstancedBufferAttribute : BufferAttribute
  const pos = new Attribute(new Float32Array(capacity * 3), 3)
  const shape = new Attribute(new Float32Array(capacity * 2), 2)
  const tint = new Attribute(new Float32Array(capacity * 4), 4)
  geometry.setAttribute(mesh ? 'offset' : 'position', pos)
  geometry.setAttribute('shape', shape)
  geometry.setAttribute('tint', tint)
  const material = new ShaderMaterial({
    uniforms: { maskMap: { value: atlas?.mask }, gain: { value: 1 }, resolution: { value: new Vector2() }, _GrabPassTexture: { value: null }, sprite: { value: map }, height: { value: 1 } },
    transparent: true, depthWrite: false, side: DoubleSide, blending: distort || (atlas && !atlas.additive) ? NormalBlending : AdditiveBlending, toneMapped: false,
    vertexShader: `
      uniform float height, gain;
      attribute vec3 offset, axis0, axis1, axis2;
      varying vec2 texcoord;
      attribute vec2 shape;
      attribute vec4 tint, atlasRect;
      varying vec4 ink;
      varying float angle;
      void main(){
        vec3 p = position;
        texcoord = ${atlas ? 'uv * atlasRect.xy + atlasRect.zw' : 'uv'};
        ${mesh ? 'float c=cos(shape.y),s=sin(shape.y); p.xy=mat2(c,s,-s,c)*p.xy; p*=shape.x;' : ''}
        ${basis ? 'p=mat3(axis0,axis1,axis2)*p;' : ''}
        ${mesh ? 'p+=offset;' : ''}
        gl_Position = projectionMatrix * ${camera ? 'vec4(-p.x,p.y,-p.z,1.)' : 'modelViewMatrix * vec4(p,1.)'};
        float size = shape.x * projectionMatrix[1][1] * .5 / max(.001, gl_Position.w);
        gl_PointSize = clamp(size * height, 1., height * .34);
        float fade = 1. - smoothstep(${mesh || distort ? '.32, 1.25' : '.09, .38'}, size);
        ink = vec4(tint.rgb, gain * tint.a ${atlas ? '' : '* fade'});
        angle = shape.y;
      }`,
    fragmentShader: `
      uniform sampler2D maskMap, sprite, _GrabPassTexture;
      uniform vec2 resolution;
      varying vec2 texcoord;
      varying vec4 ink;
      varying float angle;
      void main(){
        float c = cos(angle), s = sin(angle);
        vec2 p = mat2(c,s,-s,c) * (gl_PointCoord - .5);
        float mask = ${map ? 'step(max(abs(p.x),abs(p.y)),.5)' : '1. - smoothstep(.32,.5,length(p))'};
        vec4 texel = ${map ? 'texture2D(sprite, vec2(p.x,-p.y)+.5)' : 'vec4(1.,1.,1.,exp(-22.*dot(p,p)))'};
        ${mesh ? 'texel = texture2D(sprite, texcoord); mask = .55;' : ''}
        ${atlas ? 'mask = 1.;' : ''}
        ${atlas?.red ? 'texel = vec4(1.,1.,1.,texel.r * texel.a);' : ''}
        ${atlas?.mask ? 'mask *= texture2D(maskMap, texcoord).r;' : ''}
        float alpha = clamp(ink.a,0.,1.) * texel.a * mask;
        ${distort ? `vec2 delta = (texel.rg - .5) * .018;
        gl_FragColor = vec4(texture2D(_GrabPassTexture, clamp(gl_FragCoord.xy/resolution + delta, .001,.999)).rgb, alpha);`
        : atlas ? 'gl_FragColor = vec4(pow(max(ink.rgb,vec3(0.)),vec3(2.2)) * texel.rgb, alpha);'
        : 'gl_FragColor = vec4(min(ink.rgb * texel.rgb, vec3(1.)), alpha * .34);'}
        #include <colorspace_fragment>
      }`,
  })
  const time = new Vector4()
  if (fx && mesh && inst) {
    const { shader } = fx
    material.blending = CustomBlending
    material.blendSrc = ({ 1: OneFactor, 2: DstColorFactor, 5: SrcAlphaFactor } as const)[shader.src]
    material.blendDst = ({ 0: ZeroFactor, 1: OneFactor, 10: OneMinusSrcAlphaFactor } as const)[shader.dst]
    material.side = ([DoubleSide, BackSide, FrontSide] as const)[shader.cull]
    material.depthWrite = shader.depthWrite
    material.depthTest = shader.depthTest
    material.forceSinglePass = true
    for (const [key, value] of Object.entries({ ...shader.params, ...fx.textures, _Time: time }))
      material.uniforms[key] = { value }
    if (material.uniforms._SoftParticlesN) {
      material.uniforms._CameraDepthTexture = { value: null }
      material.uniforms._ProjectionParams = { value: new Vector4() }
      material.uniforms._ZBufferParams = { value: new Vector4() }
      material.uniforms._GlobalMipBias = { value: new Vector2() }
      material.uniforms.unity_OrthoParams = { value: new Vector4() }
    }
    const color = mesh.getAttribute('particleColor')
    if (color) inst.setAttribute('particleColor', color)
    const varyings = shader.inputs.map(name => 'varying highp vec4 ' + name + ';').join('\n')
    material.vertexShader = `
      attribute vec3 offset, axis0, axis1, axis2;
      attribute vec4 tint, atlasRect, custom0, custom1, particleColor;
      ${varyings}
      void main() {
        vec3 p = mat3(axis0,axis1,axis2)*position + offset;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
        vec4 in_TEXCOORD0 = vec4(uv * atlasRect.xy + atlasRect.zw, 0., 0.);
        vec4 in_TEXCOORD1 = ${custom.length ? 'custom0' : 'vec4(0.)'};
        vec4 in_TEXCOORD2 = ${custom.length ? 'custom1' : 'vec4(0.)'};
        vec4 in_COLOR0 = tint ${color ? '* particleColor' : ''};
        ${shader.vertex}
      }`
    material.fragmentShader = `
      ${varyings}
      ${shader.fragment}
      void main() {
        shadeParticle();
        gl_FragColor = SV_Target0;
        #include <colorspace_fragment>
      }`
  }
  const points = inst ? new Mesh(inst, material) : new Points(geometry, material)
  points.frustumCulled = false
  points.renderOrder = 8
  const viewport = new Vector4()
  points.onBeforeRender = renderer => {
    material.uniforms.height.value = renderer.getCurrentViewport(viewport).w
  }
  return {
    points, camera, active: false, anchored: false,
    update(frame: number) {
      if (fx) {
        const seconds = frame / fx.fps
        time.set(seconds / 20, seconds, seconds * 2, seconds * 3)
      }
      let lo = 0, hi = rows.length / 10
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (rows[mid * 10] < frame) lo = mid + 1
        else hi = mid
      }
      let n = 0
      for (let i = lo * 10; i < rows.length && rows[i] === frame; i += 10) {
        pos.setXYZ(n, rows[i+1], rows[i+2], rows[i+3])
        shape.setXY(n, rows[i+4], rows[i+5])
        if (basis) for (let k=0; k<3; k++) {
          const j = i / 10 * 9 + k * 3
          axes[k].setXYZ(n, basis[j], basis[j+1], basis[j+2])
        }
        if (rect && atlas) rect.set(atlas.frames.subarray(i / 10 * 4, i / 10 * 4 + 4), n * 4)
        if (fx?.custom) for (let k = 0; k < 2; k++) {
          const j = i / 10 * 8 + k * 4
          custom[k].set(fx.custom.subarray(j, j + 4), n * 4)
        }
        tint.setXYZW(n++, rows[i+6], rows[i+7], rows[i+8], rows[i+9])
      }
      // Large source rigs can stack dozens of additive sprites on a small replacement.
      material.uniforms.gain.value = this.anchored && !distort ? Math.min(1, 1.25 / Math.sqrt(Math.max(1,n))) : 1
      this.active = points.visible = n > 0
      if (inst) inst.instanceCount = n
      else geometry.setDrawRange(0, n)
      if (n && rect) rect.needsUpdate = true
      if (n) for (const attr of custom) attr.needsUpdate = true
      if (n) for (const axis of axes) axis.needsUpdate = true
      if (n) pos.needsUpdate = shape.needsUpdate = tint.needsUpdate = true
    },
  }
}

export class StoryEffects {
  readonly group = new Group()
  grab?: ExGrabPass
  private bindings: { role: string; key: string; object: Object3D; root?: Object3D; joint?: Object3D }[] = []
  readonly sun = new DirectionalLight()
  private direction = new Vector3()
  private local: (PointLight | SpotLight)[] = []
  private lights: { sun: boolean; active: [number,number][]; values: Float32Array; cone?: Float32Array; shadow?: Float32Array }[]
  private layers: ReturnType<typeof particleLayer>[]
  readonly lit: boolean
  private colorTarget?: WebGLRenderTarget
  private depthTarget?: WebGLRenderTarget
  private output?: FullScreenQuad
  private size = new Vector2()

  constructor(pack: BackgroundData, texture: (file: string, linear?: boolean, sampler?: ParticleSampler) => Texture, geometry: BufferGeometry[]) {
    this.lights = (pack.data.lights ?? []).map(l => ({
      sun: l.sun, active: l.active, values: pack.floats(l.samples), cone: l.cone && pack.floats(l.cone),
      shadow: l.shadow && pack.floats(l.shadow),
    }))
    this.lit = this.lights.length > 0
    if (this.lit) {
      this.sun.castShadow = true
      this.sun.shadow.mapSize.set(1024, 1024)
      Object.assign(this.sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: .1, far: 24 })
      this.sun.shadow.camera.updateProjectionMatrix()
      this.group.add(this.sun, this.sun.target, new AmbientLight(0xfffaff, 1.85))
      const count = Math.min(8, this.lights.filter(l => !l.sun).length)
      this.local = Array.from({ length: count }, () => new PointLight())
      for (const light of this.local) this.group.add(light)
    }
    this.layers = (pack.data.particles ?? []).map((layer, index) => {
      const batch = particleLayer(pack.floats(layer.samples), !!layer.camera,
        layer.file === 'soft' ? undefined : texture(layer.file, layer.distort || layer.maskRed),
        layer.mesh === undefined ? undefined : geometry[layer.mesh], layer.distort, layer.basis && pack.floats(layer.basis),
        layer.uvFrames ? { frames: pack.floats(layer.uvFrames), red: layer.maskRed, additive: layer.additive,
          mask: layer.maskMap ? texture(layer.maskMap, true) : undefined } : undefined,
        layer.shader ? {
          shader: layer.shader, fps: pack.data.fps, custom: layer.custom && pack.floats(layer.custom),
          textures: Object.fromEntries(Object.entries(layer.shader.textures).map(([name, file]) =>
            [name, texture(file, layer.shader!.sampling[name].linear, layer.shader!.sampling[name])])),
        } : undefined)
      if (layer.shader) batch.points.renderOrder += index / pack.data.particles!.length
      if (layer.distort) (this.grab ??= new ExGrabPass()).particles.add(batch.points)
      else this.group.add(batch.points)
      if (layer.role && layer.bone) {
        batch.anchored = true
        batch.points.layers.disableAll()
        this.bindings.push({ role: layer.role, key: canonicalBoneName(layer.bone), object: batch.points })
      }
      return batch
    })
  }

  renderParticles(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    renderer.getDrawingBufferSize(this.size)
    const { x: width, y: height } = this.size
    const previous = renderer.getRenderTarget()
    this.colorTarget ??= new WebGLRenderTarget(width, height, { samples: Math.min(4, renderer.capabilities.maxSamples) })
    this.colorTarget.setSize(width, height)
    this.output ??= new FullScreenQuad(new ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { image: { value: this.colorTarget.texture } },
      vertexShader: 'varying vec2 coord; void main(){coord=uv; gl_Position=vec4(position,1.);}',
      fragmentShader: `uniform sampler2D image; varying vec2 coord;
        void main(){
          gl_FragColor=vec4(texture2D(image,coord).rgb,1.);
          #include <colorspace_fragment>
        }`,
    }))
    try {
      const soft = this.layers.filter(l => l.points.visible && l.points.material.uniforms._CameraDepthTexture)
      if (soft.length) {
        this.depthTarget ??= new WebGLRenderTarget(width, height, { depthTexture: new DepthTexture(width, height) })
        this.depthTarget.setSize(width, height)
        renderer.setRenderTarget(this.depthTarget)
        this.group.visible = false
        renderer.render(scene, camera)
        this.group.visible = true
        const { near, far } = camera
        for (const { points } of soft) {
          const u = points.material.uniforms
          u._CameraDepthTexture.value = this.depthTarget.depthTexture
          u._ProjectionParams.value.set(1, near, far, 1 / far)
          u._ZBufferParams.value.set(1-far/near, far/near, 1/far-1/near, 1/near)
        }
      }
      // Blend particle passes in linear space before converting the final frame for display.
      renderer.setRenderTarget(this.colorTarget)
      renderer.render(scene, camera)
    } finally {
      this.group.visible = true
      renderer.setRenderTarget(previous)
    }
    this.output.render(renderer)
  }

  bindRole(role: string, root?: Object3D) {
    for (const b of this.bindings) {
      if (role !== b.role) continue
      if (b.root !== root) {
        b.root = root
        b.joint = undefined
        root?.traverse(node => {
          if (!b.joint && canonicalBoneName(node.name) === b.key) b.joint = node
        })
      }
      if (b.joint) b.joint.getWorldPosition(b.object.position)
      let visible = !!b.joint
      for (let node = b.joint; node && visible; node = node.parent ?? undefined) visible = node.visible
      b.object.layers.mask = visible ? 1 : 0
    }
  }

  update(frame: number) {
    for (const layer of this.layers) layer.update(frame)
    if (!this.lit) return
    this.sun.intensity = 0
    this.direction.set(.5,1,.4)
    const active: { values: Float32Array; cone?: Float32Array; i: number; power: number }[] = []
    let brightest = 0
    let shadow: Float32Array | undefined
    for (const l of this.lights) {
      if (!l.active.some(([a,b]) => a <= frame && frame < b)) continue
      const v = l.values, i = v.length === 8 ? 0 : frame * 8
      const power = Math.max(0, v[i+6])
      if (!power) continue
      if (l.sun) {
        if (power <= brightest) continue
        brightest = power
        shadow = l.shadow
        this.sun.intensity = Math.min(power * Math.PI, 4)
        this.sun.color.setRGB(v[i+3], v[i+4], v[i+5])
        this.direction.fromArray(v, i)
      } else active.push({ values: v, cone: l.cone, i, power })
    }
    active.sort((a,b) => b.power - a.power)
    active.length = Math.min(active.length, this.local.length)
    active.sort((a,b) => Number(!!b.cone) - Number(!!a.cone))
    for (let j = 0; j < this.local.length; j++) {
      let lamp = this.local[j]
      if (!active[j]) {
        lamp.intensity = 0
        continue
      }
      const { values: v, cone, i, power } = active[j]
      if (!!cone !== (lamp instanceof SpotLight)) {
        lamp.removeFromParent()
        if (lamp instanceof SpotLight) lamp.target.removeFromParent()
        lamp.dispose()
        lamp = this.local[j] = cone ? new SpotLight() : new PointLight()
        this.group.add(lamp)
        if (lamp instanceof SpotLight) this.group.add(lamp.target)
      }
      lamp.position.fromArray(v, i)
      lamp.color.setRGB(v[i+3], v[i+4], v[i+5])
      lamp.intensity = Math.min(12, power)
      lamp.distance = Math.max(.01, v[i+7])
      if (cone && lamp instanceof SpotLight) {
        const k = cone.length === 5 ? 0 : frame * 5
        lamp.target.position.fromArray(cone, k).normalize().add(lamp.position)
        const outer = Math.max(.01, Math.min(179.99, cone[k+3]))
        lamp.angle = outer * Math.PI / 360
        lamp.penumbra = 1 - Math.max(0, Math.min(outer, cone[k+4])) / outer
      }
    }
    const map = this.sun.shadow
    const k = !shadow || shadow.length === 3 ? 0 : frame * 3
    map.intensity = shadow ? Math.max(0, Math.min(1, shadow[k])) : 1
    map.bias = shadow ? -shadow[k+1] / map.mapSize.x : -.00035
    map.normalBias = shadow ? shadow[k+2] * (map.camera.right - map.camera.left) / map.mapSize.x : .003
    this.sun.castShadow = this.sun.intensity > 0 && map.intensity > 0
    this.focus(this.sun.target.position.set(0,0,0))
  }

  cameraVisible(enabled: boolean) {
    for (const layer of this.layers) {
      if (layer.camera) layer.points.visible = enabled && layer.active
    }
  }

  focus(position: Vector3) {
    this.sun.target.position.copy(position)
    this.sun.position.copy(this.direction).normalize().multiplyScalar(10).add(position)
  }

  dispose() {
    this.colorTarget?.dispose()
    this.depthTarget?.dispose()
    this.output?.material.dispose()
    this.output?.dispose()
    this.grab?.dispose()
    this.sun.shadow.dispose()
    for (const lamp of this.local) lamp.dispose()
    for (const { points } of this.layers) {
      points.geometry.dispose()
      points.material.dispose()
    }
    this.group.clear()
  }
}
