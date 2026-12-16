import {
  BufferGeometry, Float32BufferAttribute, Mesh, NoBlending, RawShaderMaterial, Vector4,
  type Texture,
} from 'three'
import { exEffectRenderOrder } from './ExDrawOrder'
import type { Rect, Viewport } from './exportSpec'

// Both JP prefabs use the same animated Quad. Its left edge, projected into the
// fitted camera frame, translates at 2.8 frame widths/s until Screen deactivates.
const leftAtBottom = -0.3577032
const leftAtTop = leftAtBottom + Math.tan(Math.PI / 12)
export const transitionScreenSeconds = .5
export const transitionDuration = 50 / 60
export function lastProcessedCutFrame(duration: number) {
  // Key times can be rounded to Float32 when carried in glTF animations.
  return Math.max(0, Math.ceil(duration * 60 - 1e-4) - 1) / 60
}
export function transitionEdge(time: number, y: number) {
  return leftAtBottom + (leftAtTop - leftAtBottom) * y + 2.8 * time
}

export class ExTransitionScreen {
  private readonly material = new RawShaderMaterial({
    uniforms: { image: { value: null as Texture | null }, crop: { value: new Vector4() }, edge: { value: 0 } },
    vertexShader: `
      precision highp float;
      attribute vec3 position;
      varying vec2 uv;
      void main() { uv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `
      precision highp float;
      varying vec2 uv;
      uniform sampler2D image;
      uniform vec4 crop;
      uniform float edge;
      void main() {
        vec2 p=(uv-crop.xy)/crop.zw;
        if(any(lessThan(p,vec2(0.)))||any(greaterThan(p,vec2(1.)))||p.x<edge+${leftAtTop-leftAtBottom}*p.y) discard;
        gl_FragColor=texture2D(image,uv);
      }`,
    depthTest: false, depthWrite: false, transparent: true, blending: NoBlending, toneMapped: false,
  })
  readonly mesh = new Mesh(new BufferGeometry().setAttribute('position',
    new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3)), this.material)
  constructor() {
    this.mesh.name = 'FX_MAT_Transition_A'
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = exEffectRenderOrder(4520, 0, 0, false)
  }
  sample(texture: Texture | undefined, time: number, crop: Rect, view: Pick<Viewport, 'width' | 'height'>) {
    this.mesh.visible = !!texture && time >= 0 && time < transitionScreenSeconds
    if (!this.mesh.visible) return
    this.material.uniforms.image.value = texture!
    this.material.uniforms.edge.value = transitionEdge(time, 0)
    this.material.uniforms.crop.value.set(crop.x / view.width, 1 - (crop.y + crop.height) / view.height,
      crop.width / view.width, crop.height / view.height)
  }
  dispose() { this.mesh.geometry.dispose(); this.material.dispose() }
}
