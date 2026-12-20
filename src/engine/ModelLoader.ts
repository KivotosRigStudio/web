import { locateMotionBranch, motionBranchMembers } from './MotionBranch'
import { sourceBoneKey } from './RigBinding'
import { originalRotationLinks, type RotationLink } from './RecastNativeRotations'
import { bindFilePhysics, physicsFileKey, type ChainPhysics } from './AuthorPhysics'
import { keyAt, releaseNativeMouth, type RendererTrack } from './NativeMotionEvents'
import { releaseNativeRenderProperties } from './NativeRenderProperties'
import { prepareNativeMaterialSwap, releaseNativeMaterialSwap } from './NativeMaterialSwap'
import { prepareNativeRigidFx, releaseNativeRigidFx } from './NativeRigidFx'
import { prepareNativeParticleFx, releaseNativeParticleFx } from './NativeParticleFx'
import { withoutBorrowedCutinGear } from './BorrowedCutinGear'
import { CameraFitBounds } from './CameraFitBounds'
import { applyExShadowCasterBias } from './ExShadowCaster'
import shadowDefaults from '../data/jpExShadowDefaults.json' with { type: 'json' }
import visibilityTracks from '../data/jpExVisibility.json' with { type: 'json' }
import {
  AnimationClip,
  Bone,
  Box3,
  type BufferAttribute,
  BufferGeometry,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  MeshLambertMaterial,
  Object3D,
  Quaternion,
  PropertyBinding,
  Skeleton,
  SkinnedMesh,
  Texture,
  Vector3,
} from 'three'
import { sampleLight, type ActorMaterialValue } from './ExLighting'
import { ExMaterialSlots } from './ExMaterialSlots'
import { bindExSkinRoot, ExCharacterMaterials, type FaceTextureSupport } from './ExCharacterMaterial'
import skinRoots from '../data/jpExSkinRoots.json' with { type: 'json' }
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { storyFaceMaps } from './StoryFaceMaps'
import { fetchModelBuffer, type Progress } from '../services/modelCache'
import { propModels } from '../data/propModels'
import { ensureClothOffsetAttribute, isBakedOutline, OutlineEffect } from './OutlineEffect'

import { canonicalBoneName, weaponKey } from './RigDefinition'
import { cafeBodyFor, cafeBodyName } from './CafeMotionWindow'
import { describeClip, type ClipInfo } from './AnimationUtils'
export type { ClipCategory, ClipInfo } from './AnimationUtils'

const surveyedProps = new Set(propModels.flatMap((model) => model.meshes))
const unlitPart = /(?:^|[\s_-])(?:halo|mouth|eyemouth|eyebrow|eyelash|eye|eyes|outline)(?:[\s_\d-]|$)/i

export type Shading = 'unlit' | 'softLit' | 'wireframe'
export interface RestTransform {
  restLocalPos: Vector3
  restLocalQuat: Quaternion
  restLocalScale: Vector3
  restWorldPos: Vector3
  restWorldQuat: Quaternion
  restWorldScale: Vector3
}
// Three returns unit scale and identity rotation for exactly singular matrices.
// Preserve the actual axis lengths and let the caller choose a bind rotation.
export function decomposeRigTransform(
  matrix: Matrix4,
  position: Vector3,
  rotation: Quaternion,
  scale: Vector3,
) {
  if (matrix.determinantAffine() === 0) {
    position.setFromMatrixPosition(matrix)
    scale.setFromMatrixScale(matrix)
    return false
  }
  matrix.decompose(position, rotation, scale)
  const length = rotation.lengthSq()
  return (
    Math.min(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)) >= 1e-4 &&
    Number.isFinite(length) &&
    length >= 1e-8
  )
}

// JP prefabs share one position buffer across many material primitives.
const referencedVertices = new WeakMap<BufferAttribute, { version: number; indices: Uint32Array }>()
function drawVertices(geometry: BufferGeometry) {
  const index = geometry.index
  if (!index) return
  let cached = referencedVertices.get(index)
  if (!cached || cached.version !== index.version) {
    cached = { version: index.version, indices: Uint32Array.from(new Set(index.array)) }
    referencedVertices.set(index, cached)
  }
  return cached.indices
}

// GLTFLoader sanitizes node names for animation bindings. The wiki uses the same
// normalization for part selectors, preferring named nodes to tagged nodes.
const partKey = (name: string) => PropertyBinding.sanitizeNodeName(name.trim()).toLowerCase()

function addPart(index: Map<string, Set<Mesh>>, key: string, mesh: Mesh) {
  let meshes = index.get(key)
  if (!meshes) index.set(key, (meshes = new Set()))
  meshes.add(mesh)
}

// Combined meshes sometimes carry only the faction or weapon name. A skin
// deforms the character when its drawn vertices actually use distant body
// regions. Sharing the character's skeleton alone is insufficient for a prop.
function spansHumanoid(mesh: SkinnedMesh) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes
  if (!skinIndex || !skinWeight) return false
  const regions = mesh.skeleton.bones.map(bone => {
    const key = canonicalBoneName(bone.name)
    if (key === 'bip001_head') return 1
    if (/^bip001_[lr]_(?:upperarm|forearm|hand)$/.test(key)) return 2
    if (/^bip001_[lr]_(?:thigh|calf|foot)$/.test(key)) return 4
    return 0
  })
  let used = 0
  const indices = mesh.geometry.index
  for (let i = 0; i < (indices?.count ?? skinWeight.count); i++) {
    const vertex = indices?.getX(i) ?? i
    for (let k = 0; k < skinWeight.itemSize; k++)
      if (skinWeight.getComponent(vertex, k) > 0.05) used |= regions[skinIndex.getComponent(vertex, k)]
    if (used & (used - 1)) return true
  }
  return false
}

function collapsesToPoint(geometry: BufferGeometry) {
  const target = geometry.morphAttributes.position?.[0]
  const base = geometry.getAttribute('position')
  if (!target || !base || target.count !== base.count || !base.count) return false
  const box = new Box3(),
    point = new Vector3(),
    offset = new Vector3()
  for (let i = 0; i < target.count; i++) {
    point.fromBufferAttribute(target, i)
    if (geometry.morphTargetsRelative) point.add(offset.fromBufferAttribute(base, i))
    box.expandByPoint(point)
    if (box.min.distanceToSquared(box.max) >= 0.04 ** 2) return false
  }
  return true
}

