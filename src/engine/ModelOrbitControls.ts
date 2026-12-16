import { Spherical, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

/** Keep the screen upright relative to the drag when crossing either pole. */
export class ModelOrbitControls extends OrbitControls {
  private offset = new Vector3()
  private angles = new Spherical()
  authoredUp = false

  resetPitch() {
    this.object.up.set(0, 1, 0)
    this.authoredUp = false
    this.pending()?.set(0, 0, 0)
  }

  // Three shares this input accumulator between touch and mouse. Leave its
  // pan, zoom and horizontal damping intact, including during camera capture.
  private pending() {
    return (this as unknown as { _sphericalDelta?: Spherical })._sphericalDelta
  }

  override update(dt?: number | null) {
    const delta = this.pending()
    if (!delta || this.authoredUp) return super.update(dt)
    const pitchDelta = delta.phi
    if (pitchDelta) {
      const amount = pitchDelta * (this.enableDamping ? this.dampingFactor : 1)
      delta.phi = 0
      const { position, up } = this.object
      const angles = this.angles.setFromVector3(this.offset.subVectors(position, this.target))
      const pitch = (up.y < 0 ? -angles.phi : angles.phi) + amount
      const sign = Math.sin(pitch) < 0 ? -1 : 1
      if (sign !== up.y) angles.theta += Math.PI
      up.y = sign
      angles.phi = Math.acos(Math.cos(pitch))
      angles.makeSafe()
      position.copy(this.target).add(this.offset.setFromSpherical(angles))
    }
    // Keep horizontal drags screen-relative on the inverted half of the orbit.
    const inverted = this.object.up.y < 0
    if (inverted) delta.theta *= -1
    const changed = super.update(dt)
    if (inverted) delta.theta *= -1
    if (this.enableDamping && Math.abs(pitchDelta) > 1e-7)
      delta.phi = pitchDelta * (1 - this.dampingFactor)
    return changed
  }
}
