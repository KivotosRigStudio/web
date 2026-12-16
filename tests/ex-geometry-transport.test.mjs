import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { BufferGeometry } from 'three'
import { NativeExGeometry } from '../src/engine/NativeExGeometry.ts'
import { restoreExGeometryTransport } from '../src/engine/ExGeometryTransport.ts'

const views = [[0, 12, 1], [12, 36, 1], [48, 24, 3], [72, 36, 3], [108, 24, 2]]
const frames = [[[0, 0, 0, 1, 4, 2]], [[0, 0, 0, 3, 4, 4]]]
const json = JSON.stringify({views, frames})
const directory = Buffer.alloc(4 + Math.ceil(json.length / 4) * 4, 0x20)
directory.writeUInt32LE(directory.length - 4)
directory.write(json, 4)
const words = (values) => {
  const out = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => out.writeUInt32LE(v, i * 4))
  return out
}
const body = words([
  0, 1, 2,
  0, 0x80000000, 0x7fc00027, 0x3f800000, 0x40000000, 0xbf400000, 0, 0x3e000000, 0x3f000000,
  0, 0x3f800000, 0x80000000, 0x3e800000, 0x3f400000, 0x3f000000,
  0, 1, 0x7fc00042, 0x3f808000, 0x40000000, 0xbf400000, 0, 0x3e004100, 0x3f000000,
  0, 0x3f800000, 0x80000005, 0x3e800000, 0x3f400000, 0x3f000000,
])
const original = Buffer.concat([directory, body])

// Independently encoded by tools/pack_ex_transport.py. Two aliased widths in
// the native directory differ from their actual POSITION and TEXCOORD widths.
const vectors = [
  [1, 'AAECAAAAAAAAAAAAAAAAAAAAAIAAAD8AAAAAAAAAAAAAgEA+JwAAAAAAwEAAf78/AAAAAAAAAABAAIA/AAAAAAAAgIAAPz4/AAAAAIAAAIAAAD8AAQAAAABBAAAAAEA+QgAAAAAAwEAAf78/AAUAAAAAAABAAIA/AAAAAAAAgIAAPz4/'],
  [2, 'AAAAAAEAAAACAAAAAAAAAAAAAIAnAMB/AACAPwAAAEAAAEC/AAAAAAAAAD4AAAA/AAAAAAAAgD8AAACAAACAPgAAQD8AAAA/AAAAAAEAAIBlAAAAAIAAAAAAAAAAAAAAAAAAAABBAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAA'],
  [3, 'AAECAAAAAAAAAAAAAAAAAAAAAIAAAD8AAAAAAAAAAAAAgEA+JwAAAAAAwEAAf78/AAAAAAAAAABAAIA/AAAAAAAAgIAAPz4/AAAAAIAAAAAAAAAAAQAAAABBAAAAgAAAZQAAAAAAAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
]
function packet(flags, encoded) {
  const codes = flags & 2 ? [0, 2, 1, 10, 9] : [0, 2, 1, 2, 1]
  return Buffer.concat([Buffer.from('FXT1'), words([flags, original.length, views.length, ...codes]),
    directory, Buffer.from(encoded, 'base64')])
}

function frameBytes(model, frame, geometry) {
  model.apply(frame, [geometry], [{ vertices: 3, indices: 3 }])
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  assert.equal(position.itemSize, 3)
  assert.equal(uv.itemSize, 2)
  return Buffer.concat([geometry.index, position, uv].map(attribute => Buffer.from(attribute.array.buffer)))
}

test('FXT1 restores the original byte stream in all three published modes', () => {
  assert.equal(restoreExGeometryTransport(original), original)
  for (const [flags, encoded] of vectors) {
    const input = packet(flags, encoded)
    const saved = Buffer.from(input)
    assert.deepEqual(Buffer.from(restoreExGeometryTransport(input)), original)
    assert.deepEqual(input, saved)
  }
})

test('published and legacy geometry give the same buffers on direct decode, response, and backward seek', async () => {
  const reference = NativeExGeometry.decode(original)
  const expected = [0, 1].map(index => frameBytes(reference, index, new BufferGeometry()))
  for (const input of [original, ...vectors.map(([flags, encoded]) => packet(flags, encoded))]) {
    const gzip = gzipSync(input)
    for (const model of [NativeExGeometry.decode(gzip),
      await NativeExGeometry.fromResponse(new Response(gzip)), await NativeExGeometry.fromResponse(new Response(input))]) {
      const geometry = new BufferGeometry()
      for (const frame of [0, 1, 0]) assert.deepEqual(frameBytes(model, frame, geometry), expected[frame])
    }
  }
})

test('tagged input with an invalid mode, predictor, size, or view table is rejected', () => {
  const input = packet(...vectors[2])
  for (const [offset, bad] of [[4, 0], [4, 4], [8, 4], [12, 7], [16, 4], [16 + 3 * 4, 14]]) {
    const copy = Buffer.from(input)
    copy.writeUInt32LE(bad, offset)
    assert.throws(() => restoreExGeometryTransport(copy), /Invalid EX geometry transport/)
  }
  assert.throws(() => restoreExGeometryTransport(input.subarray(0, 8)), /Invalid EX geometry transport/)
  assert.throws(() => restoreExGeometryTransport(input.subarray(0, -1)), /Invalid EX geometry transport/)
})
