import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { encodeOggOpus, opusHead } from '../voice-encoder.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const opusPath = join(here, '..', '..', 'engine-preflight', 'node_modules', 'opusscript', 'index.js')
const haveOpus = existsSync(opusPath)

function tone(seconds) {
  const n = Math.round(48000 * seconds), pcm = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(i / 15)), i * 2)
  return pcm
}
// Parse Ogg pages: verify capture pattern, CRC, sequence, header packets, EOS and granule.
function pages(buf) {
  const out = []
  for (let o = 0; o < buf.length;) {
    assert.equal(buf.toString('latin1', o, o + 4), 'OggS')
    const segs = buf[o + 26]; const table = [...buf.subarray(o + 27, o + 27 + segs)]
    const bodyLen = table.reduce((a, b) => a + b, 0), len = 27 + segs + bodyLen
    const page = Buffer.from(buf.subarray(o, o + len)); const crc = page.readUInt32LE(22); page.writeUInt32LE(0, 22)
    out.push({ flags: buf[o + 5], granule: Number(buf.readBigUInt64LE(o + 6)), seq: buf.readUInt32LE(o + 18), crc, page, body: buf.subarray(o + 27 + segs, o + len) })
    o += len
  }
  return out
}

test('OpusHead is the 19-byte mono 48 kHz header', () => {
  const h = opusHead()
  assert.equal(h.length, 19); assert.equal(h.toString('latin1', 0, 8), 'OpusHead')
  assert.deepEqual([h[8], h[9], h.readUInt32LE(12)], [1, 1, 48000])
})

test('rejects empty/too-short PCM', () => {
  assert.throws(() => encodeOggOpus(Buffer.alloc(10), { OpusScript: class {} }), /PcmTooShort/)
})

test('real encode: valid Ogg structure, EOS, granule matches duration', { skip: !haveOpus && 'opusscript not installed' }, async () => {
  const OpusScript = (await import(pathToFileURL(opusPath).href)).default
  const { ogg, seconds } = encodeOggOpus(tone(3.3), { OpusScript })
  const ps = pages(ogg)
  assert.equal(ps[0].flags, 0x02); assert.equal(ps[1].flags, 0)
  assert.equal(ps[0].body.toString('latin1', 0, 8), 'OpusHead'); assert.equal(ps[1].body.toString('latin1', 0, 8), 'OpusTags')
  assert.equal(ps.at(-1).flags & 0x04, 0x04)
  ps.forEach((p, i) => assert.equal(p.seq, i))
  assert.ok(ps.every(p => { let crc = 0; return p.crc === crcOf(p.page) }), 'every page CRC valid')
  assert.equal(ps.at(-1).granule, Math.round(48000 * 3.3) + 312)
  assert.equal(seconds, 3)
})
function crcOf(bytes) {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04C11DB7) : (r << 1); t[i] = r >>> 0 }
  let c = 0; for (const b of bytes) c = ((c << 8) ^ t[((c >>> 24) ^ b) & 0xff]) >>> 0
  return c >>> 0
}
