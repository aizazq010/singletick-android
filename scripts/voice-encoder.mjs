// PCM -> Ogg/Opus voice note, built with libopus (opusscript) and our own Ogg muxer, because
// Android's built-in recorder produced files WhatsApp could not play. Mono, 48 kHz, 20 ms frames,
// VOIP profile: the same shape as WhatsApp's own push-to-talk notes.
const RATE = 48000
const FRAME = 960 // 20 ms at 48 kHz
const PRE_SKIP = 312 // libopus encoder lookahead at 48 kHz
const MAX_SECONDS = 600

let crcTable = null
function crc32(bytes) { // Ogg CRC: polynomial 0x04C11DB7, not reflected, initial 0
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
      let r = i << 24
      for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04C11DB7) : (r << 1)
      crcTable[i] = r >>> 0
    }
  }
  let crc = 0
  for (let i = 0; i < bytes.length; i++) crc = ((crc << 8) ^ crcTable[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0
  return crc >>> 0
}

function oggPage({ serial, seq, flags, granule, packets }) {
  const segs = []
  for (const p of packets) {
    let n = p.length
    while (n >= 255) { segs.push(255); n -= 255 }
    segs.push(n) // a packet that is an exact multiple of 255 ends with a 0 lacing value
  }
  if (segs.length > 255) throw new RangeError('OggPageTooLarge')
  const body = Buffer.concat(packets)
  const header = Buffer.alloc(27 + segs.length)
  header.write('OggS', 0, 'latin1')
  header[4] = 0
  header[5] = flags
  header.writeBigUInt64LE(BigInt(granule), 6)
  header.writeUInt32LE(serial, 14)
  header.writeUInt32LE(seq, 18)
  header.writeUInt32LE(0, 22)
  header[26] = segs.length
  Buffer.from(segs).copy(header, 27)
  const page = Buffer.concat([header, body])
  page.writeUInt32LE(crc32(page), 22)
  return page
}

export function opusHead() {
  const b = Buffer.alloc(19)
  b.write('OpusHead', 0, 'latin1')
  b[8] = 1; b[9] = 1 // version, mono
  b.writeUInt16LE(PRE_SKIP, 10)
  b.writeUInt32LE(RATE, 12)
  b.writeInt16LE(0, 16); b[18] = 0
  return b
}
function opusTags() {
  const vendor = Buffer.from('SingleTick')
  const b = Buffer.alloc(8 + 4 + vendor.length + 4)
  b.write('OpusTags', 0, 'latin1')
  b.writeUInt32LE(vendor.length, 8); vendor.copy(b, 12)
  b.writeUInt32LE(0, 12 + vendor.length)
  return b
}

/**
 * @param {Buffer} pcm signed 16-bit little-endian mono PCM at 48 kHz
 * @param {{ OpusScript: any }} deps the opusscript class (injected so tests can supply it)
 * @returns {{ ogg: Buffer, seconds: number }}
 */
export function encodeOggOpus(pcm, { OpusScript }) {
  if (!Buffer.isBuffer(pcm) || pcm.length < FRAME * 2) throw new RangeError('PcmTooShort')
  const samples = Math.floor(pcm.length / 2)
  if (samples > RATE * MAX_SECONDS) throw new RangeError('PcmTooLong')
  const enc = new OpusScript(RATE, 1, OpusScript.Application.VOIP)
  try {
    enc.setBitrate(32000)
    const frames = Math.ceil(samples / FRAME)
    const serial = (Date.now() ^ (samples * 2654435761)) >>> 0
    const pages = [
      oggPage({ serial, seq: 0, flags: 0x02, granule: 0, packets: [opusHead()] }),
      oggPage({ serial, seq: 1, flags: 0x00, granule: 0, packets: [opusTags()] })
    ]
    let seq = 2
    let batch = []
    const flush = (last, endSample) => {
      if (!batch.length) return
      pages.push(oggPage({ serial, seq: seq++, flags: last ? 0x04 : 0x00, granule: endSample + PRE_SKIP, packets: batch }))
      batch = []
    }
    for (let f = 0; f < frames; f++) {
      const frame = Buffer.alloc(FRAME * 2) // zero-padded final frame
      pcm.copy(frame, 0, f * FRAME * 2, Math.min(pcm.length - (pcm.length % 2), (f + 1) * FRAME * 2))
      batch.push(Buffer.from(enc.encode(frame, FRAME)))
      const last = f === frames - 1
      if (batch.length === 50 || last) flush(last, last ? samples : (f + 1) * FRAME)
    }
    return { ogg: Buffer.concat(pages), seconds: Math.max(1, Math.round(samples / RATE)) }
  } finally { try { enc.delete() } catch { } }
}

export async function loadOpusScript() {
  const mod = await import('opusscript')
  return mod.default || mod
}
