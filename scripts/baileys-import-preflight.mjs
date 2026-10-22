// Offline dependency-import test. Never logs into WhatsApp, sends traffic, or handles credentials.
import assert from 'node:assert/strict'
import { createHash, randomBytes, webcrypto } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'

const result = {
  schema: 1,
  goal: 'offline-baileys-import',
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
result.ok = result.checks.every(x => x.ok)
writeFileSync('baileys-import-report.json', JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
if (!result.ok) process.exitCode = 1
console.log('Offline Baileys dependency preflight: ' + (result.ok ? 'PASS' : 'FAIL'))
for (const step of result.checks)
  console.log(step.name + ': ' + (step.ok ? 'PASS' : 'FAIL ' + step.error))
