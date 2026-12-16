import {
  Color,
  HalfFloatType,
  RGBFormat,
  RGBAFormat,
  UnsignedByteType,
  UnsignedInt101111Type,
  Mesh,
  PerspectiveCamera,
  Vector3,
  WebGLRenderTarget,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three'

interface Axis {
  x: number
  y: number
  z: number
}
export interface OffscreenView {
  frame: number
  width: number
  height: number
  mask: number
  texture: string
  fov: number
  near: number
  far: number
  eye: Axis
  forward: Axis
  up: Axis
  clear: { r: number; g: number; b: number; a: number }
}
export interface OffscreenPack {
  mainMask: number
  formats?: Record<string, number>
  views: OffscreenView[]
}

/** Replay the cameras that feed in-scene screens and mirrors on the native Timeline clock. */
export class ExOffscreen {
  private readonly frames = new Map<number, OffscreenView[]>()
  private readonly targets = new Map<string, WebGLRenderTarget>()
  private readonly camera = new PerspectiveCamera()
  private readonly dir = new Vector3()
  private readonly clear = new Color()
  constructor(readonly data: OffscreenPack) {
    for (const view of data.views) {
      const row = this.frames.get(view.frame) ?? []
      row.push(view)
      this.frames.set(view.frame, row)
      if (!this.targets.has(view.texture)) {
        // Unity GraphicsFormat.R8G8B8A8_UNorm and B10G11R11_UFloatPack32.
        const format = data.formats?.[view.texture]
        const target = new WebGLRenderTarget(view.width, view.height, {
          format: format === 74 ? RGBFormat : RGBAFormat,
          type: format === 74 ? UnsignedInt101111Type : format === 8 ? UnsignedByteType : HalfFloatType,
        })
        this.targets.set(view.texture, target)
      }
    }
  }
  texture(key: string) {
    return this.targets.get(key)?.texture
  }
  render(
    renderer: WebGLRenderer,
    scene: Scene,
    anchor: Object3D,
    frame: number,
    apply: (camera: PerspectiveCamera, mask: number) => void,
  ) {
    const views = this.frames.get(frame)
    if (!views) return false
    const previousTarget = renderer.getRenderTarget(),
      background = scene.background
    const savedClear = renderer.getClearColor(this.clear).clone(),
      alpha = renderer.getClearAlpha()
    try {
      for (const v of views) {
        const cam = this.camera,
          target = this.targets.get(v.texture)!
        cam.fov = v.fov
        cam.near = v.near
        cam.far = v.far
        cam.aspect = v.width / v.height
        cam.position.copy(v.eye).applyMatrix4(anchor.matrixWorld)
        cam.up.copy(v.up).transformDirection(anchor.matrixWorld)
        cam.lookAt(this.dir.copy(v.forward).transformDirection(anchor.matrixWorld).add(cam.position))
        cam.updateProjectionMatrix()
        cam.updateMatrixWorld()
        apply(cam, v.mask)
        const hidden: Mesh[] = []
        scene.traverseVisible((obj) => {
          if (!(obj instanceof Mesh)) return
          if (obj.userData.exDisplay || !((1 << (obj.userData.exLayer ?? 8)) & v.mask)) {
            hidden.push(obj)
            obj.visible = false
          }
        })
        try {
          scene.background = null
          renderer.setClearColor(this.clear.setRGB(v.clear.r, v.clear.g, v.clear.b), v.clear.a)
          renderer.setRenderTarget(target)
          renderer.render(scene, cam)
        } finally {
          for (const mesh of hidden) mesh.visible = true
        }
      }
    } finally {
      scene.background = background
      renderer.setRenderTarget(previousTarget)
      renderer.setClearColor(savedClear, alpha)
    }
    return true
  }
  dispose() {
    for (const target of this.targets.values()) target.dispose()
  }
}