function studioLambert(source: MeshBasicMaterial, face: boolean, slate: boolean) {
  const mat = new MeshLambertMaterial({
    color: slate ? 0xc7d2e0 : source.color,
    map: source.map,
    side: source.side,
    transparent: source.transparent,
    opacity: source.opacity,
    alphaTest: source.alphaTest,
    alphaMap: source.alphaMap,
    vertexColors: source.vertexColors,
    depthWrite: source.depthWrite,
    toneMapped: false,
  })
  // Keep Three's skin/morph normals, view-space lights, texture/alpha pipeline
  // and output color space. Bound the diffuse response even on back-facing normals.
  mat.customProgramCacheKey = () => (face ? 'studio-face' : 'studio-body')
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float lightSum = 0.0;
      float wrappedSum = 0.0;
      #if NUM_DIR_LIGHTS > 0
        for (int i = 0; i < NUM_DIR_LIGHTS; ++i) {
          float strength = dot(directionalLights[i].color, vec3(0.2126, 0.7152, 0.0722));
          float halfDot = dot(normal, directionalLights[i].direction) * 0.5 + 0.5;
          wrappedSum += strength * smoothstep(0.0, 1.0, halfDot);
          lightSum += strength;
        }
      #endif
      float wrap = lightSum > 0.0 ? wrappedSum / lightSum : 0.5;
      ${
        face
          ? `
        outgoingLight = diffuseColor.rgb * mix(vec3(0.91, 0.89, 0.88), vec3(1.04, 1.025, 1.015), wrap);
      `
          : `
        vec3 tint = mix(vec3(0.91, 0.94, 1.0), vec3(1.03, 1.01, 0.99), wrap);
        float rim = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.8);
        outgoingLight = diffuseColor.rgb * (0.78 + 0.28 * wrap) * tint + rim * 0.12 * diffuseColor.a * vec3(0.95, 0.98, 1.0);
      `
      }
      #include <opaque_fragment>
    `,
    )
  }
  return mat
}

interface MaterialVariants {
  unlit: MeshBasicMaterial
  wireframe: MeshBasicMaterial
  clay?: MeshLambertMaterial
  face?: MeshLambertMaterial
  body?: MeshLambertMaterial
  slate?: MeshLambertMaterial
  story?: MeshLambertMaterial
}

const clothShaders = new WeakSet<Material>()
const eyeColorShaders = new WeakSet<Material>()

// Unity's face surfaces take opacity from the texture. Preserve vertex RGB
// for tinting and leave the original RGBA attribute available to native EX passes.
function useEyeTextureAlpha(mat: Material) {
  if (eyeColorShaders.has(mat)) return
  eyeColorShaders.add(mat)
  const compile = mat.onBeforeCompile
  const key = mat.customProgramCacheKey() + '/eyeTextureAlpha'
  mat.customProgramCacheKey = () => key
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer)
    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>',
      '#include <color_vertex>\n#ifdef USE_COLOR_ALPHA\nvColor.a = 1.0;\n#endif')
  }
}

function enableClothOffset(mat: Material) {
  if (clothShaders.has(mat)) return mat
  clothShaders.add(mat)
  const compile = mat.onBeforeCompile
  const cacheKey = mat.customProgramCacheKey() + '/clothOffset'
  mat.customProgramCacheKey = () => cacheKey
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer)
    if (shader.vertexShader) {
      shader.vertexShader = 'attribute vec3 clothOffset;\n' + shader.vertexShader.replace(
        '#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed += clothOffset;',
      )
    }
  }
  return mat
}

type ExSwitchTrack = [number, 'object' | 'renderer' | 'shadow', [number, number][]]
type ExSwitchPack = { rig: string; tracks: ExSwitchTrack[]; morphs?: [number, string, number[][]][] }
const exSwitches = visibilityTracks as unknown as Record<string, ExSwitchPack>

// Use the regular face outside the actor's own EX. The remaining nodes are authored alternatives.
const defaultExFaces: Readonly<Record<string, readonly [string, ...string[]]>> = {
  CH0089: ['CH0089_Face_Outline', 'CH0089_Face01_Outline'],
  CH0185: ['CH0185_Face_Outline', 'CH0185_Face01_Outline', 'CH0185_Face02_Outline'],
  CH0192: ['CH0192_Body_Face_Outline', 'CH0192_Body_Face01_Outline'],
  CH0198: ['CH0198_Face_Outline', 'CH0198_Face01_Outline'],
  CH0238: ['CH0238_Face01', 'CH0238_Face02'],
  CH0280: ['CH0280_Face_Outline', 'CH0280_Face01_Outline', 'CH0280_Face02_Outline'],
  CH0286: ['CH0286_Face_Outline', 'CH0286_Face01_Outline'],
  CH0288: ['CH0288_Face_Outline', 'CH0288_Face01_Outline', 'CH0288_Face02_Outline'],
  CH0291: ['CH0291_Face_01', 'CH0291_Face_02'],
  CH0310: ['CH0310_Face01_Mesh', 'CH0310_Face02_Mesh'],
  CH0326: ['CH0326_Face01', 'CH0326_Face02'],
  CH0336: ['CH0336_Face01_Outline', 'CH0336_Face02_Outline'],
  CH0348: ['CH0348_Face01_Mesh', 'CH0348_Face02_Mesh', 'CH0348_Face03_Mesh'],
  CH0355_02: ['CH0355_02_Face01_Mesh', 'CH0355_02_Face02_Mesh'],
  Ibuki_Original: ['Ibuki_Original_Face_Outline', 'Ibuki_Original_Face01_Outline'],
  Kaede_Original: ['Kaede_Original_Face_Outline', 'Kaede_Original_Face01_Outline'],
}

export class StudioModel {
  motionBranch?: Object3D
  sourcePhysics?: ReadonlyMap<Object3D, ChainPhysics>
  sourceRotations?: readonly RotationLink[]
  readonly bodyMeshes: Mesh[] = []
  readonly mouthMeshes: Mesh[] = []
  readonly haloNodes: Object3D[] = []
  readonly weaponMeshes: Mesh[] = []
  readonly propMeshes: Mesh[] = []
  readonly meshGroups = new Map<Mesh, string>()
  readonly labels = new Map<Mesh, string>()
  readonly rest = new Map<Object3D, RestTransform>()
  readonly headAnchor?: Object3D
  private portraitHeading?: { head: Object3D; localForward: Vector3 }
  private readonly namedParts = new Map<string, Set<Mesh>>()
  private readonly taggedParts = new Map<string, Set<Mesh>>()
  private readonly collapseMeshes = new Set<Mesh>()
  private readonly disabledParts = new Set<Mesh>()
  private readonly headSwapExcluded = new Set<Mesh>()
  private weaponsCollapsed = false
  private readonly individuallyCollapsed = new Set<Mesh>()
  private readonly initiallyHidden = new Set<Mesh>()
  /** Original JSON glTF node ordinal, not a runtime child index or an actor-A bone name. */
  readonly nativeRenderers = new Map<number, { name: string; meshes: Mesh[] }>()
  private eventVisible = new Map<Mesh, boolean>()
  private readonly switchMorphs = new Set<Mesh>()
  private readonly eventMorphUndo = new Map<Mesh, number>()
  releaseNativeEventMorphs() {
    for (const [mesh,v] of this.eventMorphUndo) mesh.morphTargetInfluences![0]=v
    this.eventMorphUndo.clear()
  }
  syncNativeRenderEvents(tracks: readonly RendererTrack[] | undefined,time:number) {
    if(!tracks?.length&&!this.eventVisible.size)return
    const next=new Map<Mesh,boolean>()
    for(const [id,name,keys] of tracks??[]) {
      const target=this.nativeRenderers.get(id), e=keyAt(keys,time)
      if(!e || target?.name!==name)continue
      for(const mesh of target.meshes) {
        const visible=!!e[1]
        next.set(mesh,visible)
        // Some exports use a generated collapse morph to represent this very
        // renderer switch. Do not touch garment/face morphs or disabled UI layers.
        if(visible && this.switchMorphs.has(mesh) && mesh.morphTargetInfluences![0]>=.95) {
          this.eventMorphUndo.set(mesh,mesh.morphTargetInfluences![0])
          mesh.morphTargetInfluences![0]=0
        }
      }
    }
    const old=this.eventVisible; this.eventVisible=next
    for(const mesh of next.keys())this.updateVisibility(mesh)
    for(const mesh of old.keys())if(!next.has(mesh))this.updateVisibility(mesh)
  }
  private readonly clipVisibility = new Map<Mesh, boolean>()
  private visibilityClip?: AnimationClip
  private readonly exShadowOff = new Set<Mesh>()
  private readonly exShadowSwitches = new Map<Mesh, boolean>()
  private exMorphRest = new Map<number[], Map<number, number>>()
  private exSwitchPack?: ExSwitchPack
  private readonly exObjectSwitches = new Map<Object3D, boolean>()
  private readonly exRendererSwitches = new Map<Mesh, boolean>()
  private readonly ownCutinFaceLayers = new Set<Mesh>()
  private hasCutinFaceMaterial = false
  private borrowedCutin = false
  private borrowedGearHidden = false
  private embeddedWeaponHidden = false
  private weaponOnly = false
  private borrowedGearGeometries?: Map<SkinnedMesh, { original: BufferGeometry; filtered: BufferGeometry }>
  private readonly exGroupRest = new Map<Object3D, boolean>()
  private exSwitchFrame = -1
  readonly restMouthWeights = new Map<Mesh, number[]>()
  readonly restMorphWeights = new Map<Mesh, number[]>()
  readonly restGroundOffset = new Vector3()
  readonly hipRestHeight: number
  readonly bounds = new Box3()
  readonly clips: ClipInfo[]
  private nativeHulls = new Map<Mesh, Mesh>()
  private skippedPass = new MeshBasicMaterial({ visible: false })
  readonly outline: OutlineEffect
  private readonly exMaterials: ExCharacterMaterials
  private readonly exMaterialSlots = new ExMaterialSlots()
  private exReady?: Promise<void>
  exFaceTextures?: FaceTextureSupport
  private exLighting = false
  allowNativeShadowRestore() { return !this.exLighting }
  private mode: Shading = 'unlit'
  private storyLit = false

  setStoryLighting(enabled: boolean) {
    if (this.storyLit === enabled) return
    this.storyLit = enabled
    this.setShading(this.mode)
  }

  private readonly exMaterialShadowOff = new Set<Mesh>()
  private readonly shadowDepth = new Map<Mesh, MeshDepthMaterial>()
  private readonly originals = new Map<Mesh, Material | Material[]>()
  private readonly variants = new Map<Material, MaterialVariants>()
  private readonly clothVariants = new Map<Material, MaterialVariants>()


  constructor(
    readonly root: Object3D,
    readonly animations: AnimationClip[],
    anisotropy: number,
    meshNames = new Map<Object3D, string>(),
    private readonly skinRenderRoots = new Map<Object3D, Object3D>(),
    private readonly jpNodes = new Map<number, Object3D>(),
    private readonly jpRig?: string,
    readonly haloFollowTarget?: string,
    readonly sourcePrefab?: string,
    readonly bakedAnimations = !!sourcePrefab,
  ) {
    for (const i of (shadowDefaults as Record<string, number[]>)[this.jpRig ?? ''] ?? []) {
      const node = this.jpNodes.get(i)
      for (const part of node instanceof Mesh ? [node] : node?.children ?? []) {
        if (part instanceof Mesh) this.exShadowOff.add(part)
      }
    }
    const combinedBodies = new Set<string>()
    for (const [mesh, group] of meshNames) {
      if (!(mesh instanceof SkinnedMesh) || combinedBodies.has(group)) continue
      if ((sourcePrefab || /^(?:OL_)?Soldier_/i.test(group)) && spansHumanoid(mesh)) combinedBodies.add(group)
    }
    this.exMaterials = new ExCharacterMaterials(jpRig)
    const exFaces = jpRig ? defaultExFaces[jpRig] : undefined
    root.updateMatrixWorld(true)
    root.traverse((node) => {
      const restWorldPos = new Vector3(),
        restWorldQuat = new Quaternion(),
        restWorldScale = new Vector3()
      if (!decomposeRigTransform(node.matrixWorld, restWorldPos, restWorldQuat, restWorldScale)) {
        const parent = node.parent && this.rest.get(node.parent)
        if (parent) restWorldQuat.copy(parent.restWorldQuat)
        else restWorldQuat.identity()
        restWorldQuat.multiply(node.quaternion).normalize()
      }
      this.rest.set(node, {
        restLocalPos: node.position.clone(),
        restLocalQuat: node.quaternion.clone(),
        restLocalScale: node.scale.clone(),
        restWorldPos,
        restWorldQuat,
        restWorldScale,
      })
      if (/halo/i.test(node.name)) this.haloNodes.push(node)
      if (!(node instanceof Mesh)) return
      const mesh: Mesh = node
      if (mesh.userData.jpCastShadows === false || mesh.parent?.userData.jpCastShadows === false) this.exShadowOff.add(mesh)
      const renderRoot = this.skinRenderRoots.get(mesh)
      if (renderRoot) bindExSkinRoot(mesh, renderRoot)
      const ancestry: string[] = []
      let switchTagged = false
      for (let part: Object3D | null = mesh; part; part = part.parent) {
        ancestry.push(part.name)
        if (part.name) addPart(this.namedParts, partKey(part.name), mesh)
        for (const [key, value] of Object.entries(part.userData)) {
          if (value) addPart(this.taggedParts, partKey(key), mesh)
          if (/^switch/i.test(key) && typeof value === 'boolean') switchTagged = true
        }
        if (part === root) break
      }
      const mouth = ancestry.some((n) => /^mouth_/i.test(n))
      const weights = mesh.morphTargetInfluences ?? []
      this.restMorphWeights.set(mesh, [...weights])
      if (exFaces) {
        const face = exFaces.find(name => ancestry.includes(name))
        if (face) mesh.visible = face === exFaces[0]
      }
      if (!mesh.visible) this.initiallyHidden.add(mesh)
      if (
        !mouth &&
        weights.length &&
        ((switchTagged && weights[0] >= 0.5) || collapsesToPoint(mesh.geometry))
      ) {
        this.collapseMeshes.add(mesh)
        if(switchTagged && weights.length===1 && collapsesToPoint(mesh.geometry))this.switchMorphs.add(mesh)
        this.updateVisibility(mesh)
      }
      const group =
        meshNames.get(mesh) ??
        (mesh.parent?.type === 'Group' && /_\d+$/.test(mesh.name) ? mesh.parent.name : mesh.name)
      this.meshGroups.set(mesh, group)
      if (group) addPart(this.namedParts, partKey(group), mesh)
      const label = group
        .replace(/^CH\d+[_ ]*/i, '')
        .replace(/_Original_/i, ' ')
        .replace(/_(Mesh|Outline)(?=_|$)/gi, '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .trim()
      this.labels.set(mesh, label || mesh.name)
      if (mesh instanceof SkinnedMesh) mesh.frustumCulled = false
      // JP outline-enabled meshes carry the OL_ prefix independently of their role.
      const sourceGroup = group.replace(/^OL_/i, '')
      const summonName = [sourceGroup, mesh.name.replace(/^OL_/i, '')].find((n) => /^SM\d+/i.test(n))
      const name = summonName || sourceGroup || ancestry.join(' ')
      const namedWeapon = /weapon/i.test(name) && !/shield_weapon|weapon_can/i.test(name)
      // A combined character skin can be named only "Original". Its individual
      // primitives still carry the body, face and hair materials (Mimori).
      // JP character renderers can combine the face, body and independently
      // rigged equipment under one EN/CH mesh. Every material primitive of that
      // renderer belongs to the actor, including equipment with a Prop material.
      const characterSkin = mesh instanceof SkinnedMesh &&
        /^(?:EN|CH)\d+(?:_(?:original|variation|\d+))?(?:_(?:mesh|outer|hand|wing|ring_mesh|eye\d+_mesh))?$/i.test(name)
      const originalSkin = mesh instanceof SkinnedMesh && /_original$/i.test(name) &&
        (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some(material =>
          /_(?:body|face|hair|eyebrow|eyemouth)(?:_|$)/i.test(material.name))
      if (summonName) {
        // Vehicle skins can share character joints, including the weapon grip.
        if (namedWeapon) this.weaponMeshes.push(mesh)
        else this.propMeshes.push(mesh)
      } else if (mouth) {
        this.mouthMeshes.push(mesh)
        this.restMouthWeights.set(mesh, this.restMorphWeights.get(mesh)!)
      } else if (/halo/i.test(name) || ancestry.some((n) => /halo/i.test(n))) {
        if (!this.haloNodes.includes(mesh)) this.haloNodes.push(mesh)
      } else if (characterSkin || combinedBodies.has(group) || originalSkin || /body|(?:^|_)(?:face|hair|eyebrow|eyemouth)\d*(?:_|$)|^faceCH|^CH\d+(?:_Mesh)?$/i.test(name))
        this.bodyMeshes.push(mesh)
      else if (
        namedWeapon ||
        (!surveyedProps.has(name) &&
          !/bag|prop|instrument|tank|bike/i.test(name) &&
          mesh instanceof SkinnedMesh &&
          mesh.skeleton.bones.some((b) => /^bip001[_ ]weapon(?:[_ ][rl])?$/i.test(b.name)))
      )
        this.weaponMeshes.push(mesh)
      else this.propMeshes.push(mesh)
      mesh.castShadow = true
      // A pooled Three shadow material can retain an already closed GLB bitmap
      // when the next actor switches between an unlit and a native shader pass.
      const depth = applyExShadowCasterBias(new MeshDepthMaterial())
      mesh.customDepthMaterial = depth
      // Three submits a separate depth draw for each GLTF material group.
      // Suppress writes for the group when its active surface lacks a Unity ShadowCaster pass.
      if (Array.isArray(mesh.material)) {
        mesh.onBeforeShadow = (_renderer, _scene, _camera, _light, _geometry, depth, group) => {
          const index = (group as unknown as { materialIndex?: number } | null)?.materialIndex
          const pass = Array.isArray(mesh.material) && index !== undefined ? mesh.material[index] : undefined
          depth.depthWrite = depth.colorWrite = !this.exLighting || pass?.userData.exCastsShadow !== false
        }
        mesh.onAfterShadow = (_renderer, _scene, _camera, _light, _geometry, depth) => {
          depth.depthWrite = depth.colorWrite = true
        }
      }
      this.shadowDepth.set(mesh, depth)
      this.originals.set(mesh, mesh.material)
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      if ((materials.length && materials.every(mat => /_cutin_eyeshadow$/i.test(mat.name))) ||
          (jpRig === 'CH0145' && ancestry.includes('CH0145_Face01_Outline'))) this.ownCutinFaceLayers.add(mesh)
      if (materials.some(mat => /_cutin_face$/i.test(mat.name))) this.hasCutinFaceMaterial = true
      for (const mat of materials) {
        for (const value of Object.values(mat)) if (value instanceof Texture) value.anisotropy = anisotropy
      }
    })
    const nodes = [...this.rest.keys()]
    const bindBone = (key: string) => nodes.find(n => canonicalBoneName(n.name) === key)
    const head = bindBone('bip001_head')
    this.headAnchor = head
    const left = bindBone('bip001_l_upperarm'), right = bindBone('bip001_r_upperarm')
    if (head && left && right) {
      // Imported rigs can have opposite facing axes, and the animated head
      // can turn independently of the prefab root.
      const localForward = this.rest.get(left)!.restWorldPos.clone().sub(this.rest.get(right)!.restWorldPos)
      localForward.cross(new Vector3(0, 1, 0)).transformDirection(head.matrixWorld.clone().invert())
      if (localForward.lengthSq()) this.portraitHeading = { head, localForward }
    }
    const hip = nodes.find((n) => canonicalBoneName(n.name) === 'bip001')
    const charRoot = nodes.find((n) => /^character_root$/i.test(n.name))
    const hipPos = hip && this.rest.get(hip)!.restWorldPos
    const rootZ = charRoot ? this.rest.get(charRoot)!.restWorldPos.z : 0
    // The body's lowest bind-pose vertex can be on a vehicle seat above the stage floor.
    this.expandVisibleBounds(this.bounds, this.bodyMeshes)
    let floor = this.bounds.min.y
    // In some bind poses the straightened tail or train extends far below
    // both shoes. Borrowed motion is grounded at the soles, including heels.
    if (floor < -0.05) {
      const point = new Vector3()
      let sole = Infinity
      for (const mesh of this.bodyMeshes) {
        if (!(mesh instanceof SkinnedMesh)) continue
        const feet = mesh.skeleton.bones.map(b => /^bip001_[lr]_(?:foot|toe\d*)$/.test(canonicalBoneName(b.name)))
        if (!feet.includes(true)) continue
        const { skinWeight, skinIndex } = mesh.geometry.attributes
        if (!skinWeight || !skinIndex) continue
        const indices = mesh.geometry.index
        for (let j = 0; j < (indices?.count ?? skinWeight.count); j++) {
          const i = indices?.getX(j) ?? j
          let w = 0
          for (let k = 0; k < skinWeight.itemSize; k++)
            if (feet[skinIndex.getComponent(i, k)]) w += skinWeight.getComponent(i, k)
          if (w >= 0.5) sole = Math.min(sole, mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).y)
        }
      }
      if (Number.isFinite(sole) && sole - floor > 0.05) floor = sole
    }
    const groundY = Number.isFinite(floor) && Math.abs(floor) > 0.05 ? floor : 0
    this.restGroundOffset.set(
      hipPos && Math.abs(hipPos.x) > 0.05 ? hipPos.x : 0,
      groundY,
      Math.abs(rootZ) > 0.01 ? rootZ : 0,
    )
    this.hipRestHeight = hipPos ? hipPos.y - groundY : 0
    this.expandVisibleBounds(this.bounds, this.haloNodes)
    if (this.bounds.isEmpty()) this.expandVisibleBounds(this.bounds)
    this.clips = animations.map(describeClip)
    // A GLTF primitive can be instanced by a prop or another independently posed skin.
    const uses = new Map<BufferGeometry, number>()
    for (const mesh of this.meshGroups.keys()) {
      uses.set(mesh.geometry, (uses.get(mesh.geometry) ?? 0) + 1)
    }
    for (const mesh of this.bodyMeshes) {
      const owners = uses.get(mesh.geometry)!
      if (owners > 1) {
        uses.set(mesh.geometry, owners - 1)
        mesh.geometry = mesh.geometry.clone()
      }
      ensureClothOffsetAttribute(mesh.geometry)
    }
    this.outline = new OutlineEffect(root)
  }

  get activeVisibilityClip() {
    return this.visibilityClip
  }

  // The hidden Motion B skeleton still drives contacts with its authored props.
  switchVisible(mesh: Mesh) {
    return (
      (this.exObjectSwitches.get(mesh) ?? (this.exRendererSwitches.has(mesh) || this.eventVisible.has(mesh) ? mesh.userData.jpActiveSelf !== false : true)) &&
      (this.exRendererSwitches.get(mesh) ?? this.eventVisible.get(mesh) ?? this.clipVisibility.get(mesh) ??
        (this.exObjectSwitches.has(mesh) ? mesh.userData.jpRendererEnabled !== false : !this.initiallyHidden.has(mesh))) &&
      !(this.borrowedCutin && this.ownCutinFaceLayers.has(mesh)) &&
      !(this.collapseMeshes.has(mesh) && mesh.morphTargetInfluences![0] >= 0.95)
    )
  }

  private updateVisibility(mesh: Mesh) {
    mesh.visible =
      !this.disabledParts.has(mesh) && !this.headSwapExcluded.has(mesh) &&
      !this.individuallyCollapsed.has(mesh) &&
      !(this.weaponsCollapsed && this.weaponMeshes.includes(mesh)) &&
      this.switchVisible(mesh)
  }

  setWeaponsCollapsed(collapsed: boolean, parts?: ReadonlySet<Mesh>) {
    if (this.weaponsCollapsed === collapsed && !this.individuallyCollapsed.size && !parts?.size) return
    this.weaponsCollapsed = collapsed
    this.individuallyCollapsed.clear()
    if (parts) for (const mesh of parts) this.individuallyCollapsed.add(mesh)
    for (const mesh of this.weaponMeshes) this.updateVisibility(mesh)
  }

  previewSource(mesh: Mesh) {
    const source = this.originals.get(mesh)
    return Array.isArray(source) ? undefined : source
  }

  materialNames(mesh: Mesh) {
    const materials = this.originals.get(mesh)
    return materials ? (Array.isArray(materials) ? materials : [materials]).map(m => m.name) : []
  }

  /** Independent of clip events, equipment controls and part overrides. */
  setHeadSwapExcluded(mesh: Mesh, excluded: boolean) {
    if (this.headSwapExcluded.has(mesh) === excluded) return
    if (excluded) this.headSwapExcluded.add(mesh)
    else this.headSwapExcluded.delete(mesh)
    this.updateVisibility(mesh)
  }

  setPartEnabled(mesh: Mesh, enabled: boolean) {
    if (enabled) this.disabledParts.delete(mesh)
    else this.disabledParts.add(mesh)
    this.updateVisibility(mesh)
  }

  setWeaponsEnabled(enabled: boolean) {
    for (const mesh of this.weaponMeshes) this.setPartEnabled(mesh, enabled)
  }

  setHalosEnabled(enabled: boolean) {
    for (const node of this.haloNodes) if (node instanceof Mesh) this.setPartEnabled(node, enabled)
  }

  private switchParts(value: string) {
    const key = partKey(value)
    return this.namedParts.get(key) ?? this.taggedParts.get(key)
  }

  clipSelectsPart(clip: AnimationClip, mesh: Mesh) {
    for (const rule of ['show', 'hide'] as const) {
      const values = clip.userData?.[rule]
      for (const value of Array.isArray(values) ? values : [values])
        if (typeof value === 'string' && this.switchParts(value)?.has(mesh)) return true
    }
    return false
  }

  syncSwitchVisibility(clip?: AnimationClip) {
    if (clip !== this.visibilityClip) {
      this.visibilityClip = clip
      this.clipVisibility.clear()
      for (const rule of ['hide', 'show'] as const) {
        const values = clip?.userData?.[rule]
        for (const value of Array.isArray(values) ? values : [values]) {
          if (typeof value !== 'string') continue
          const matches = this.switchParts(value)
          if (matches) for (const mesh of matches) this.clipVisibility.set(mesh, rule === 'show')
        }
      }
      for (const mesh of this.meshGroups.keys()) this.updateVisibility(mesh)
    } else {
      for (const mesh of this.collapseMeshes) this.updateVisibility(mesh)
    }
  }

  /** Measure only posed source vertices. Recursive Three.js boxes also include invisible children and hulls. */
  expandVisibleBounds(box: Box3, meshes: Iterable<Object3D> = this.meshGroups.keys()) {
    const part = box instanceof CameraFitBounds ? new CameraFitBounds(box.planes) : new Box3()
    const point = new Vector3()
    for (const mesh of meshes) {
      if (!(mesh instanceof Mesh)) continue
      let node: Object3D | null = mesh
      while (node && node.visible) node = node.parent
      if (node) continue
      part.makeEmpty()
      const indices = drawVertices(mesh.geometry)
      const count = indices?.length ?? mesh.geometry.getAttribute('position').count
      for (let i = 0; i < count; i++)
        part.expandByPoint(mesh.getVertexPosition(indices?.[i] ?? i, point).applyMatrix4(mesh.matrixWorld))
      if (part.getSize(point).length() > 0.025) box.union(part)
    }
  }

  facingYaw(orientation?: Quaternion) {
    if (!this.portraitHeading) return 0
    const { head, localForward } = this.portraitHeading
    if (!orientation) head.updateWorldMatrix(true, false)
    const direction = orientation
      ? localForward.clone().applyQuaternion(orientation)
      : localForward.clone().transformDirection(head.matrixWorld)
    return Math.hypot(direction.x, direction.z) > 0.1 ? Math.atan2(direction.x, direction.z) : 0
  }

  expandFaceBounds(box: Box3) {
    const point = new Vector3()
    const face = this.bodyMeshes.filter(mesh => {
      const source = this.originals.get(mesh)
      return (Array.isArray(source) ? source : [source]).some(mat => /(?:^|_)face(?:_?\d+)?$/i.test(mat?.name ?? ''))
    })
    const visibleFace = new Box3()
    this.expandVisibleBounds(visibleFace, face)
    if (!visibleFace.isEmpty()) {
      box.union(visibleFace)
      return
    }
    // Helmeted NPCs often have a single body material. Locate the visible
    // helmet, hair and face by their head skin weights instead.
    for (const mesh of this.bodyMeshes) {
      if (!(mesh instanceof SkinnedMesh) || !mesh.visible) continue
      const head = mesh.skeleton.bones.findIndex(b => canonicalBoneName(b.name) === 'bip001_head')
      if (head < 0) continue
      const { skinIndex, skinWeight } = mesh.geometry.attributes
      const indices = drawVertices(mesh.geometry)
      const count = indices?.length ?? skinIndex.count
      for (let j = 0; j < count; j++) {
        const i = indices?.[j] ?? j
        for (let k = 0; k < skinIndex.itemSize; k++)
          if (skinIndex.getComponent(i, k) === head && skinWeight.getComponent(i, k) >= 0.5) {
            box.expandByPoint(mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld))
            break
          }
      }
    }
  }

  prepareExMaterials() {
    if (!this.exReady) {
      const materials = new Set([...this.originals.values()].flat())
      this.exReady = Promise.all([
        ...[...materials].map(mat => this.exMaterials.prepare(mat as MeshBasicMaterial)),
        this.exMaterialSlots.prepare(this.jpRig, this.jpNodes, this.exMaterials),
      ])
        .then(() => {
          for (const [mesh, originals] of this.originals) {
            if (Array.isArray(originals)) {
              originals.forEach((mat, index) => this.exMaterials.bindEyeGeometry(mat as MeshBasicMaterial, mesh.geometry, index))
            } else this.exMaterials.bindEyeGeometry(originals as MeshBasicMaterial, mesh.geometry)
            const bindings = [...(Array.isArray(originals) ? originals : [originals]), ...(this.exMaterialSlots.alternatives.get(mesh) ?? [])]
            if (bindings.some(mat => this.exMaterials.get(mat as MeshBasicMaterial)?.userData.exExtraUvs)) {
              const geom = mesh.geometry
              const uv1 = geom.getAttribute('uv1') ?? geom.getAttribute('uv')
              if (uv1) {
                geom.setAttribute('exUv1', uv1)
                geom.setAttribute('exUv2', geom.getAttribute('uv2') ?? uv1)
              }
            }
            if (!bindings.some(mat => (this.exMaterials.get(mat as MeshBasicMaterial)?.defines.USE_TANGENT || this.exMaterials.outline(mat as MeshBasicMaterial)?.defines.USE_TANGENT))) continue
            const geometry = mesh.geometry
            if (!geometry.hasAttribute('tangent') && geometry.index && geometry.hasAttribute('uv') && geometry.hasAttribute('normal'))
              geometry.computeTangents()
          }
          this.exFaceTextures = this.exMaterials.faceTextureSupport
          if (this.exLighting) this.setShading(this.mode)
        })
        .catch(error => { this.exReady = undefined; throw error })
    }
    return this.exReady
  }
  exActivationSpans(shot: string | undefined, node: Object3D): [number, number][][] {
    const pack = shot ? exSwitches[shot] : undefined
    if (!pack || pack.rig !== this.jpRig) return []
    const ancestry = new Set<Object3D>()
    for (let current: Object3D | null = node; current; current = current.parent) ancestry.add(current)
    return pack.tracks.flatMap(([index, kind, spans]) => {
      const controlled = this.jpNodes.get(index)
      return kind === 'object' && controlled && ancestry.has(controlled) ? [spans] : []
    })
  }
  get gearMask() { return this.borrowedGearHidden ? 'all' : this.embeddedWeaponHidden ? 'weapon' : undefined }

  setBorrowedGearHidden(hidden: boolean) {
    if (this.borrowedGearHidden === hidden) return
    this.borrowedGearHidden = hidden
    this.applyGearMask()
  }

  setEmbeddedWeaponHidden(hidden: boolean) {
    if (this.embeddedWeaponHidden === hidden) return
    this.embeddedWeaponHidden = hidden
    if (!this.borrowedGearHidden) this.applyGearMask()
  }

  private applyGearMask() {
    const hidden = this.gearMask
    if (hidden && this.weaponOnly !== (hidden === 'weapon')) {
      for (const [mesh, pair] of this.borrowedGearGeometries ?? []) {
        this.setGearGeometry(mesh, pair.original)
        pair.filtered.dispose()
      }
      this.borrowedGearGeometries = undefined
      this.weaponOnly = hidden === 'weapon'
    }
    if (!this.borrowedGearGeometries) {
      this.borrowedGearGeometries = new Map()
      for (const mesh of this.bodyMeshes) {
        if (!(mesh instanceof SkinnedMesh)) continue
        const filtered = withoutBorrowedCutinGear(mesh, this.meshGroups.get(mesh) ?? mesh.name, this.weaponOnly)
        if (filtered) this.borrowedGearGeometries.set(mesh, { original: mesh.geometry, filtered })
      }
    }
    for (const [mesh, { original, filtered }] of this.borrowedGearGeometries)
      this.setGearGeometry(mesh, hidden ? filtered : original)
  }

  private setGearGeometry(mesh: SkinnedMesh, to: BufferGeometry) {
    const from = mesh.geometry
    if (from === to) return
    // Shader preparation can add UVs or tangents after the first cut-in frame.
    for (const [name, attribute] of Object.entries(from.attributes)) to.setAttribute(name, attribute)
    mesh.geometry = to
    for (const child of mesh.children)
      if (child instanceof Mesh && child.userData.isOutline && child.geometry === from) child.geometry = to
  }
  setExVisibility(shot: string | undefined, time: number, borrowedCutin = false) {
    if (this.borrowedCutin !== borrowedCutin) {
      this.borrowedCutin = borrowedCutin
      // A different cut-in does not drive the actor's own face overlays.
      for (const mesh of this.ownCutinFaceLayers) this.updateVisibility(mesh)
      if (this.hasCutinFaceMaterial && this.exLighting) this.setShading(this.mode)
    }
    if (this.exMaterialSlots.update(shot, time) && this.exLighting) this.setShading(this.mode)
    this.exMaterials.time.set(time / 20, time, 2 * time, 3 * time)
    const next = shot ? exSwitches[shot] : undefined
    const pack = next?.rig === this.jpRig ? next : undefined
    const frame = Math.floor(Math.max(0, time) * 60 + 1e-5)
    if (pack !== this.exSwitchPack) {
      for (const [weights, rest] of this.exMorphRest) for (const [index, value] of rest) weights[index] = value
      this.exMorphRest.clear()
    }
    for (const [nodeIndex, shape, keys] of pack?.morphs ?? []) {
      const root = this.jpNodes.get(nodeIndex)
      const values: number[] = []
      sampleLight(keys, Math.max(0, time) * 60, values)
      for (const mesh of root instanceof Mesh ? [root] : root?.children ?? []) {
        if (!(mesh instanceof Mesh)) continue
        const index = mesh.morphTargetDictionary?.[shape], weights = mesh.morphTargetInfluences
        if (index === undefined || !weights) continue
        let rest = this.exMorphRest.get(weights)
        if (!rest) this.exMorphRest.set(weights, rest = new Map())
        if (!rest.has(index)) rest.set(index, weights[index])
        weights[index] = values[0]
      }
    }
    if (pack === this.exSwitchPack && (!pack || frame === this.exSwitchFrame)) return
    if (pack !== this.exSwitchPack) {
      const touched = new Set([...this.exRendererSwitches.keys(), ...this.exObjectSwitches.keys()])
      this.exRendererSwitches.clear()
      this.exObjectSwitches.clear()
      for (const mesh of this.exShadowSwitches.keys()) mesh.castShadow = !this.exLighting || (!this.exShadowOff.has(mesh) && !this.exMaterialShadowOff.has(mesh))
      this.exShadowSwitches.clear()
      for (const [node, visible] of this.exGroupRest) node.visible = visible
      this.exGroupRest.clear()
      for (const mesh of touched) if (mesh instanceof Mesh) this.updateVisibility(mesh)
      this.exSwitchPack = pack
    }
    this.exSwitchFrame = frame
    for (const [index, kind, spans] of pack?.tracks ?? []) {
      const node = this.jpNodes.get(index)
      if (!node) continue
      const visible = spans.some(([start, stop]) => frame >= start && frame < stop)
      if (kind === 'object') {
        this.exObjectSwitches.set(node, visible)
        if (node instanceof Mesh) this.updateVisibility(node)
        else {
          if (!this.exGroupRest.has(node)) this.exGroupRest.set(node, node.visible)
          node.visible = visible
        }
      } else {
        for (const mesh of node instanceof Mesh ? [node] : node.children) {
          if (!(mesh instanceof Mesh)) continue
          if (kind === 'shadow') {
            this.exShadowSwitches.set(mesh, visible)
            mesh.castShadow = visible && !this.exMaterialShadowOff.has(mesh)
          } else {
            this.exRendererSwitches.set(mesh, visible)
            this.updateVisibility(mesh)
          }
        }
      }
    }
  }
  setExActorProperties(values: ActorMaterialValue[]) {
    this.exMaterials.setActorProperties(values)
  }
  get exDepthReaders() {
    return this.exMaterials.depthReaders
  }
  setExMouth(tile: number | null, cueSource?: StudioModel, eyes?: StudioModel, mouth?: StudioModel) {
    this.exMaterials.setMouthTile(tile, cueSource?.exMaterials, eyes?.exMaterials, mouth?.exMaterials)
  }
  setExLighting(active: boolean, recastShot?: string) {
    this.exMaterials.recastShot = recastShot
    if (this.exLighting === active) return
    this.exLighting = active
    this.setShading(this.mode)
  }
  setShading(mode: Shading) {
    this.mode = mode
    const substitute = (material: Material, accessory: boolean, partName: string, cloth: boolean) => {
      const variants = cloth ? this.clothVariants : this.variants
      let pair = variants.get(material)
      if (!pair) {
        const source = material as MeshBasicMaterial
        const unlit = new MeshBasicMaterial({
          map: source.map ?? null,
          color: source.color ?? 0xffffff,
          side: source.side,
          transparent: source.transparent,
          opacity: source.opacity,
          alphaTest: source.alphaTest,
          alphaMap: source.alphaMap ?? null,
          vertexColors: source.vertexColors,
          depthWrite: source.depthWrite,
          toneMapped: false,
        })
        pair = { unlit, wireframe: new MeshBasicMaterial({ wireframe: true, color: 0x4298bc }) }
        variants.set(material, pair)
      }
      if (this.exLighting) {
        if (this.borrowedCutin && /_cutin_face$/i.test(material.name)) return pair.unlit
        const native = this.exMaterials.get(material as MeshBasicMaterial)
        if (native) return native
      } else if (mode === 'wireframe') return pair.wireframe
      const source = pair.unlit
      const name = partName + ' ' + material.name
      // EX disables the studio lights. Keep unprofiled surfaces readable with the bounded soft-light response.
      const soft = this.storyLit || this.exLighting || mode === 'softLit'
      if (soft && unlitPart.test(name)) return source
      const slate =
        !this.exLighting &&
        accessory &&
        !source.map &&
        !source.transparent &&
        source.opacity === 1 &&
        !source.alphaMap &&
        source.alphaTest === 0 &&
        source.color.r > 0.94 &&
        source.color.g > 0.94 &&
        source.color.b > 0.94
      if (this.storyLit && !this.exLighting) {
        if (!pair.story) {
          const face = /face/i.test(name)
          const lit = pair.story = studioLambert(source, face, slate)
          lit.customProgramCacheKey = () => face ? 'story-face' : 'story-body'
          lit.onBeforeCompile = shader => {
            // Preserve the baked albedo and bound hot lights around the eyes.
            shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
              vec3 lit = clamp(outgoingLight, vec3(0.), diffuseColor.rgb * 1.65 + .02);
              outgoingLight = mix(diffuseColor.rgb, lit, ${face ? '.52' : '.84'});
              // Roll off highlights as a triplet so pink hair stays pink in a spotlight.
              float peak = max(max(outgoingLight.r, outgoingLight.g), outgoingLight.b);
              float excess = max(0., peak - .82);
              outgoingLight *= (.82 + excess / (1. + excess / .18)) / max(.82, peak);
              #include <opaque_fragment>
            `)
          }
        }
        return pair.story
      }
      if (soft) {
        const key = slate ? 'slate' : /face/i.test(name) ? 'face' : 'body'
        return (pair[key] ??= studioLambert(source, key === 'face', slate))
      }
      if (slate) {
        // A body mesh can share this source material with an untextured accessory.
        return (pair.clay ??= new MeshLambertMaterial({
          color: 0xc7d2e0,
          side: source.side,
          depthWrite: source.depthWrite,
          vertexColors: source.vertexColors,
          toneMapped: false,
        }))
      }
      return source
    }
    for (const [mesh, original] of this.originals) {
      mesh.receiveShadow = this.exLighting || this.storyLit
      const accessory = this.propMeshes.includes(mesh) || this.weaponMeshes.includes(mesh)
      const name = [
        mesh.name,
        this.meshGroups.get(mesh),
        this.haloNodes.includes(mesh) ? 'halo' : '',
        this.mouthMeshes.includes(mesh) ? 'mouth' : '',
        isBakedOutline(mesh) ? 'outline' : '',
      ].join(' ')
      const cloth = mesh.geometry.hasAttribute('clothOffset')
      const variant = (material: Material) => {
        const mat = substitute(material, accessory, name, cloth)
        if ((mat instanceof MeshBasicMaterial || mat instanceof MeshLambertMaterial) &&
            material.userData.jpMaterial && /eye|brow|hitomi|pupil|iris/i.test(material.name) &&
            (mat.transparent || mat.alphaTest > 0) && mesh.geometry.getAttribute('color')?.itemSize === 4)
          useEyeTextureAlpha(mat)
        return cloth ? enableClothOffset(mat) : mat
      }
      const replacement = this.exLighting ? this.exMaterialSlots.active.get(mesh) : undefined
      const selected = replacement ?? original
      mesh.material = replacement === null ? this.skippedPass : Array.isArray(selected) ? selected.map(variant) : variant(selected)
      const passes = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      const casts = passes.some(pass => pass.visible && pass.userData.exCastsShadow !== false)
      if (!casts) this.exMaterialShadowOff.add(mesh)
      else this.exMaterialShadowOff.delete(mesh)
      mesh.castShadow = !this.exLighting || (casts && (this.exShadowSwitches.get(mesh) ?? !this.exShadowOff.has(mesh)))
      const first = passes[0]
      mesh.renderOrder = ((first?.userData.unityQueue ?? 3000) - 3000) * 1000000
      const sources = Array.isArray(selected) ? selected : [selected]
      const native = this.exLighting && sources.some(mat => this.exMaterials.get(mat as MeshBasicMaterial))
      this.outline.setNative(mesh, native)
      let hull = this.nativeHulls.get(mesh)
      if (native && replacement !== null) {
        const outlines = sources.map(mat => this.exMaterials.outline(mat as MeshBasicMaterial))
        if (outlines.some(Boolean)) {
          const passes = outlines.map(mat => mat ? (cloth ? enableClothOffset(mat) : mat) : this.skippedPass)
          const material = Array.isArray(original) ? passes : passes[0]
          if (hull) hull.material = material
          else {
            hull = mesh instanceof SkinnedMesh
              ? new SkinnedMesh(mesh.geometry, material) : new Mesh(mesh.geometry, material)
            if (hull instanceof SkinnedMesh && mesh instanceof SkinnedMesh) {
              hull.bindMode = mesh.bindMode
              hull.bind(mesh.skeleton, mesh.bindMatrix)
            }
            const renderRoot = this.skinRenderRoots.get(mesh)
            if (renderRoot) bindExSkinRoot(hull, renderRoot)
            hull.name = mesh.name + '__jpOutline'
            hull.userData.isOutline = true
            hull.morphTargetInfluences = mesh.morphTargetInfluences
            hull.morphTargetDictionary = mesh.morphTargetDictionary
            hull.frustumCulled = false
            mesh.add(hull)
            this.nativeHulls.set(mesh, hull)
          }
        } else if (hull) hull.material = this.skippedPass
      }
      if (hull) {
        hull.visible = !!native && replacement !== null
        hull.renderOrder = mesh.renderOrder + 1
      }
    }
  }
  dispose() {
    releaseNativeMouth(this)
    releaseNativeMaterialSwap(this)
    releaseNativeRigidFx(this)
    releaseNativeParticleFx(this)
    releaseNativeRenderProperties(this)
    this.root.removeFromParent()
    for (const hull of this.nativeHulls.values()) hull.removeFromParent()
    this.skippedPass.dispose()
    this.exMaterials.dispose()
    this.exMaterialSlots.dispose()
    for (const depth of this.shadowDepth.values()) depth.dispose()
    this.shadowDepth.clear()
    this.outline.dispose()
    const textures = new Set<Texture>(),
      materials = new Set<Material>(),
      geometries = new Set<BufferGeometry>(),
      skeletons = new Set<Skeleton>()
    for (const [mesh, original] of this.originals) {
      geometries.add(mesh.geometry)
      if (mesh instanceof SkinnedMesh) skeletons.add(mesh.skeleton)
      for (const m of Array.isArray(original) ? original : [original]) materials.add(m)
    }
    for (const mat of materials) {
      for (const value of Object.values(mat)) if (value instanceof Texture) textures.add(value)
      mat.dispose()
    }
    const images = new Set<ImageBitmap>()
    for (const tex of textures) {
      if (typeof ImageBitmap !== 'undefined' && tex.source.data instanceof ImageBitmap)
        images.add(tex.source.data)
      tex.dispose()
    }
    for (const image of images) image.close()
    for (const pair of [...this.variants.values(), ...this.clothVariants.values()]) {
      pair.unlit.dispose()
      pair.wireframe.dispose()
      pair.clay?.dispose()
      pair.face?.dispose()
      pair.body?.dispose()
      pair.slate?.dispose()
      pair.story?.dispose()
    }
    for (const { original, filtered } of this.borrowedGearGeometries?.values() ?? []) {
      geometries.add(original)
      geometries.add(filtered)
    }
    for (const geometry of geometries) geometry.dispose()
    for (const skeleton of skeletons) skeleton.dispose()
  }
}

