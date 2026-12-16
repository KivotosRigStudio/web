import {
  AdditiveBlending, AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight,
  Group, PointLight, Points, ShaderMaterial, Vector3, type Texture, Vector2, Vector4, Mesh, DoubleSide,
  InstancedBufferGeometry, InstancedBufferAttribute, NormalBlending, type Object3D,
} from 'three'
import { ExGrabPass } from './ExGrabPass'
import { canonicalBoneName } from './RigDefinition'
import type { BackgroundData } from '../services/recastBackground'

// A sorted per-frame stream supports direct seeking and reverse scrubbing.
// Draw one batch per texture instead of allocating sprites for every spark.
function particleLayer(rows: Float32Array, camera: boolean, map?: Texture, mesh?: BufferGeometry, distort = false, basis?: Float32Array) {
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
  const axes = basis ? [0,1,2].map(i => {
    const axis = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    inst!.setAttribute('axis' + i, axis)
    return axis
  }) : []
  const Attribute = mesh ? InstancedBufferAttribute : BufferAttribute
  const pos = new Attribute(new Float32Array(capacity * 3), 3)
  const shape = new Attribute(new Float32Array(capacity * 2), 2)
  const tint = new Attribute(new Float32Array(capacity * 4), 4)
  geometry.setAttribute(mesh ? 'offset' : 'position', pos)
  geometry.setAttribute('shape', shape)
  geometry.setAttribute('tint', tint)
  const material = new ShaderMaterial({
    uniforms: { gain: { value: 1 }, resolution: { value: new Vector2() }, _GrabPassTexture: { value: null }, sprite: { value: map }, height: { value: 1 } },
    transparent: true, depthWrite: false, side: DoubleSide, blending: distort ? NormalBlending : AdditiveBlending, toneMapped: false,
    vertexShader: `
      uniform float height, gain;
      attribute vec3 offset, axis0, axis1, axis2;
      varying vec2 texcoord;
      attribute vec2 shape;
      attribute vec4 tint;
      varying vec4 ink;
      varying float angle;
      void main(){
        vec3 p = position;
        texcoord = uv;
        ${mesh ? 'float c=cos(shape.y),s=sin(shape.y); p.xy=mat2(c,s,-s,c)*p.xy; p*=shape.x;' : ''}
        ${basis ? 'p=mat3(axis0,axis1,axis2)*p;' : ''}
        ${mesh ? 'p+=offset;' : ''}
        gl_Position = projectionMatrix * ${camera ? 'vec4(-p.x,p.y,-p.z,1.)' : 'modelViewMatrix * vec4(p,1.)'};
        float size = shape.x * projectionMatrix[1][1] * .5 / max(.001, gl_Position.w);
        gl_PointSize = clamp(size * height, 1., height * .34);
        float fade = 1. - smoothstep(${mesh || distort ? '.32, 1.25' : '.09, .38'}, size);
        ink = vec4(tint.rgb, gain * tint.a * fade);
        angle = shape.y;
      }`,
    fragmentShader: `
      uniform sampler2D sprite, _GrabPassTexture;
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
        float alpha = clamp(ink.a,0.,1.) * texel.a * mask;
        ${distort ? `vec2 delta = (texel.rg - .5) * .018;
        gl_FragColor = vec4(texture2D(_GrabPassTexture, clamp(gl_FragCoord.xy/resolution + delta, .001,.999)).rgb, alpha);`
        : 'gl_FragColor = vec4(min(ink.rgb * texel.rgb, vec3(1.)), alpha * .34);'}
        #include <colorspace_fragment>
      }`,
  })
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
        tint.setXYZW(n++, rows[i+6], rows[i+7], rows[i+8], rows[i+9])
      }
      // Large source rigs can stack dozens of additive sprites on a small replacement.
      material.uniforms.gain.value = this.anchored && !distort ? Math.min(1, 1.25 / Math.sqrt(Math.max(1,n))) : 1
      this.active = points.visible = n > 0
      if (inst) inst.instanceCount = n
      else geometry.setDrawRange(0, n)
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
  private local: PointLight[] = []
  private lights: { sun: boolean; active: [number,number][]; values: Float32Array }[]
  private layers: ReturnType<typeof particleLayer>[]
  readonly lit: boolean

  constructor(pack: BackgroundData, texture: (file: string) => Texture, geometry: BufferGeometry[]) {
    this.lights = (pack.data.lights ?? []).map(l => ({ ...l, values: pack.floats(l.samples) }))
    this.lit = this.lights.length > 0
    if (this.lit) {
      this.sun.castShadow = true
      this.sun.shadow.mapSize.set(1024, 1024)
      this.sun.shadow.normalBias = .003
      this.sun.shadow.bias = -.00035
      Object.assign(this.sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: .1, far: 24 })
      this.sun.shadow.camera.updateProjectionMatrix()
      this.group.add(this.sun, this.sun.target, new AmbientLight(0xfffaff, 1.85))
      const count = Math.min(8, this.lights.filter(l => !l.sun).length)
      this.local = Array.from({ length: count }, () => new PointLight())
      for (const light of this.local) this.group.add(light)
    }
    this.layers = (pack.data.particles ?? []).map(layer => {
      const batch = particleLayer(pack.floats(layer.samples), !!layer.camera,
        layer.file === 'soft' ? undefined : texture(layer.file),
        layer.mesh === undefined ? undefined : geometry[layer.mesh], layer.distort, layer.basis && pack.floats(layer.basis))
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
      b.object.layers.mask = b.joint && root?.visible ? 1 : 0
    }
  }

  update(frame: number) {
    for (const layer of this.layers) layer.update(frame)
    if (!this.lit) return
    this.sun.intensity = 0
    this.direction.set(.5,1,.4)
    let used = 0, brightest = 0
    for (const l of this.lights) {
      if (!l.active.some(([a,b]) => a <= frame && frame < b)) continue
      const v = l.values, i = v.length === 8 ? 0 : frame * 8
      const power = Math.max(0, v[i+6])
      if (!power) continue
      const color = new Color().setRGB(v[i+3], v[i+4], v[i+5])
      if (l.sun) {
        if (power <= brightest) continue
        brightest = power
        this.sun.intensity = Math.min(power * Math.PI, 4)
        this.sun.color.copy(color)
        this.direction.fromArray(v, i)
      } else if (used < this.local.length) {
        const lamp = this.local[used++]
        lamp.position.fromArray(v, i)
        lamp.color.copy(color)
        lamp.intensity = Math.min(12, power)
        lamp.distance = Math.max(.01, v[i+7])
      }
    }
    for (; used < this.local.length; used++) this.local[used].intensity = 0
    this.sun.castShadow = this.sun.intensity > 0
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
    this.grab?.dispose()
    this.sun.shadow.dispose()
    for (const { points } of this.layers) {
      points.geometry.dispose()
      points.material.dispose()
    }
    this.group.clear()
  }
}
