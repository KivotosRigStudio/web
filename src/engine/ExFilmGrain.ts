import { fetchExAsset, loadExImage } from '../services/exAssetLoading'
import { jpAssets } from '../services/jpAssets'
import { LinearFilter, NoColorSpace, RepeatWrapping, TextureLoader, type Texture } from 'three'
import type { PostClip } from './ExLighting'

const names = ['Thin01','Thin02','Medium01','Medium02','Medium03','Medium04','Medium05','Medium06','Large01','Large02']
const textures = new Map<number, Texture>()
const pending = new Map<number, Promise<void>>()
let offsets: Float32Array | undefined
let loadOffsets: Promise<void> | undefined

// The player seeds UnityEngine.Random with the display frame. An exported clip
// has its own clock, so the start of the cut-in is frame zero on repeat and seek.
export async function loadFilmGrain(clips: PostClip[]) {
  const requested = new Set(clips.filter(c => c.kind === 'grain').map(c => Number(c.params.type?.v ?? 0)))
  if (!requested.size) return
  const base = jpAssets.camera + 'grain/'
  loadOffsets ??= fetchExAsset(base + 'frames.bin').then(async response => {
    if (!response.ok) throw Error('effectLoadFailed')
    offsets = new Float32Array(await response.arrayBuffer())
  }).catch(error => { loadOffsets = undefined; throw error })
  await Promise.all([loadOffsets, ...Array.from(requested, i => {
    if (!names[i]) return
    if (!pending.has(i)) pending.set(i, loadExImage(new TextureLoader(), base + names[i] + '.png').then(texture => {
      texture.colorSpace = NoColorSpace
      texture.wrapS = texture.wrapT = RepeatWrapping
      texture.magFilter = texture.minFilter = LinearFilter
      texture.generateMipmaps = false
      textures.set(i, texture)
    }).catch(error => { pending.delete(i); throw error }))
    return pending.get(i)
  })])
}

export function filmGrainFrame(type: number, seconds: number) {
  const texture = textures.get(type)
  if (!texture || !offsets) return
  const frame = Math.max(0, Math.floor(seconds * 60 + 1e-6)) % (offsets.length / 2)
  return { texture, x: offsets[frame * 2], y: offsets[frame * 2 + 1] }
}
