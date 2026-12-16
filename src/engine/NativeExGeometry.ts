import { fetchExAsset } from '../services/exAssetLoading'
import { BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, Uint32BufferAttribute } from 'three'
import { gunzipSync } from 'fflate'
import { restoreExGeometryTransport } from './ExGeometryTransport'

export interface NativeTrack {
  layer?:number
  cinematicActor?: 'primary' | 'copy'
  shadowCasting?: number
  name: string
  material: string
  sort: number
  order: number
  vertices: number
  indices: number
}

interface Directory {
  views: [number, number, number][]
  frames: number[][][]
}

const semantics = [
  'in_POSITION0',
  'in_NORMAL0',
  'in_TANGENT0',
  'in_COLOR0',
  'in_TEXCOORD0',
  'in_TEXCOORD1',
  'in_TEXCOORD2',
  'in_TEXCOORD3',
]

// Keep authored buffers separate from UV attributes that point at the same stream.
const authoredBuffers = new WeakMap<BufferGeometry, Float32BufferAttribute[]>()

/** The Unity exporter stores each distinct vertex stream once. Frame selection is absolute. */
export class NativeExGeometry {
  private clockwiseViews = new Map<number, Uint32Array>()

  private constructor(
    private directory: Directory,
    private blob: Uint8Array,
    private offset: number,
  ) {}

  static async fromResponse(response: Response) {
    const buffer = await response.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    if (bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
      const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
      return NativeExGeometry.decode(new Uint8Array(await new Response(stream).arrayBuffer()))
    }
    return NativeExGeometry.decode(bytes)
  }

  static decode(compressed: Uint8Array) {
    const payload = compressed[0] === 0x1f && compressed[1] === 0x8b ? gunzipSync(compressed) : compressed
    const bytes = restoreExGeometryTransport(payload)
    const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
    const end = 4 + length
    if (end > bytes.length || end % 4) throw new Error('Invalid EX geometry directory')
    const directory: Directory = JSON.parse(new TextDecoder().decode(bytes.subarray(4, end)))
    for (const [offset, size, width] of directory.views) {
      if (
        offset < 0 ||
        offset % 4 ||
        size < 0 ||
        size % 4 ||
        width < 1 ||
        width > 4 ||
        end + offset + size > bytes.length
      )
        throw new Error('Invalid EX vertex stream')
    }
    return new NativeExGeometry(directory, bytes, bytes.byteOffset + end)
  }

  apply(frame: number, geometries: BufferGeometry[], tracks: NativeTrack[]) {
    for (const geometry of geometries) geometry.setDrawRange(0, 0)
    const draws = this.directory.frames[Math.min(Math.max(0, frame), this.directory.frames.length - 1)]
    for (const [id, index, ...streams] of draws) {
      const geometry = geometries[id],
        track = tracks[id]
      const [offset, bytes] = this.directory.views[index]
      const indices = new Uint32Array(this.blob.buffer, this.offset + offset, bytes / 4)
      if (!geometry.index) {
        geometry.setIndex(
          new Uint32BufferAttribute(new Uint32Array(track.indices), 1).setUsage(DynamicDrawUsage),
        )
      }
      if (geometry.userData.unityClockwise) {
        let converted = this.clockwiseViews.get(index)
        if (!converted) {
          if (indices.length % 3) throw Error('Incomplete Unity triangle list')
          converted = indices.slice()
          for (let i = 0; i < indices.length; i += 3) {
            converted[i + 1] = indices[i + 2]
            converted[i + 2] = indices[i + 1]
          }
          this.clockwiseViews.set(index, converted)
        }
        geometry.index!.array.set(converted)
      } else {
        geometry.index!.array.set(indices)
      }
      geometry.index!.clearUpdateRanges()
      geometry.index!.addUpdateRange(0, indices.length)
      geometry.index!.needsUpdate = true
      geometry.setDrawRange(0, indices.length)
      // A Unity mesh has one position per vertex. Older packs can share equal
      // bytes across UVs and colors with different component counts.
      const vertexCount = this.directory.views[streams[1]][1] / 12
      let buffers = authoredBuffers.get(geometry)
      if (!buffers) {
        buffers = []
        authoredBuffers.set(geometry, buffers)
      }
      let present = 0
      for (let j = 0; j < streams.length; j += 2) {
        const semantic = streams[j]
        present |= 1 << semantic
        const name = semantics[semantic]
        const [from, size] = this.directory.views[streams[j + 1]]
        const width = size / (4 * vertexCount)
        if (!Number.isInteger(width) || width < 1 || width > 4 || vertexCount > track.vertices)
          throw new Error('Invalid EX mesh attribute')
        let attribute = buffers[semantic]
        if (!attribute || attribute.itemSize !== width) {
          attribute = new Float32BufferAttribute(
            new Float32Array(track.vertices * width),
            width,
          ).setUsage(DynamicDrawUsage)
          buffers[semantic] = attribute
        }
        if (geometry.getAttribute(name) !== attribute) {
          geometry.setAttribute(name, attribute)
          if (name === 'in_POSITION0') geometry.setAttribute('position', attribute)
          if (name === 'in_COLOR0') geometry.setAttribute('color', attribute)
          if (name === 'in_NORMAL0') geometry.setAttribute('normal', attribute)
          if (name === 'in_TEXCOORD0') geometry.setAttribute('uv', attribute)
        }
        attribute.array.set(new Float32Array(this.blob.buffer, this.offset + from, size / 4))
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, size / 4)
        attribute.needsUpdate = true
      }
      // Unity binds a missing TEXCOORD to the closest preceding UV set. This applies
      // both to MeshRenderer and to Shuriken even when BakeMesh stores only UV0.
      let previousUV: Float32BufferAttribute | undefined
      for (let i = 4; i < semantics.length; i++) {
        if (present & (1 << i)) previousUV = buffers[i]
        else if (previousUV) geometry.setAttribute(semantics[i], previousUV)
        else if (geometry.hasAttribute(semantics[i])) geometry.deleteAttribute(semantics[i])
      }
      for (const [index, alias] of [[1, 'normal'], [3, 'color'], [4, 'uv']] as const) {
        if (!(present & (1 << index)) && geometry.hasAttribute(alias)) {
          geometry.deleteAttribute(alias)
          geometry.deleteAttribute(semantics[index])
        }
      }
    }
  }
}

