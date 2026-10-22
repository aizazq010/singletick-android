// Offline dependency-import test. Never logs into WhatsApp, sends traffic, or handles credentials.
import assert from 'node:assert/strict'
import { createHash, randomBytes, webcrypto } from 'node:crypto'
import { writeFileSync, readFileSync, renameSync, unlinkSync, statSync } from 'node:fs'
import { once } from 'node:events'
import WebSocket, { WebSocketServer } from 'ws'
import { Readable } from 'node:stream'

const result = {
  schema: 1,
  goal: 'offline-engine-transport',
  environment: { node: process.versions.node, platform: process.platform, arch: process.arch },
  checks: [],
  ok: false
}
const check = async (name, task) => {
  try {
    await task()
    result.checks.push({ name, ok: true })
  } catch (error) {
    result.checks.push({ name, ok: false, error: error?.name || 'Error' })
    process.exitCode = 1
  }
}
await check('core-crypto', () => {
  assert.equal(createHash('sha256').update(randomBytes(32)).digest().length, 32)
})
await check('webcrypto-aes-gcm', async () => {
  const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  const iv = randomBytes(12)
  const text = new Uint8Array([11, 22, 33])
  const ciphertext = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text)
  const plaintext = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext)
  assert.deepEqual(Array.from(new Uint8Array(plaintext)), Array.from(text))
})
await check('stream', async () => {
  const buffers = []
  for await (const chunk of Readable.from([Buffer.from('hi')])) buffers.push(chunk)
  assert.equal(Buffer.concat(buffers).toString(), 'hi')
})
await check('pino-import', async () => {
  const { default: pino } = await import('pino')
  assert.equal(typeof pino, 'function')
})
await check('baileys-import', async () => {
  const mod = await import('@whiskeysockets/baileys')
  assert.equal(typeof (mod.default || mod.makeWASocket), 'function')
  assert.equal(typeof mod.useMultiFileAuthState, 'function')
  assert.ok(mod.DisconnectReason)
  assert.ok(mod.proto)
})

const deadline = (promise, ms = 5000) => Promise.race([
  promise, new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('OfflineProbeTimeout')), ms)
    timer.unref?.()
  })
])
await check('private-storage-roundtrip', () => {
  // Only random test bytes. Never read or create WhatsApp auth state.
  const tempfile = 'offline-private-storage.tmp'
  const finalfile = 'offline-private-storage.test'
  const bytes = randomBytes(48)
  try {
    writeFileSync(tempfile, bytes, { mode: 0o600 })
    renameSync(tempfile, finalfile)
    assert.deepEqual(readFileSync(finalfile), bytes)
    assert.equal(statSync(finalfile).mode & 0o077, 0, 'Storage must not be group/world accessible')
  } finally {
    for (const file of [tempfile, finalfile]) {
      try { unlinkSync(file) } catch (e) { if (e?.code !== 'ENOENT') throw e }
    }
  }
})
await check('websocket-loopback-echo', async () => {
  // This socket is restricted to the local device; there is no WhatsApp connection.
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  let client
  try {
    await deadline(once(server, 'listening'))
    server.on('connection', peer => {
      peer.on('message', chunk => peer.send(chunk))
    })
    client = new WebSocket('ws://127.0.0.1:' + server.address().port)
    await deadline(once(client, 'open'))
    const echo = deadline(new Promise((resolve, reject) => {
      client.once('message', message => resolve(message.toString('utf8')))
      client.once('error', reject)
    }))
    client.send('single-tick-offline-echo')
    assert.equal(await echo, 'single-tick-offline-echo')
    const pong = deadline(new Promise((resolve, reject) => {
      client.once('pong', () => resolve(true))
      client.once('error', reject)
    }))
    client.ping('offline')
    assert.equal(await pong, true)
    const close = deadline(once(client, 'close'))
    client.close()
    await close
  } finally {
    if (client) client.terminate()
    await deadline(new Promise(resolve => server.close(resolve)))
  }
})
await check('event-loop-heartbeat', async () => {
  // Short scheduling check, not a background-connection reliability test.
  let ticks = 0
  await deadline(new Promise(resolve => {
    const clock = setInterval(() => {
      if (++ticks >= 4) {
        clearInterval(clock)
        resolve()
      }
    }, 75)
  }))
  assert.equal(ticks, 4)
})

result.ok = result.checks.every(x => x.ok)
writeFileSync('baileys-import-report.json', JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
if (!result.ok) process.exitCode = 1
console.log('Offline Android messaging-engine transport probe: ' + (result.ok ? 'PASS' : 'FAIL'))
for (const step of result.checks)
  console.log(step.name + ': ' + (step.ok ? 'PASS' : 'FAIL ' + step.error))
