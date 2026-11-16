// SingleTick V8.22 — self-healing link (adds heartbeat reports in every state and
// hint-aware fast retry). V8.21 — persistent link: transient closes retry forever with capped
// backoff (never a terminal lifetime cap), startup waits for the network, and
// CPU-suspend gaps are measured with a wall-vs-monotonic clock comparison.
// Start only when a user taps Start pairing in the Android app.
// Do not print numbers, codes, auth keys, chats, messages, or JIDs.
import makeWASocket, {
  useMultiFileAuthState, Browsers, DisconnectReason, fetchLatestWaWebVersion, downloadMediaMessage
} from '@whiskeysockets/baileys'
import pino from 'pino'
import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync, existsSync, appendFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeStartConfig, applyCredentialUpdate, hasPairedIdentity, shouldRetryRegistration, transientRecoveryDelayMs, recoveryStreakAfterClose, RECOVERY_BACKOFF_MS, delayAfterNetworkHint, safeReason } from './link-policy.mjs'
import { validatedWebVersion, readableWebVersion } from './wa-web-version.mjs'
import { startQrDisplay } from './qr-display.mjs'
import { createSafePairingTrace } from './safe-pairing-trace.mjs'
import { createMessageService } from './message-service.mjs'
import { startApiServer } from './api-server.mjs'
import https from 'node:https'
import { createRuntimeHealthTracker, safeAndroidPowerSnapshot } from './runtime-health.mjs'

const root = process.cwd()
const reportFile = join(root, 'connection-report.json')
const configFile = join(root, 'connection-config.json')
const stopFile = join(root, 'stop-request')
const networkHintFile = join(root, 'network-hint')
const autostartFile = join(root, 'autostart')
const authFolder = join(root, 'auth_info')
const androidHealthFile = join(root, 'android-health.json')
const createdAt = Date.now()
let milestone = 'initializing'
let qrSeen = false
let registrationSeen = false
let pairingRequested = false
let selectedVersion = 'not_selected'
let pairingMode = 'unknown'
let qrDisplay = null
let qrDisplayUrl = ''
let traceCounter = null
let currentPhase = 'initializing'
const runtimeHealth = createRuntimeHealthTracker()
let lastReportAt = 0
function androidPowerSnapshot() {
  try {
    return safeAndroidPowerSnapshot(JSON.parse(readFileSync(androidHealthFile, 'utf8')))
  } catch {
    return safeAndroidPowerSnapshot(null)
  }
}