function restoreMagicalReisaBindPose(root: Object3D, renderers: Object3D[]) {
  root.updateMatrixWorld(true)
  const bind = new Map<Object3D, Matrix4>()
  for (const renderer of renderers) {
    const mesh = renderer instanceof SkinnedMesh ? renderer : renderer.children.find(child => child instanceof SkinnedMesh)
    if (!(mesh instanceof SkinnedMesh)) continue
    const { bones, boneInverses } = mesh.skeleton
    for (const [index, bone] of bones.entries()) {
      if (!bind.has(bone)) bind.set(bone, boneInverses[index].clone().invert().premultiply(mesh.matrixWorld))
    }
  }

  // This prefab starts on its side. The unweighted Biped root shares the pelvis
  // origin, with the neutral Biped pelvis rotation between the two joints.
  const pelvis = [...bind.keys()].find(bone => canonicalBoneName(bone.name) === 'bip001_pelvis')
  if (pelvis?.parent) {
    const pelvisLocalInverse = new Matrix4().makeRotationFromQuaternion(new Quaternion(0.5, 0.5, 0.5, 0.5))
    bind.set(pelvis.parent, bind.get(pelvis)!.clone().multiply(pelvisLocalInverse))
  }

  const local = new Matrix4()
  root.traverse(node => {
    const world = bind.get(node)
    if (world && node.parent) {
      local.copy(node.parent.matrixWorld).invert().multiply(world).decompose(node.position, node.quaternion, node.scale)
    }
    node.updateWorldMatrix(false, false)
  })
}

