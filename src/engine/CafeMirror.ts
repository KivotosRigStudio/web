import { PlaneGeometry, type Object3D } from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'

const mirrors = new WeakSet<File>()
export const registerCafeMirror = (file: File) => { mirrors.add(file) }

// The native Mirror_RT surface is under my_event078_mirror_Mesh. It faces
// the student, with Unity's Y/Z dimensions rotated 90° about the X axis.
export function mountCafeMirror(file: string | File, root: Object3D) {
  if (typeof file === 'string' || !mirrors.has(file)) return
  const anchor = root.getObjectByName('my_event078_mirror_Mesh')
  if (!anchor) return
  const geometry = new PlaneGeometry(0.59656, 0.78502)
  const mirror = new Reflector(geometry, { color: 0x9aadc4, textureWidth: 512, textureHeight: 512, clipBias: 0.002 })
  mirror.name = 'Café mirror reflection'
  mirror.position.set(0.507, 0.5291, 0.004)
  mirror.rotation.y = -Math.PI / 2
  anchor.add(mirror)
  return () => {
    mirror.removeFromParent()
    mirror.dispose()
    geometry.dispose()
  }
}
