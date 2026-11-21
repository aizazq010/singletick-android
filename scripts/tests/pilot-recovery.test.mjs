// Runs the REAL whatsapp-link-pilot.mjs against a scripted fake Baileys socket.
// Regression for V8.20: the 4th transient close ended the run with
// `recovery_exhausted`. V8.21 must keep recovering and must still stop on 401.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..')
const PILOT_FILES = ['whatsapp-link-pilot.mjs', 'link-policy.mjs', 'wa-web-version.mjs',
  'qr-display.mjs', 'safe-pairing-trace.mjs', 'runtime-health.mjs', 'hold-engine.mjs', 'message-service.mjs', 'api-server.mjs', 'voice-encoder.mjs']

function stubPackage(root, name, source) {
  const dir = join(root, 'node_modules', ...name.split('/'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '0.0.0', type: 'module', main: 'index.js' }))
  writeFileSync(join(dir, 'index.js'), source)
}

function makeWorkdir() {
  const root = mkdtempSync(join(tmpdir(), 'singletick-pilot-'))
  for (const file of PILOT_FILES) copyFileSync(join(scripts, file), join(root, file))
  mkdirSync(join(root, 'ui'), { recursive: true })
  copyFileSync(join(scripts, 'ui', 'index.html'), join(root, 'ui', 'index.html'))
  stubPackage(root, 'pino', 'export default function pino() { return {} }')
  stubPackage(root, 'qrcode', 'export default { toDataURL: async () => "data:," }')
  stubPackage(root, '@whiskeysockets/baileys', `
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
const closesBeforeStable = Number(process.env.FAKE_CLOSES || 0)
const closeCode = Number(process.env.FAKE_CODE || 428)
let created = 0
export default function makeWASocket() {
  created += 1
  appendFileSync(join(process.cwd(), 'sockets.log'), 'socket\\n')
  const handlers = {}
  const ev = { on: (name, fn) => { handlers[name] = fn } }
  const emit = update => handlers['connection.update']?.(update)
  if (process.env.FAKE_NEVER_OPEN) return { ev, end() {}, requestPairingCode: async () => 'ABCD-EFGH' }
  setTimeout(() => emit({ connection: 'open' }), 20)
  if (created <= closesBeforeStable) {
    setTimeout(() => emit({ connection: 'close',
      lastDisconnect: { error: { message: 'fake', output: { statusCode: closeCode } } } }), 80)
  }
  return { ev, end() {}, requestPairingCode: async () => 'ABCD-EFGH' }
}
export async function useMultiFileAuthState() {
  return { state: { creds: { me: { id: 'test@s.whatsapp.net' }, account: { a: 1 }, signalIdentities: [{ a: 1 }] } },
    saveCreds: async () => {} }
}
export const Browsers = { ubuntu: () => ['Ubuntu', 'Chrome', '1'] }
export const DisconnectReason = {}
export async function downloadMediaMessage() { return Buffer.from('x') }
export async function fetchLatestWaWebVersion() { return { isLatest: true, version: [2, 3000, 1] } }
`)
  writeFileSync(join(root, 'connection-config.json'), '{"mode":"resume"}\n')
  return root
}

function readReport(root) {
  try { return JSON.parse(readFileSync(join(root, 'connection-report.json'), 'utf8')) } catch { return null }
}
function socketCount(root) {
  try { return readFileSync(join(root, 'sockets.log'), 'utf8').split('\n').filter(Boolean).length } catch { return 0 }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(predicate, timeoutMs, root) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    // A network hint ends the (otherwise 2-60 s) backoff immediately.
    if (root) writeFileSync(join(root, 'network-hint'), '1')
    await sleep(150)
  }
  return predicate()
}
function runPilot(root, env) {
  const child = spawn(process.execPath, ['whatsapp-link-pilot.mjs'], {
    cwd: root, env: { ...process.env, ...env }, stdio: 'ignore'
  })
  const exited = new Promise(resolve => child.on('exit', code => resolve(code)))
  return { child, exited }
}