function report(phase, fields = {}) {
  currentPhase = phase
  const allowed = new Set(['pairingCode', 'closeCode', 'reason', 'attempt'])
  const safe = {
    schema: 8, version: '8.22', phase, updatedAt: new Date().toISOString(),
    elapsedSeconds: Math.max(0, Math.round((Date.now() - createdAt) / 1000)),
    milestone, qrSeen, pairingRequested, sessionRegistered: registrationSeen,
    sessionConnected, everConnected, connectionOpenCount, lastConnectedSeconds,
    automaticReconnectCount, automaticRecoverySuccessCount, consecutiveRecoveryFailures, lastDisconnectStatus,
    recentEvents,
    newLoginSeen, credentialUpdateCount, credentialSaveFailed,
    pairedCredentialsOnDisk, post515ReconnectAttempted,
    lastTimeoutSource, lastInboundAgeAtDisconnectSeconds,
    lastPingSentAgeAtDisconnectSeconds,
    lastAndroidScreenAtDisconnect, lastAndroidWakeLockAtDisconnect,
    lastAndroidSampleAgeAtDisconnectSeconds,
    waWebVersion: selectedVersion, engineVersion: '7.0.0-rc14', pairingMode,
    ...runtimeHealth.snapshot(),
    ...androidPowerSnapshot(),
    ...(traceCounter ? traceCounter.snapshot() : {}),
    ...(qrDisplay ? qrDisplay.snapshot() : {})
  }
  for (const [name, value] of Object.entries(fields)) {
    if (allowed.has(name) && (typeof value === 'string' || typeof value === 'number')) safe[name] = value
  }
  if (qrDisplayUrl) safe.pcQrUrl = qrDisplayUrl // Sensitive; excluded from shareable diagnostics.
  const temp = reportFile + '.tmp'
  writeFileSync(temp, JSON.stringify(safe, null, 2) + '\n', { mode: 0o600 })
  renameSync(temp, reportFile)
  lastReportAt = Date.now()
}
function errorName(err) {
  const name = err?.name || 'Error'
  return /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(name) ? name : 'Error'
}
mkdirSync(root, {recursive:true})
let socket = null
// A stray exception/rejection anywhere (storage, media, HTTP) must not take the whole engine
// down. Record only the error class and the first frame (never the message: it may hold user data).
function recordEngineError(kind, err) {
  try {
    const frame = String(err?.stack || '').split('\n').find(l => /\bat\b/.test(l))?.trim().replace(/\(?(?:file:\/\/)?[^()\s]*\//g, '(') || ''
    const file = join(root, 'engine-errors.jsonl')
    try { if (statSync(file).size > 16384) writeFileSync(file, '') } catch {}
    appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), kind, name: errorName(err), at: frame.slice(0, 160) }) + '\n')
    pushEvent(kind + '_' + errorName(err))
  } catch {}
}
const errorTimes = []
function onEngineError(kind, err) {
  recordEngineError(kind, err)
  const now = Date.now()
  errorTimes.push(now)
  while (errorTimes.length && now - errorTimes[0] > 60000) errorTimes.shift()
  // An error storm means the engine is in a bad state: exit and let Android restart it clean.
  if (errorTimes.length > 20) process.exit(1)
}
process.on('uncaughtException', err => onEngineError('uncaught', err))
process.on('unhandledRejection', err => onEngineError('rejection', err))
let messageService = null
let apiServer = null
// Message/HOLD layer is best-effort: it must never affect the connection.
async function startMessageLayer() {
  try {
    messageService = createMessageService({
      dir: root,
      getSocket: () => (milestone === 'connected' ? socket : null),
      // Android posts a notification for each line (app-private file; Java tracks its own offset).
      encodeVoice: async pcm => {
        const { encodeOggOpus, loadOpusScript } = await import('./voice-encoder.mjs')
        return encodeOggOpus(pcm, { OpusScript: await loadOpusScript() })
      },
      onIncoming: n => {
        const file = join(root, 'notifications.jsonl')
        try { if (existsSync(file) && statSync(file).size > 262144) writeFileSync(file, '') } catch {}
        const base = { j: n.jid, n: n.name, s: n.sender || '', x: String(n.text).slice(0, 200), t: n.t }
        // k: message (default) | call (ring) | callend (stop ringing). ci/cf let Android decline the call.
        const line = n.call?.phase === 'ring' ? { ...base, k: 'call', ci: n.call.id, cf: n.call.from, v: n.call.video ? 1 : 0 }
          : n.call?.phase === 'end' ? { ...base, k: 'callend', ci: n.call.id } : base
        appendFileSync(file, JSON.stringify(line) + '\n')
      },
      downloadMedia: msg => downloadMediaMessage(msg, 'buffer', {}),
      fetchBuffer: url => new Promise((resolve, reject) => {
        if (!/^https:\/\//.test(url)) return reject(new Error('bad_url'))
        https.get(url, { timeout: 15000 }, res => {
          if (res.statusCode !== 200) { res.resume(); return reject(new Error('http')) }
          const parts = []; let n = 0
          res.on('data', c => { n += c.length; if (n > 2097152) { res.destroy(); reject(new Error('big')) } else parts.push(c) })
          res.on('end', () => resolve(Buffer.concat(parts)))
          res.on('error', reject)
        }).on('error', reject).on('timeout', function () { this.destroy(new Error('timeout')) })
      })
    })
    apiServer = await startApiServer({
      dir: root, service: messageService,
      getStatus: () => ({ connected: milestone === 'connected', phase: milestone })
    })
    pushEvent('message_layer_up')
  } catch { pushEvent('message_layer_failed'); messageService = null }
}
let stopRequested = false
let pairedCode = ''
let startedPairing = false
let registered = false
let pairingPhone = ''
let saveCreds = null
let ended = false
let sessionConnected = false
let everConnected = false
let connectionOpenCount = 0
let lastConnectedSeconds = 0
let currentConnectionOpenedAt = 0
let automaticReconnectCount = 0
let automaticRecoverySuccessCount = 0
let lastDisconnectStatus = -1
let newLoginSeen = false
let credentialUpdateCount = 0
let credentialSaveFailed = false
let pairedCredentialsOnDisk = false
let post515ReconnectAttempted = false
let credentialWrites = Promise.resolve()
let lastTimeoutSource = 'none'
let lastInboundAgeAtDisconnectSeconds = -1
let lastPingSentAgeAtDisconnectSeconds = -1
let lastAndroidScreenAtDisconnect = 'unknown'
let lastAndroidWakeLockAtDisconnect = 'unknown'
let lastAndroidSampleAgeAtDisconnectSeconds = -1
let consecutiveRecoveryFailures = 0
let wakeBackoff = null
let lastNetworkHintAt = 0
// Bounded, privacy-safe ring of recent lifecycle events: "<elapsed s>:<name>".
const recentEvents = []
function pushEvent(name) {
  const safeName = String(name).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40)
  recentEvents.push(`${Math.max(0, Math.round((Date.now() - createdAt) / 1000))}:${safeName}`)
  while (recentEvents.length > 12) recentEvents.shift()
}
// Interruptible backoff. A network-available hint from Android ends it early.
function waitBackoff(ms) {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms)
    function done() { clearTimeout(timer); if (wakeBackoff === done) wakeBackoff = null; resolve() }
    wakeBackoff = done
  })
}

