// SingleTick V8.10 — experimental phone-only WhatsApp linking.
// Start only when a user taps Start pairing in the Android app.
// Do not print numbers, codes, auth keys, chats, messages, or JIDs.
import makeWASocket, {
  useMultiFileAuthState, Browsers, DisconnectReason
} from '@whiskeysockets/baileys'
import pino from 'pino'
import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeStartConfig, needsRegistrationRestart, safeReason } from './link-policy.mjs'
import { createTimeoutTracker } from './timeout-diagnostics.mjs'

const root = process.cwd()
const reportFile = join(root, 'connection-report.json')
const configFile = join(root, 'connection-config.json')
const stopFile = join(root, 'stop-request')
const authFolder = join(root, 'auth_info')
const tracker = createTimeoutTracker()

function report(phase, fields = {}) {
  const allowed = new Set(['pairingCode', 'closeCode', 'reason', 'errorClass'])
  const safe = { schema: 2, version: '8.10.1', phase, updatedAt: new Date().toISOString(), ...tracker.snapshot() }
  for (const [name, value] of Object.entries(fields)) {
    if (allowed.has(name) && (typeof value === 'string' || typeof value === 'number')) safe[name] = value
  }
  const temp = reportFile + '.tmp'
  writeFileSync(temp, JSON.stringify(safe, null, 2) + '\n', { mode: 0o600 })
  renameSync(temp, reportFile)
}
function errorName(err) {
  const name = err?.name || 'Error'
  return /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(name) ? name : 'Error'
}
mkdirSync(root, {recursive:true})
let socket = null
let stopRequested = false
let pairedCode = ''
let startedPairing = false
let registered = false
let pairingPhone = ''
let saveCreds = null
let ended = false

async function finish(phase = 'stopped', fields = {}) {
  if (ended) return
  ended = true
  stopRequested = true
  try { if (saveCreds) await saveCreds() } catch {}
  try { socket?.end(undefined) } catch {}
  try { unlinkSync(stopFile) } catch {}
  report(phase, fields)
  // As a diagnostic pilot, exit the dedicated Android :whatsapppilot process.
  // Credentials remain only in the app's private storage.
  setTimeout(() => process.exit(0), 250).unref()
}
const shutdownPoll = setInterval(() => {
  if (existsSync(stopFile) && !stopRequested) {
    stopRequested = true
    finish('stopped').catch(() => process.exit(1))
  }
}, 750)
process.on('SIGTERM', () => { finish('stopped').catch(() => {}) })

try {
  // Read, then delete the config *before* any validation or network activity.
  // This prevents keeping phone digits on disk after a malformed request.
  let rawConfig
  try { rawConfig = JSON.parse(readFileSync(configFile, 'utf8')) }
  finally { try { unlinkSync(configFile) } catch {} }
  const config = normalizeStartConfig(rawConfig)
  pairingPhone = config.mode === 'link' ? config.phone : ''
  tracker.event('start')
  report('starting')
  mkdirSync(authFolder, {recursive:true, mode: 0o700})
  const auth = await useMultiFileAuthState(authFolder)
  registered = !!auth.state.creds.registered
  tracker.registered(registered)
  tracker.event('auth_loaded')
  if (config.mode === 'resume' && !registered) {
    report('resume_unavailable', {reason:'no_registered_session'})
    process.exit(2)
  }
  saveCreds = auth.saveCreds
  tracker.event('socket_started')
  socket = makeWASocket({
    auth: auth.state,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    logger: pino({ level: 'silent' }),
    syncFullHistory: false,
    markOnlineOnConnect: false,
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    getMessage: async () => undefined
  })
  report(registered ? 'connecting_saved_session' : 'waiting_for_pairing')
  socket.ev.on('creds.update', auth.saveCreds)
  socket.ev.on('connection.update', async update => {
    if (ended || stopRequested) return
    try {
      tracker.update()
      if (update.connection === 'connecting') tracker.event('connecting')
      if (update.qr) tracker.event('qr_seen')
      if (config.mode === 'link' && !registered && update.qr && !startedPairing) {
        startedPairing = true
        tracker.event('pairing_requested')
        report('requesting_pairing_code')
        // Server acknowledgement is NOT proof of successful registration.
        const code = await socket.requestPairingCode(pairingPhone)
        if (ended || stopRequested) return
        if (typeof code !== 'string' || !/^[A-Za-z0-9-]{6,24}$/.test(code)) {
          report('failed', { reason: 'invalid_pairing_code_response' })
          await finish('failed', { reason: 'invalid_pairing_code_response' })
          return
        }
        tracker.event('pairing_code_issued')
        pairedCode = code
        pairingPhone = ''
        report('pairing_code_ready', { pairingCode: code })
      }
      if (update.connection === 'open') {
        tracker.event('connection_open')
        pairedCode = ''
        pairingPhone = ''
        registered = true
        report('connected')
      } else if (update.connection === 'close') {
        tracker.event('connection_closed')
        const closeCode = Number(update.lastDisconnect?.error?.output?.statusCode ?? -1)
        const errorClass = errorName(update.lastDisconnect?.error)
        if (needsRegistrationRestart(closeCode, !!auth.state.creds.registered || registered)) {
          // Registration restart must be handled by a controlled new process,
          // not overlapping sockets in this diagnostic prototype.
          await finish('restart_required', { closeCode: 515, reason: 'registration_restart', errorClass })
          return
        }
        await finish('disconnected', { closeCode, reason: safeReason(closeCode), errorClass })
      }
    } catch (error) {
      tracker.event('local_error')
      await finish('failed', { reason: errorName(error) })
    }
  })
} catch (error) {
  tracker.event('local_error')
  report('failed', {reason: errorName(error)})
  clearInterval(shutdownPoll)
  process.exitCode = 1
}