test('six consecutive 428 closes never end the run; a stable socket follows', async () => {
  const root = makeWorkdir()
  const { child, exited } = runPilot(root, { FAKE_CLOSES: '6', FAKE_CODE: '428' })
  try {
    const ok = await until(() => socketCount(root) >= 7 && readReport(root)?.phase === 'connected', 40000, root)
    const report = readReport(root)
    assert.ok(ok, `did not recover: phase=${report?.phase} sockets=${socketCount(root)}`)
    assert.notEqual(report.phase, 'recovery_exhausted')
    assert.ok(report.automaticReconnectCount >= 6, 'six retries expected')
    assert.ok(report.automaticRecoverySuccessCount >= 6)
    assert.ok(report.consecutiveRecoveryFailures >= 1)
    assert.ok(Array.isArray(report.recentEvents) && report.recentEvents.length <= 12)
    assert.ok(existsSync(join(root, 'autostart')), 'autostart flag written once paired and connected')
    // Voluntary stop still works and clears autostart.
    writeFileSync(join(root, 'stop-request'), '1')
    assert.equal(await exited, 0)
    assert.equal(readReport(root).phase, 'stopped')
    assert.equal(existsSync(join(root, 'autostart')), false)
  } finally {
    child.kill('SIGKILL')
    rmSync(root, { recursive: true, force: true })
  }
})

test('401 logged-out is terminal: no retry, no QR, autostart not left behind', async () => {
  const root = makeWorkdir()
  const { child, exited } = runPilot(root, { FAKE_CLOSES: '1', FAKE_CODE: '401' })
  try {
    assert.equal(await Promise.race([exited, sleep(20000).then(() => 'timeout')]), 0)
    const report = readReport(root)
    assert.equal(report.phase, 'disconnected')
    assert.equal(report.closeCode, 401)
    assert.equal(socketCount(root), 1)
    assert.equal(existsSync(join(root, 'autostart')), false, 'revoked session must not auto-restart')
  } finally {
    child.kill('SIGKILL')
    rmSync(root, { recursive: true, force: true })
  }
})

test('the report keeps refreshing while NOT connected, so a dead engine is distinguishable', async () => {
  const root = makeWorkdir()
  const { child } = runPilot(root, { FAKE_NEVER_OPEN: '1' })
  try {
    assert.ok(await until(() => readReport(root) !== null, 10000), 'first report')
    const first = readReport(root)
    assert.notEqual(first.phase, 'connected')
    // The heartbeat rewrites the report every 15 s in every state.
    const refreshed = await until(() => readReport(root)?.updatedAt !== first.updatedAt, 25000)
    assert.ok(refreshed, 'updatedAt must advance while connecting/disconnected')
  } finally {
    child.kill('SIGKILL')
    rmSync(root, { recursive: true, force: true })
  }
})

test('a server-side 500 is recovered from (regression: it killed the engine for 26 h)', async () => {
  const root = makeWorkdir()
  const { child, exited } = runPilot(root, { FAKE_CLOSES: '3', FAKE_CODE: '500' })
  try {
    const ok = await until(() => socketCount(root) >= 4 && readReport(root)?.phase === 'connected', 40000, root)
    const report = readReport(root)
    assert.ok(ok, `did not recover from 500: phase=${report?.phase} sockets=${socketCount(root)}`)
    assert.equal(report.lastDisconnectStatus, 500)
    assert.ok(existsSync(join(root, 'autostart')), 'autostart must survive a 500')
    writeFileSync(join(root, 'stop-request'), '1')
    assert.equal(await exited, 0)
  } finally { child.kill('SIGKILL'); rmSync(root, { recursive: true, force: true }) }
})

test('a session that fails with 500 on every start gives up after the streak limit', async () => {
  const root = makeWorkdir()
  const { child, exited } = runPilot(root, { FAKE_CLOSES: '99', FAKE_CODE: '500' })
  try {
    // Network hints (as Android sends) shorten each backoff to 5 s so the streak plays out quickly.
    assert.ok(await until(() => readReport(root)?.phase === 'disconnected', 80000, root), 'never gave up')
    assert.equal(await Promise.race([exited, sleep(10000).then(() => 'timeout')]), 0)
    const report = readReport(root)
    assert.equal(report.phase, 'disconnected')
    assert.equal(report.closeCode, 500)
    assert.equal(socketCount(root), 7) // first attempt + 6 retries
    assert.equal(existsSync(join(root, 'autostart')), false)
  } finally { child.kill('SIGKILL'); rmSync(root, { recursive: true, force: true }) }
})
