import { loadExImage } from '../services/exAssetLoading'
import {
  ClampToEdgeWrapping, ImageLoader, LinearFilter, LinearMipmapLinearFilter, LinearMipmapNearestFilter,
  MirroredRepeatWrapping, NearestFilter, NearestMipmapNearestFilter, NoColorSpace, RepeatWrapping,
  SRGBColorSpace, type Texture,
} from 'three'

export interface UnityTextureSampler {
  srgb?: boolean
  wrapU: number
  wrapV: number
  filter: number
  mipCount?: number
  mipFiles?: string[]
  aniso?: number
}

const wrapping = [RepeatWrapping, ClampToEdgeWrapping, MirroredRepeatWrapping, ClampToEdgeWrapping]

export async function applyUnitySampler(texture: Texture, source: UnityTextureSampler, base: string, signal?: AbortSignal) {
  texture.wrapS = wrapping[source.wrapU] ?? ClampToEdgeWrapping
  texture.wrapT = wrapping[source.wrapV] ?? ClampToEdgeWrapping
  texture.colorSpace = source.srgb ? SRGBColorSpace : NoColorSpace
  const hasMips = (source.mipCount ?? 1) > 1
  texture.magFilter = source.filter === 0 ? NearestFilter : LinearFilter
  texture.minFilter = hasMips
    ? [NearestMipmapNearestFilter, LinearMipmapNearestFilter, LinearMipmapLinearFilter][source.filter] ?? LinearMipmapLinearFilter
    : texture.magFilter
  texture.anisotropy = Math.max(1, source.aniso ?? 1)
  if (source.mipFiles?.length) {
    const loader = new ImageLoader()
    const levels = await Promise.all(source.mipFiles.map(file => loadExImage(loader, base + file, signal)))
    // WebGLTextures uploads ordinary 2D mip levels as TexImageSource, including images.
    texture.mipmaps = [texture.image, ...levels] as Texture['mipmaps']
  }
  texture.generateMipmaps = hasMips && !source.mipFiles?.length
  texture.needsUpdate = true
}