export interface NativeChunk {
  file: string
  start: number
  end: number
}

// Published releases partition the flat Unity manifest by the chunk's content hash.
export function nativeGeometryPath(file: string, published = !!import.meta.env?.VITE_JP_ASSET_BASE) {
  const hash = published && /^[^/]+-([0-9a-f]{2})[0-9a-f]*\.fx\.gz$/i.exec(file)
  return hash ? 'chunks/' + hash[1].toLowerCase() + '/' + file : file
}

/** Keep the current and next sections resident when seeking through a long cut-in. */
export class NativeExStream {
  private ready = new Map<number, NativeExGeometry>()
  private requests = new Map<number, Promise<void>>()
  private retryAt = new Map<number, number>()
  private focus = 0
  constructor(
    private chunks: NativeChunk[],
    private base: string,
  ) {}

  private section(frame: number) {
    const i = this.chunks.findIndex((chunk) => frame < chunk.end)
    return i < 0 ? this.chunks.length - 1 : i
  }

  private load(i: number) {
    if (this.ready.has(i)) return Promise.resolve()
    const pending = this.requests.get(i)
    if (pending) return pending
    const request = fetchExAsset(this.base + nativeGeometryPath(this.chunks[i].file))
      .then(async (response) => {
        if (!response.ok) throw new Error('effectLoadFailed')
        const geometry = await NativeExGeometry.fromResponse(response)
        this.retryAt.delete(i)
        this.ready.set(i, geometry)
        for (const n of this.ready.keys())
          if (n < this.focus - 1 || n > this.focus + 3) this.ready.delete(n)
      })
      .finally(() => this.requests.delete(i))
    this.requests.set(i, request)
    return request
  }

  private preview(i: number) {
    if (this.ready.has(i) || this.requests.has(i) || Date.now() < (this.retryAt.get(i) ?? 0)) return
    void this.load(i).catch(() => this.retryAt.set(i, Date.now() + 2000))
  }

  async prepare(frame: number) {
    const i = this.section(frame)
    this.focus = i
    await this.load(i)
  }

  apply(frame: number, geometries: BufferGeometry[], tracks: NativeTrack[]) {
    const i = this.section(frame)
    const chunk = this.chunks[i]
    this.focus = i
    const geom = this.ready.get(i)
    if (!geom) {
      this.preview(i)
      return false
    }
    geom.apply(frame - chunk.start, geometries, tracks)
    for (let next = i + 1; next <= i + 3 && next < this.chunks.length; next++) {
      if (this.chunks[next].start - frame > 60) break
      this.preview(next)
    }
    return true
  }
}