// A long scheduling pause can cause Baileys' keepalive watchdog to fire. The
// monotonic heartbeat distinguishes event-loop stalls from server silence.
const heartbeatTimer = setInterval(() => {
  if (ended || stopRequested) return
  const suspendMs = runtimeHealth.tick()
  if (suspendMs > 0) pushEvent(`suspend_gap_${Math.round(suspendMs / 1000)}s`)
  else { const lag = runtimeHealth.snapshot().eventLoopLastLagMs; if (lag >= 5000) pushEvent(`loop_stall_${Math.round(lag / 1000)}s`) }
  // Heartbeat report in EVERY state (V8.21 only did it while connected), so the
  // Android UI can tell a live engine from a dead one by the report's age.
  if (Date.now() - lastReportAt >= 15000) {
    try { report(currentPhase) } catch {}
  }
}, 1000)
heartbeatTimer.unref()

async function finish(phase = 'stopped', fields = {}) {
  if (ended) return
  ended = true
  stopRequested = true
  clearInterval(heartbeatTimer)
  try { traceCounter?.stop() } catch {}
  try { await credentialWrites; if (saveCreds) await saveCreds() } catch { credentialSaveFailed = true }
  try { messageService?.flush() } catch {}
  try { socket?.end(undefined) } catch {}
  try { await qrDisplay?.close() } catch {}
  qrDisplayUrl = ''
  try { unlinkSync(stopFile) } catch {}
  // finish() is only reached for terminal outcomes (stop, 401, unrecoverable).
  // A SIGTERM from the OS is 'interrupted' and keeps autostart so Android may restart us.
  if (phase !== 'interrupted') { try { unlinkSync(autostartFile) } catch {} }
  report(phase, fields)
  // As a diagnostic pilot, exit the dedicated Android :whatsapppilot process.
  // Credentials remain only in the app's private storage.
  setTimeout(() => process.exit(0), 250).unref()
}
const shutdownPoll = setInterval(() => {
  if (existsSync(networkHintFile)) {
    try { unlinkSync(networkHintFile) } catch {}
    lastNetworkHintAt = Date.now()
    if (wakeBackoff) { pushEvent('network_hint_wake'); wakeBackoff() }
  }
  if (existsSync(stopFile) && !stopRequested) {
    stopRequested = true
    finish('stopped').catch(() => process.exit(1))
  }
}, 750)
process.on('SIGTERM', () => { finish('interrupted').catch(() => {}) })

