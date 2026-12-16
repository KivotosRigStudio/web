// FXT1 stores flags, original byte count, and view count as little-endian u32s.
// Each view word stores (backward predictor distance << 2) | (component count - 1).
// The native directory follows unchanged. Every prediction stays inside this chunk.
export function restoreExGeometryTransport(input: Uint8Array): Uint8Array {
  if (input[0] !== 0x46 || input[1] !== 0x58 || input[2] !== 0x54 || input[3] !== 0x31) return input
  const invalid = () => new Error('Invalid EX geometry transport')
  if (input.length < 16) throw invalid()
  const header = new DataView(input.buffer, input.byteOffset, input.byteLength)
  const flags = header.getUint32(4, true)
  const size = header.getUint32(8, true)
  const count = header.getUint32(12, true)
  const base = 16 + 4 * count
  if (flags < 1 || flags > 3 || size !== input.length - base || size < 4 || size % 4) throw invalid()
  const native = input.subarray(base)
  const head = 4 + header.getUint32(base, true)
  if (head > size || head % 4) throw invalid()
  const { views } = JSON.parse(new TextDecoder().decode(native.subarray(4, head)))
  if (!Array.isArray(views) || views.length !== count) throw invalid()

  const result = new Uint8Array(native)
  const words = new Uint32Array(result.buffer)
  let next = 0
  for (let i = 0; i < count; i++) {
    const view = views[i]
    if (!Array.isArray(view) || view.length !== 3) throw invalid()
    const [offset, length, width] = view
    const code = header.getUint32(16 + 4 * i, true)
    const stride = 4 * ((code & 3) + 1)
    const back = code >>> 2
    const start = head + offset
    if (offset !== next || !Number.isInteger(length) || length < 0 || length % stride ||
        !Number.isInteger(width) || width < 1 || width > 4 || start + length > size) throw invalid()
    next += length
    if (flags & 1) {
      // In the wire layout, the nth byte of each vertex is contiguous in memory.
      let src = start
      for (let lane = 0; lane < stride; lane++) {
        for (let dest = start + lane; dest < start + length; dest += stride) result[dest] = native[src++]
      }
    }
    if (back) {
      if (!(flags & 2) || back > i || views[i - back][1] !== length) throw invalid()
      const previous = (head + views[i - back][0]) / 4
      const target = start / 4
      for (let j = 0; j < length / 4; j++) words[target + j] ^= words[previous + j]
    }
  }
  if (head + next !== size) throw invalid()
  return result
}
