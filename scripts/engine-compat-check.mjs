// CI-only compatibility check. Performs no socket connection, QR pairing,
// credential creation, messaging or remote network activity.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const expected = process.argv[2]
if (!['6.7.23', '7.0.0-rc14'].includes(expected)) {
  throw new Error('MissingExpectedVersion')
}
const pkg = JSON.parse(readFileSync('node_modules/@whiskeysockets/baileys/package.json', 'utf8'))
assert.equal(pkg.version, expected, 'UnexpectedBaileysVersion')
const engine = await import('@whiskeysockets/baileys')
assert.equal(typeof (engine.default || engine.makeWASocket), 'function')
assert.equal(typeof engine.useMultiFileAuthState, 'function')
assert.equal(typeof engine.fetchLatestWaWebVersion, 'function')
assert.equal(typeof engine.Browsers?.ubuntu, 'function')
assert.ok(engine.DisconnectReason)
const {default: pino} = await import('pino')
assert.equal(typeof pino, 'function')
// This validates module/API availability only. No live WhatsApp conclusion.
console.log(JSON.stringify({
  mode: 'offline_import_comparison',
  version: pkg.version,
  socketExport: true,
  webVersionLookupExport: true,
  browserFactoryExport: true,
  livePairingTested: false
}))
