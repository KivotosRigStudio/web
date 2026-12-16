import type { GLTFLoaderPlugin, GLTFParser } from 'three/addons/loaders/GLTFLoader.js'
import bakedMaps from '../data/storyFaceMaps.json' with { type: 'json' }

const maps: Readonly<Record<string, string>> = bakedMaps

// A glTF color map has one sampler. The JP EyesMouth surface uses a second
// texture for the mouth quadrant. Keep the eyes and brows on their own maps.
export function storyFaceMaps(parser: GLTFParser): GLTFLoaderPlugin {
  return {
    name: 'StudioStoryFaceMaps',
    beforeRoot() {
      const gltf = parser.json
      for (const material of gltf.materials ?? []) {
        const id = material.extras?.jpMaterial
        const file = Array.isArray(id) && id.length === 2 && maps[id.join(':')]
        if (!file) continue

        const surface = material.pbrMetallicRoughness
        const original = surface.baseColorTexture
        const sampler = original && gltf.textures[original.index].sampler
        const uri = new URL((import.meta.env?.BASE_URL ?? './') + 'story-faces/' + file, document.baseURI).href
        gltf.images ??= []
        gltf.textures ??= []
        const source = gltf.images.push({ uri }) - 1
        const index = gltf.textures.push({ source, sampler }) - 1
        surface.baseColorTexture = { ...original, index }
        if (material.alphaMode !== 'BLEND') material.alphaMode = 'MASK'
      }
      return null
    },
  }
}