try {
  // Read, then delete the config *before* any validation or network activity.
  // This prevents keeping phone digits on disk after a malformed request.
  let rawConfig
  try { rawConfig = JSON.parse(readFileSync(configFile, 'utf8')) }
  finally { try { unlinkSync(configFile) } catch {} }
  const config = normalizeStartConfig(rawConfig)
  pairingMode = config.mode
  pairingPhone = config.mode === 'link' ? config.phone : ''
  milestone = 'starting'
  report('starting')
  mkdirSync(authFolder, {recursive:true, mode: 0o700})
  let auth = await useMultiFileAuthState(authFolder)
  registered = hasPairedIdentity(auth.state.creds)
  registrationSeen = registered
  pairedCredentialsOnDisk = registered
  if (registered) await startMessageLayer()
  if (config.mode === 'qr' && registered) {
    report('resume_required', {reason:'existing_registered_session'})
    process.exit(2)
  }
  if (config.mode === 'resume' && !registered) {
    report('resume_unavailable', {reason:'no_paired_identity_on_disk'})
    process.exit(2)
  }
  saveCreds = auth.saveCreds
  // The bundled/default WA Web version may be stale. Fail closed rather than
  // presenting a pairing code for a protocol version the server might reject.
  milestone = 'checking_wa_web_version'
  report('checking_wa_web_version')
  // Pairing modes fail closed on an unverified WA Web version. A RESUME of an
  // already-paired session instead waits for the network and retries, because
  // an always-on service must survive starting while offline.
  let waVersion
  for (let attempt = 0; ; attempt += 1) {
    try {
      const versionResponse = await Promise.race([
        fetchLatestWaWebVersion(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('WaWebVersionLookupTimeout')), 12000))
      ])
      if (versionResponse?.isLatest !== true || versionResponse?.error) {
        throw new Error('WaWebVersionLookupUnverified')
      }
      waVersion = validatedWebVersion(versionResponse)
      break
    } catch (error) {
      if (config.mode !== 'resume' || ended || stopRequested) throw error
      pushEvent('version_lookup_retry')
      report('waiting_for_network', { reason: 'wa_web_version_lookup_failed' })
      await waitBackoff(RECOVERY_BACKOFF_MS[Math.min(attempt, RECOVERY_BACKOFF_MS.length - 1)])
      if (ended || stopRequested) throw new Error('StartupStopped')
    }
  }
  selectedVersion = readableWebVersion(waVersion)
  milestone = 'wa_web_version_selected'
  report('wa_web_version_selected')
  if (config.mode === 'qr') {
    milestone = 'starting_local_qr_display'
    report('starting_local_qr_display')
    try {
      qrDisplay = await startQrDisplay()
      qrDisplayUrl = qrDisplay.url
    } catch(error) {
      milestone = 'qr_display_unavailable'
      throw error
    }
  }
  // Trace logs are consumed synchronously in memory. No raw trace lines are
  // stored, logged to Android or included in shareable connection reports.
  traceCounter = createSafePairingTrace(() => {
    if (!ended && !registrationSeen) report(currentPhase)
  })
  // Restore verified credentials, wait the backoff (a network hint may end it
  // early) and open a NEW socket. Setup failures keep retrying with the same
  // capped backoff instead of ending the run.
  async function recoverAfterClose(currentAuth, thisSocket, initialDelayMs) {
    let waitMs = initialDelayMs
    for (;;) {
      try {
        await credentialWrites
        await currentAuth.saveCreds()
        const restored = await useMultiFileAuthState(authFolder)
        pairedCredentialsOnDisk = hasPairedIdentity(restored.state.creds)
        if (!pairedCredentialsOnDisk) {
          await finish('recovery_unavailable', { reason: 'no_paired_identity_on_disk' })
          return
        }
        await waitBackoff(delayAfterNetworkHint(waitMs, Date.now() - lastNetworkHintAt))
        if (ended || stopRequested || socket !== thisSocket) return
        await connectWithStore(restored, true)
        return
      } catch {
        if (ended || stopRequested) return
        consecutiveRecoveryFailures += 1
        pushEvent('recovery_setup_failed')
        waitMs = transientRecoveryDelayMs(428, true, consecutiveRecoveryFailures) ?? 60000
      }
    }
  }
  async function connectWithStore(currentAuth, fromTransientRecovery = false) {
  const thisSocket = makeWASocket({
    version: waVersion,
    auth: currentAuth.state,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    logger: pino({ level: 'trace' }, traceCounter),
    syncFullHistory: false,
    markOnlineOnConnect: false,
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    getMessage: async () => undefined,
    shouldHoldDeliveryReceipt: (jid, participant, id) => {
      try { return messageService ? messageService.shouldHoldDeliveryReceipt(jid, participant, id) : false } catch { return false }
    }
  })
  try { messageService?.attach(thisSocket) } catch {}
  socket = thisSocket
  saveCreds = currentAuth.saveCreds
  milestone = hasPairedIdentity(currentAuth.state.creds) ? 'connecting_saved_session' : 'waiting_for_pairing'
  report(milestone)
  thisSocket.ev.on('creds.update', update => {
    if (ended || socket !== thisSocket) return
    credentialUpdateCount += 1
    try {
      registrationSeen = applyCredentialUpdate(currentAuth.state.creds, update) || registrationSeen
      credentialWrites = credentialWrites.then(() => currentAuth.saveCreds()).catch(() => {
        credentialSaveFailed = true
      })
    } catch { credentialSaveFailed = true }
  })
  thisSocket.ev.on('connection.update', async update => {
    if (ended || stopRequested || socket !== thisSocket) return
    try {
      if (update.isNewLogin) { newLoginSeen = true; milestone = 'pairing_acknowledged'; report('pairing_acknowledged') }
      if (update.qr) qrSeen = true
      if (config.mode === 'qr' && update.qr && !post515ReconnectAttempted) {
        await qrDisplay.updateQr(update.qr)
        milestone = 'qr_available'
        report('qr_ready')
      }
      registrationSeen = registrationSeen || hasPairedIdentity(currentAuth.state.creds)
      if (config.mode === 'link' && !registered && update.qr && !startedPairing) {
        startedPairing = true
        pairingRequested = true
        milestone = 'requesting_pairing_code'
        report('requesting_pairing_code')
        // Server acknowledgement is NOT proof of successful registration.
        const code = await thisSocket.requestPairingCode(pairingPhone)
        if (ended || stopRequested) return
        if (typeof code !== 'string' || !/^[A-Za-z0-9-]{6,24}$/.test(code)) {
          report('failed', { reason: 'invalid_pairing_code_response' })
          await finish('failed', { reason: 'invalid_pairing_code_response' })
          return
        }
        pairedCode = code
        pairingPhone = ''
        milestone = 'pairing_code_ready'
        report('pairing_code_ready', { pairingCode: code })
      }
      if (update.connection === 'open') {
        try { await qrDisplay?.close() } catch {}
        qrDisplayUrl = ''
        pairedCode = ''
        pairingPhone = ''
        registered = true
        registrationSeen = true
        sessionConnected = true
        everConnected = true
        connectionOpenCount += 1
        currentConnectionOpenedAt = Date.now()
        if (fromTransientRecovery) automaticRecoverySuccessCount += 1
        pairedCredentialsOnDisk = hasPairedIdentity(currentAuth.state.creds)
        milestone = 'connected'
        if (!messageService && !apiServer) { await startMessageLayer(); try { messageService?.attach(thisSocket) } catch {} }
        pushEvent('connected')
        try { writeFileSync(autostartFile, '1', { mode: 0o600 }) } catch {}
        report('connected')
      } else if (update.connection === 'close') {
        const closeCode = Number(update.lastDisconnect?.error?.output?.statusCode ?? -1)
        lastDisconnectStatus = closeCode
        sessionConnected = false
        if (closeCode === 408) {
          const message = String(update.lastDisconnect?.error?.message ?? '')
          lastTimeoutSource = message === 'Connection was lost' ?
            'baileys_keepalive_watchdog' : 'other_408'
        } else {
          // Never imply an earlier 408 watchdog caused the current 428 close.
          lastTimeoutSource = 'not_408'
        }
        const lastTrace = traceCounter?.snapshot()
        lastInboundAgeAtDisconnectSeconds = lastTrace?.traceLastInboundAgeSeconds ?? -1
        lastPingSentAgeAtDisconnectSeconds = lastTrace?.traceLastPingSentAgeSeconds ?? -1
        const lastPower = androidPowerSnapshot()
        lastAndroidScreenAtDisconnect = lastPower.androidScreenInteractive
        lastAndroidWakeLockAtDisconnect = lastPower.androidWakeLockHeld
        lastAndroidSampleAgeAtDisconnectSeconds = lastPower.androidSampleAgeSeconds
        let connectedFor = 0
        if (currentConnectionOpenedAt) {
          connectedFor = Math.max(0,Math.round((Date.now() - currentConnectionOpenedAt) / 1000))
          lastConnectedSeconds = connectedFor
          currentConnectionOpenedAt = 0
        }
        pushEvent(`close_${closeCode}_after_${connectedFor}s`)
        // Only an allowlisted, non-sensitive detail about the transport's failure.
        if (closeCode === 401 && !qrSeen) milestone = 'rejected_before_qr'
        if (closeCode === 408 &&
            String(update.lastDisconnect?.error?.message ?? '').includes('QR refs attempts ended')) {
          milestone = 'qr_refs_exhausted'
        }
        if (closeCode === 515 && !post515ReconnectAttempted) {
          // A successful QR pairing normally ends this socket with 515. Wait for
          // the credential event, verify the disk snapshot, then open ONE new
          // socket with those saved credentials. Never reuse the old socket.
          try {
            await credentialWrites
            await currentAuth.saveCreds()
            const restored = await useMultiFileAuthState(authFolder)
            pairedCredentialsOnDisk = hasPairedIdentity(restored.state.creds)
            if (shouldRetryRegistration(closeCode, pairedCredentialsOnDisk, post515ReconnectAttempted)) {
              post515ReconnectAttempted = true
              try { await qrDisplay?.close() } catch {}
              qrDisplayUrl = ''
              milestone = 'reconnecting_after_515'
              report('reconnecting_after_515', { closeCode: 515, reason: 'registration_restart' })
              await connectWithStore(restored)
              return
            }
            await finish('registration_state_unavailable', { closeCode: 515, reason: 'no_paired_identity_on_disk' })
          } catch {
            credentialSaveFailed = true
            await finish('failed', { closeCode: 515, reason: 'credential_save_failed' })
          }
          return
        }
        // Failures are counted per streak; a connection that stayed up long
        // enough starts a new streak. There is no terminal retry cap.
        const streak = recoveryStreakAfterClose(consecutiveRecoveryFailures, connectedFor)
        const recoveryDelay = transientRecoveryDelayMs(
          closeCode, hasPairedIdentity(currentAuth.state.creds), streak
        )
        if (recoveryDelay !== null && !ended && !stopRequested) {
          // Baileys does not auto-reconnect. Reuse verified app-private auth
          // with capped backoff; NEVER request a fresh QR here.
          consecutiveRecoveryFailures = streak + 1
          automaticReconnectCount += 1
          milestone = `recovering_after_${closeCode}`
          report(milestone, {
            closeCode, reason: safeReason(closeCode), attempt: automaticReconnectCount
          })
          await recoverAfterClose(currentAuth, thisSocket, recoveryDelay)
          return
        }
        await finish('disconnected', { closeCode, reason: safeReason(closeCode) })
      }
    } catch (error) {
      await finish('failed', { reason: errorName(error) })
    }
  })
  }
  await connectWithStore(auth)
} catch (error) {
  if (ended || error?.message === 'StartupStopped') {
    // finish() already wrote the final 'stopped' report and schedules the exit.
  } else if (milestone === 'checking_wa_web_version') {
    milestone = 'wa_web_version_lookup_failed'
    report('failed', {reason: 'wa_web_version_lookup_failed'})
  } else {
    report('failed', {reason: errorName(error)})
  }
  clearInterval(shutdownPoll)
  clearInterval(heartbeatTimer)
  process.exitCode = 1
}