export class ModelLoader {
  constructor(private readonly maxAnisotropy: number) {}
  async load(source: string | File | ArrayBuffer, onProgress?: Progress, signal?: AbortSignal) {
    const buffer =
      typeof source === 'string'
        ? await fetchModelBuffer(source, onProgress, signal)
        : source instanceof ArrayBuffer
          ? source
          : await source.arrayBuffer()
    signal?.throwIfAborted()
    const gltf = await new GLTFLoader().register(storyFaceMaps).parseAsync(
      buffer,
      typeof source === 'string' ? new URL('.', new URL(source, globalThis.location?.href)).href : '',
    )
    const body = cafeBodyFor(source)
    if (body && gltf.scene.getObjectByName(body)) {
      gltf.scene.traverse(node => { node.name = cafeBodyName(node.name, body) })
      for (const clip of gltf.animations)
        for (const track of clip.tracks) track.name = cafeBodyName(track.name, body)
    }
    const names = new Map<Object3D, string>()
    gltf.scene.traverse((node) => {
      const index = gltf.parser.associations.get(node)?.meshes
      const name = index === undefined ? undefined : gltf.parser.json.meshes[index]?.name
      if (name) names.set(node, name)
    })
    gltf.scene.traverse((node) => {
      if (node.userData.jpActiveSelf === false) node.visible = false
      // Makoto's second hair renderer is the explosion variant. Her regular clips hide it.
      if (node.userData.jpRendererEnabled === false || node.name === 'CH0079_Hair02') {
        if (node instanceof Mesh) node.visible = false
        else for (const part of node.children) if (part instanceof Mesh) part.visible = false
      }
    })
    const roots = new Map<Object3D, Object3D>()
    const document = gltf.parser.json
    const rootIndex = document.scenes[document.scene ?? 0]?.nodes?.[0]
    const manifest = skinRoots as Record<string, Record<string, number>>
    const mapping = rootIndex === undefined ? undefined : manifest[document.nodes[rootIndex].name]
    const nodes = new Map<number, Object3D>()
    if (mapping && document.materials?.some((mat: { extras?: { jpMaterial?: unknown } }) => mat.extras?.jpMaterial)) {
      gltf.scene.traverse(node => {
        const index = gltf.parser.associations.get(node)?.nodes
        if (index !== undefined) nodes.set(index, node)
      })
      for (const [index, rootIndex] of Object.entries(mapping)) {
        const owner = nodes.get(Number(index)), root = nodes.get(rootIndex)
        if (!owner || !root) throw Error('Missing JP skin root ' + index + '/' + rootIndex)
        if (owner instanceof SkinnedMesh) roots.set(owner, root)
        else for (const primitive of owner.children) if (primitive instanceof SkinnedMesh) roots.set(primitive, root)
      }
    }
    const jpRig = nodes.size ? document.nodes[rootIndex].name : undefined
    if (jpRig === 'CH0326') {
      const renderers = [...nodes].filter(([index]) => /^CH0326_(?:Body|Face0[12])$/.test(document.nodes[index].name))
      restoreMagicalReisaBindPose(gltf.scene, renderers.map(([, node]) => node))
    }
    const motionBranch = locateMotionBranch(source, gltf.scene)
    const model = new StudioModel(gltf.scene, gltf.animations, this.maxAnisotropy, names, roots, nodes,
      jpRig, document.asset.extras?.haloFollower?.target,
      document.asset.extras?.prefab,
      !!document.asset.extras?.prefab || document.asset.generator === 'Kivotos Rig Studio story actor converter')
    gltf.scene.traverse(node=>{
      const i=gltf.parser.associations.get(node)?.nodes
      if(i===undefined || document.nodes[i]?.mesh===undefined)return
      const meshes=node instanceof Mesh?[node]:node.children.filter((c):c is Mesh=>c instanceof Mesh &&
        !c.userData.isOutline && gltf.parser.associations.get(c)?.nodes===undefined)
      if(meshes.length)model.nativeRenderers.set(i,{name:document.nodes[i].name,meshes})
    })
    model.motionBranch = motionBranch
    const physicsKey = physicsFileKey(source)
    if (physicsKey) {
      model.sourcePhysics = await bindFilePhysics(physicsKey, document, gltf.parser.associations, gltf.scene)
      model.sourceRotations = originalRotationLinks(physicsKey, document, gltf.parser.associations, gltf.scene)
    }
    try {
      await prepareNativeMaterialSwap(model, source, signal)
      await prepareNativeRigidFx(model, source, node=>gltf.parser.associations.get(node)?.nodes, signal)
      await prepareNativeParticleFx(model, source, node=>gltf.parser.associations.get(node)?.nodes, signal)
    }
    catch (error) { model.dispose(); throw error }
    if (signal?.aborted) {
      model.dispose()
      signal.throwIfAborted()
    }
    return model
  }
}

export function rigBones(model: StudioModel) {
  const selected = motionBranchMembers(model.root, model.motionBranch)
  const nodes: Object3D[] = []
  const ancestors = new Set<Object3D>()
  for (const node of model.rest.keys()) {
    if (selected && !selected.has(node)) continue
    const key = sourceBoneKey(node)
    if (!(node instanceof Bone) && key !== 'bip001' && !weaponKey.test(key)) continue
    let parent = node.parent
    while (parent && parent !== model.root && !ancestors.has(parent)) {
      ancestors.add(parent)
      parent = parent.parent
    }
  }
  // The hip, HaloRoot and unweighted helpers are ordinary Object3Ds in these GLBs.
  function visit(node: Object3D, belowHip: boolean) {
    if (!model.rest.has(node) || node instanceof Mesh || (selected && !selected.has(node))) return
    const within = belowHip || sourceBoneKey(node) === 'bip001'
    if (
      node.name &&
      (within || node instanceof Bone || ancestors.has(node) || weaponKey.test(sourceBoneKey(node)))
    )
      nodes.push(node)
    for (const child of node.children) visit(child, within)
  }
  visit(model.root, false)
  return nodes
}
