import { jpAssets } from '../services/jpAssets'
import { Mesh, MeshBasicMaterial, type Object3D } from 'three'
import rigs from '../data/jpExMaterialSlots.json' with { type: 'json' }
import { type ExCharacterMaterials, type ExMaterialProfile } from './ExCharacterMaterial'

type SlotTrack = [node: number, primitive: number, spans: [number, number, string][]]
interface SlotPack {
  shots: Record<string, SlotTrack[]>
  profiles: Record<string, ExMaterialProfile & { name: string }>
}

const files = rigs as Record<string, string>
const cache = new Map<string, Promise<SlotPack>>()

function read(id: string) {
  if (!cache.has(id)) {
    const url = jpAssets.camera + 'characters/slots-' + id + '.json'
    cache.set(id, fetch(url).then(response => {
      if (!response.ok) throw Error('effectLoadFailed')
      return response.json() as Promise<SlotPack>
    }).catch(error => {
      cache.delete(id)
      throw error
    }))
  }
  return cache.get(id)!
}

export class ExMaterialSlots {
  private shots = new Map<string, { mesh: Mesh, spans: SlotTrack[2] }[]>()
  private variants = new Map<string, MeshBasicMaterial>()
  readonly alternatives = new Map<Mesh, Set<MeshBasicMaterial>>()
  readonly active = new Map<Mesh, MeshBasicMaterial | null>()
  private current?: string
  private frame = -1

  async prepare(rig: string | undefined, nodes: Map<number, Object3D>, materials: ExCharacterMaterials) {
    const id = rig && files[rig]
    if (!id) return
    const pack = await read(id)
    await Promise.all(Object.entries(pack.profiles).map(async ([key, profile]) => {
      if (!this.variants.has(key)) this.variants.set(key, await materials.prepareVariant(profile))
    }))
    for (const [shot, tracks] of Object.entries(pack.shots)) {
      const bound = []
      for (const [index, primitive, spans] of tracks) {
        const node = nodes.get(index)
        const mesh = node instanceof Mesh ? node : node?.children[primitive]
        if (!(mesh instanceof Mesh)) continue
        const alternatives = this.alternatives.get(mesh) ?? new Set<MeshBasicMaterial>()
        this.alternatives.set(mesh, alternatives)
        for (const [, , key] of spans) {
          const mat = this.variants.get(key)
          if (mat) alternatives.add(mat)
        }
        bound.push({ mesh, spans })
      }
      this.shots.set(shot, bound)
    }
    this.frame = -1
  }

  dispose() {
    for (const material of this.variants.values()) material.dispose()
  }

  update(shot: string | undefined, time: number) {
    const frame = Math.floor(time * 60 + 1e-5)
    if (shot === this.current && this.frame === frame) return false
    let changed = false
    if (this.current !== shot) {
      changed = this.active.size > 0
      this.active.clear()
    }
    this.current = shot
    this.frame = frame
    for (const { mesh, spans } of shot ? this.shots.get(shot) ?? [] : []) {
      const found = spans.find(([start, stop]) => frame >= start && frame < stop)
      const next = found ? found[2] === 'hidden' ? null : this.variants.get(found[2]) : undefined
      if (next === this.active.get(mesh)) continue
      changed = true
      if (next === undefined) this.active.delete(mesh)
      else this.active.set(mesh, next)
    }
    return changed
  }
}
