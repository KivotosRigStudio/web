import {
  ClampToEdgeWrapping, NearestFilter, LinearFilter,
  BackSide, Bone, BufferAttribute, BufferGeometry, Color, DoubleSide, FrontSide,
  Group, Matrix4, Mesh, MeshBasicMaterial, RepeatWrapping, ShaderMaterial, Skeleton, SkinnedMesh, SphereGeometry,
  SRGBColorSpace, Texture, ShadowMaterial, Vector3,
} from 'three'
import { StoryEffects } from './StoryEffects'
import { samplePost, type PostClip } from './ExLighting'
import type { BackgroundData, ParticleSampler } from '../services/recastBackground'

function sky(data: BackgroundData['data'], plate?: Texture) {
  const colors = data.sky!
  const material = new ShaderMaterial({
    side: BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    defines: data.panorama ? { NIGHT: 1 } : data.distance ? { CITY: 1 } : data.haze ? { HAZE: 1 } : {},
    uniforms: {
      scenery: { value: plate ?? null }, seconds: { value: 0 }, iris: { value: 0 },
      zenith: { value: new Color(colors[0]) }, horizon: { value: new Color(colors[1]) },
      ground: { value: new Color(colors[2]) },
    },
    vertexShader: `varying vec3 ray, screen;
      void main(){
        ray = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        screen = vec3(p.x * projectionMatrix[1][1] / projectionMatrix[0][0], p.y, p.w);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `varying vec3 ray, screen;
      uniform sampler2D scenery;
      uniform float seconds, iris;
      uniform vec3 zenith, horizon, ground;
      void main(){
        vec3 dir = normalize(ray);
        float h = dir.y;
        float u = 0.5 + atan(dir.x, dir.z) * 0.15915494;
        vec3 rgb = mix(ground, horizon, smoothstep(-.33, .015, h));
        rgb = mix(rgb, zenith, smoothstep(.015, .58, h));
        #ifdef NIGHT
          // Mirror the edges of the single landscape plate at the wrap.
          float x = .003 + .994 * abs(fract(u * 2.0) * 2.0 - 1.0);
          float y = clamp(.45 + asin(clamp(h, -1., 1.)) * .48, .005, .995);
          vec3 night = texture2D(scenery, vec2(x, y)).rgb;
          rgb = mix(night, zenith * .5, smoothstep(.65, 1., abs(h)));
        #endif
        #ifdef CITY
          // Two layers of the source building strip recede into the haze.
          float v = (h + .1) * 3.7;
          vec4 blocks = texture2D(scenery, vec2(u * 8., clamp(v, .04, .99)));
          vec4 nearBlocks = texture2D(scenery, vec2(.2 - u * 5., clamp(v * .72 + .49, .04, .99)));
          float fade = smoothstep(-.19, -.06, h);
          rgb = mix(rgb, blocks.rgb, blocks.a * fade * .32 * (1. - smoothstep(.88, 1., v)));
          rgb = mix(rgb, nearBlocks.rgb * .79, nearBlocks.a * fade * .5 * (1. - smoothstep(.6, .72, v)));
        #endif
        #ifdef HAZE
          vec2 uv = vec2(u * 5., h * 1.25);
          float n = texture2D(scenery, uv + vec2(.019, -.028) * seconds).r;
          float m = texture2D(scenery, uv * vec2(3., .35) - vec2(.01, .02) * seconds).r;
          float halo = exp(-abs(h + .035 + .15 * n) * 5.);
          rgb = mix(zenith, horizon * .42, (1. - abs(h)) * .9) +
                (vec3(.22, .012, .026) * (m + .25) + vec3(.052, .009, .035)) * halo * (.27 + n);
          rgb += vec3(.58, .08, .105) * pow(max(m - .23, 0.), 2.) * (.23 + halo);
          if (iris > 0.) {
            vec2 xy = screen.xy / screen.z;
            float r = length(xy * vec2(.78, 1.));
            float ring = exp(-abs(r - .62 - .1 * n) * 11.);
            vec3 glow = vec3(.79, .036, .11) * (ring + .14 * n);
            rgb = mix(rgb, glow * smoothstep(.16, .54, r), iris);
          }
        #endif
        gl_FragColor = vec4(rgb, 1.);
        #include <colorspace_fragment>
      }`,
  })
  const dome = new Mesh(new SphereGeometry(1, 32, 16), material)
  dome.frustumCulled = false
  dome.renderOrder = -1000
  return dome
}

/** One GPU copy per stage, shared by all performers and retained across a recast. */
export class RecastBackground {
  readonly group = new Group()
  private source?: BackgroundData
  private effects?: StoryEffects
  private post: PostClip[] = []
  private masks = new Map<string, Texture>()
  postMask(file: unknown) {
    return typeof file === 'string' ? this.masks.get(file) : undefined
  }
  get lit() { return this.group.visible && !!this.effects?.lit }
  private readonly textures = new Map<string, Texture>()
  private readonly geometries = new Set<BufferGeometry>()
  private readonly materials = new Set<MeshBasicMaterial | ShaderMaterial | ShadowMaterial>()
  private readonly instances: { object: Mesh; matrices: Float32Array; active: [number, number][] }[] = []
  private readonly clock = { value: 0 }
  private frame = -1
  private skyMaterial?: ShaderMaterial

  private load(pack: BackgroundData) {
    const { data, floats, indices, images } = pack
    const texture = ([file, sx, sy, x, y]: [string, number, number, number, number], channel = 0, linear = false, sampler?: ParticleSampler) => {
      const key = [file, sx, sy, x, y, channel, linear, sampler && JSON.stringify(sampler)].join(',')
      const cached = this.textures.get(key)
      if (cached) return cached
      const value = new Texture(images.get(file))
      if (!linear) value.colorSpace = SRGBColorSpace
      value.channel = channel
      value.wrapS = value.wrapT = RepeatWrapping
      if (sampler) {
        if (sampler.clampU) value.wrapS = ClampToEdgeWrapping
        if (sampler.clampV) value.wrapT = ClampToEdgeWrapping
        value.generateMipmaps = false
        value.minFilter = value.magFilter = sampler.point ? NearestFilter : LinearFilter
      }
      value.offset.set(x, y)
      value.repeat.set(sx, sy)
      value.needsUpdate = true
      this.textures.set(key, value)
      return value
    }
    for (const clip of data.post ?? []) {
      const file = clip.params.maskTexture
      if (typeof file === 'string') this.masks.set(file, texture([file, 1, 1, 0, 0], 0, true))
      const params = Object.fromEntries(Object.entries(clip.params).map(([k,v]) => [k, { v, keys: [] }]))
      for (const [start, end] of clip.active) {
        this.post.push({ kind: clip.kind, params, start, duration: end - start, in: 0, rate: 1,
          weight: clip.weight, weightKeys: clip.weightKeys })
      }
    }
    const file = data.panorama ?? data.distance ?? data.haze
    if (data.sky) {
      const dome = sky(data, file ? texture([file, 1, 1, 0, 0], 0, !!data.haze) : undefined)
      this.skyMaterial = dome.material
      this.geometries.add(dome.geometry)
      this.materials.add(dome.material)
      this.group.add(dome)
    }
    const styles = data.materials.map(mat => {
      const material = new MeshBasicMaterial({
        map: mat.map ? texture(mat.map) : null,
        lightMap: mat.light ? texture(mat.light, 1) : null,
        lightMapIntensity: Math.PI * 4.59,
        color: new Color(...mat.color),
        alphaTest: mat.alphaTest, transparent: mat.blend, opacity: mat.opacity,
        depthWrite: !mat.blend, side: mat.double ? DoubleSide : FrontSide, toneMapped: false,
      })
      if (mat.toon) {
        const shadow = mat.toon
        material.onBeforeCompile = shader => {
          shader.uniforms.shadowTint = { value: shadow }
          shader.uniforms.stageSun = { value: data.sunDirection }
          shader.vertexShader = 'varying vec3 stageNormal;\n' + shader.vertexShader.replace(
            '#include <skinning_vertex>', `#include <skinning_vertex>
            vec3 normalLocal = normal;
            #ifdef USE_SKINNING
              normalLocal = mat3(bindMatrixInverse * (boneMatX * skinWeight.x + boneMatY * skinWeight.y +
                boneMatZ * skinWeight.z + boneMatW * skinWeight.w) * bindMatrix) * normal;
            #endif
            stageNormal = mat3(modelMatrix) * normalLocal;`)
          shader.fragmentShader = 'uniform vec4 shadowTint; uniform vec3 stageSun; varying vec3 stageNormal;\n' +
            shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
            if (dot(normalize(stageNormal), stageSun) * .5 + .5 < shadowTint.w) diffuseColor.rgb *= shadowTint.rgb;`)
        }
      }
      if (mat.display) {
        const clock = this.clock
        material.onBeforeCompile = shader => {
          shader.uniforms.sceneTime = clock
          shader.fragmentShader = 'uniform float sceneTime;\n' + shader.fragmentShader.replace(
            '#include <map_fragment>', `#include <map_fragment>
              float scan = vMapUv.y * 250.;
              float band = .5 + .5 * cos(6.2831853 * (vMapUv.y + sceneTime * .65));
              float lines = sin(scan) * (1. - smoothstep(1., 3., fwidth(scan)));
              diffuseColor.rgb *= .72 + .1 * lines + .28 * pow(band, 8.);
            `)
        }
      }
      this.materials.add(material)
      return material
    })
    const geometry = data.geometry.map(geo => {
      const mesh = new BufferGeometry()
      mesh.setAttribute('position', new BufferAttribute(floats(geo.position), 3))
      if (geo.color) mesh.setAttribute('particleColor', new BufferAttribute(floats(geo.color), 4))
      mesh.setAttribute('uv', new BufferAttribute(floats(geo.uv), 2))
      mesh.setAttribute('uv1', geo.uv1 ? new BufferAttribute(floats(geo.uv1), 2) : mesh.getAttribute('uv'))
      if (geo.skinIndex && geo.skinWeight) {
        mesh.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(indices(geo.skinIndex)), 4))
        mesh.setAttribute('skinWeight', new BufferAttribute(floats(geo.skinWeight), 4))
      }
      mesh.setIndex(new BufferAttribute(indices(geo.index), 1))
      let first = 0
      for (const [i, count] of geo.groups.entries()) {
        if (count) mesh.addGroup(first, count, i)
        first += count
      }
      this.geometries.add(mesh)
      return mesh
    })
    this.effects = new StoryEffects(pack, (file, linear, sampler) => texture([file, 1, 1, 0, 0], 0, linear, sampler), geometry)
    // Composite moving shadows over baked surfaces without relighting their lightmaps.
    const shade = new ShadowMaterial({
      color: 0x17152a, opacity: .28, depthWrite: false, polygonOffset: true,
      polygonOffsetFactor: -1, polygonOffsetUnits: -1, side: DoubleSide,
    })
    const skip = new ShadowMaterial({ visible: false })
    this.materials.add(shade)
    this.materials.add(skip)
    for (const item of data.items) {
      const materials = item.materials.map(i => styles[i])
      if (item.materials.some(id => data.materials[id].toon) && !geometry[item.mesh].hasAttribute('normal'))
        geometry[item.mesh].computeVertexNormals()
      const count = data.geometry[item.mesh].bones
      const matrices = floats(item.matrices)
      let object: Mesh
      if (count) {
        const mesh = new SkinnedMesh(geometry[item.mesh], materials)
        // The pack contains world × inverse bind for each joint. The bones
        // stay detached so the scene graph never overwrites these matrices.
        mesh.bind(new Skeleton(Array.from({ length: count }, () => new Bone())), new Matrix4())
        mesh.frustumCulled = false
        object = mesh
      } else {
        object = new Mesh(geometry[item.mesh], materials)
        object.matrix.fromArray(matrices)
        const geo = object.geometry
        if (this.effects.lit && materials.some(m => !m.transparent && !m.alphaTest)) {
          if (!geo.boundingSphere) geo.computeBoundingSphere()
          if (geo.boundingSphere!.radius * object.matrix.getMaxScaleOnAxis() > .4) {
            if (!geo.hasAttribute('normal')) geo.computeVertexNormals()
            const receiver = new Mesh(geo, materials.map(m => m.transparent || m.alphaTest ? skip : shade))
            receiver.receiveShadow = true
            receiver.renderOrder = -1
            object.add(receiver)
          }
        }
      }
      object.matrixAutoUpdate = false
      this.group.add(object)
      this.instances.push({ object, matrices, active: item.active })
    }
    if (this.effects.group.children.length) this.group.add(this.effects.group)
    this.source = pack
  }

  get particlePass() {
    return this.group.visible && this.source?.data.particles?.some(p => p.shader) ? this.effects : undefined
  }

  /** Index of the baked stage frame last sampled by sync() (diagnostics). */
  get currentFrame() { return this.frame }

  get grab() { return this.group.visible ? this.effects?.grab : undefined }
  showEffects(visible:boolean) {
    if(this.effects)this.effects.group.visible=visible
  }

  bindRole(role: string, root?: import('three').Object3D) {
    this.effects?.bindRole(role, root)
  }

  cameraPost(enabled: boolean) {
    this.effects?.cameraVisible(enabled)
    if (!enabled || !this.group.visible || !this.post.length) return
    const frame = samplePost(this.post, this.frame)
    return Object.keys(frame).length ? frame : undefined
  }

  focusShadow(position: Vector3) {
    this.effects?.focus(position)
  }

  sync(pack: BackgroundData | undefined, time: number, visible: boolean) {
    if (this.source !== pack) {
      this.dispose()
      if (pack) this.load(pack)
    }
    this.group.visible = !!pack && visible
    if (!pack || !visible) return
    const frame = Math.max(0, Math.min(pack.data.frames - 1, Math.floor(time * pack.data.fps + 1e-6)))
    if (frame === this.frame) return
    this.frame = frame
    this.effects?.update(frame)
    this.clock.value = frame / pack.data.fps
    if (this.skyMaterial && pack.data.haze) {
      this.skyMaterial.uniforms.seconds.value = this.clock.value
      const window = pack.data.iris?.find(([a, b]) => a <= frame && frame < b)
      this.skyMaterial.uniforms.iris.value = window
        ? Math.min(1, Math.min(frame - window[0], window[1] - frame) / (pack.data.fps * .25)) : 0
    }
    for (const { object, matrices, active } of this.instances) {
      object.visible = active.some(([begin, end]) => begin <= frame && frame < end)
      if (!object.visible) continue
      if (object instanceof SkinnedMesh) {
        const bones = object.skeleton.bones
        const start = matrices.length === 16 * bones.length ? 0 : frame * 16 * bones.length
        for (let i = 0; i < bones.length; i++) bones[i].matrixWorld.fromArray(matrices, start + i * 16)
      } else if (matrices.length > 16) {
        object.matrix.fromArray(matrices, frame * 16)
        object.matrixWorldNeedsUpdate = true
      }
    }
  }

  dispose() {
    for (const texture of this.textures.values()) texture.dispose()
    for (const material of this.materials) material.dispose()
    for (const geometry of this.geometries) geometry.dispose()
    for (const { object } of this.instances) {
      if (object instanceof SkinnedMesh) object.skeleton.dispose()
    }
    this.effects?.dispose()
    this.effects = undefined
    this.group.clear()
    this.masks.clear()
    this.post.length = 0
    this.textures.clear()
    this.materials.clear()
    this.geometries.clear()
    this.instances.length = 0
    this.frame = -1
    this.skyMaterial = undefined
    this.source = undefined
  }
}
