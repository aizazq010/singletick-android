// SingleTick v8.10 pairing-only policy — pure, testable, no network access.
export function normalizeStartConfig(value) {
  if (!value || typeof value !== 'object') throw new TypeError('InvalidConfig')
  if (value.mode === 'resume') return { mode: 'resume' }
  if (value.mode === 'qr') return { mode: 'qr' }
  if (value.mode !== 'link' || typeof value.phone !== 'string' ||
      !/^[1-9][0-9]{7,14}$/.test(value.phone)) throw new TypeError('InvalidPhoneOrMode')
  return { mode: 'link', phone: value.phone }
}
export function needsRegistrationRestart(code, credentialsRegistered) {
  return code === 515 && credentialsRegistered === true
}
export function safeReason(code) {
  if (code === 401) return 'logged_out'
  if (code === 408) return 'connection_timeout'
  if (code === 428) return 'connection_closed'
  if (code === 515) return 'registration_restart'
  if (code === 500) return 'server_error_or_bad_session'
  if (code === 440) return 'connection_replaced'
  if (code === 403) return 'forbidden'
  if (code === 411) return 'multidevice_mismatch'
  return 'connection_closed'
}

export function applyCredentialUpdate(target, update) {
  if (!target || typeof target !== 'object' || Array.isArray(target) ||
      !update || typeof update !== 'object' || Array.isArray(update)) {
    throw new TypeError('InvalidCredentialUpdate')
  }
  // Baileys emits a partial/full auth update. The store's saved creds object
  // must reflect it before saveCreds() serializes that object.
  Object.assign(target, update)
  return hasPairedIdentity(target)
}
export function shouldRetryRegistration(code, storedRegistered, attempted) {
  return code === 515 && storedRegistered === true && attempted === false
}

export function hasPairedIdentity(creds) {
  // Baileys 7.0.0-rc14 logs in based on creds.me, while its QR pairing update
  // supplies me/account/signalIdentities but does NOT set registered=true.
  return Boolean(creds?.me?.id && creds?.account &&
    Array.isArray(creds.signalIdentities) && creds.signalIdentities.length > 0)
}

// V8.21: transient closes never end the run for a paired identity. A lifetime
// cap (V8.20: 3) turned ordinary mobile-network blips into a terminal failure.
// Instead retries are rate-limited by increasing backoff (capped at 60 s) and the
// streak resets once a connection has stayed open long enough to be "stable".
// V8.29: the old rule "500 is permanent" ended a healthy 50-minute connection on a single
// server-side 500 and left the engine off for 26 h (field evidence, Nov 20). Now:
//   permanent  (never retried): 401 logged out, 403 forbidden, 411 multidevice mismatch;
//   515        handled by its own path;
//   uncertain  (500, 440, anything unknown): retried with a slow backoff, but only while
//              the streak is short. A connection that stays open for STABLE_CONNECTION_SECONDS
//              resets the streak, so a lone 500 after a long session always recovers, while a
//              genuinely corrupt session (500 at every start) stops after MAX_UNCERTAIN_STREAK.
// -1 = close without a status (e.g. local socket end), treated as transient.
export const RECOVERY_BACKOFF_MS = Object.freeze([2000, 5000, 10000, 30000, 60000])
export const STABLE_CONNECTION_SECONDS = 300
const TRANSIENT_CLOSE_CODES = new Set([408, 428, 503, -1])
export function isTransientClose(closeCode) {
  return TRANSIENT_CLOSE_CODES.has(closeCode)
}
// How many consecutive failures count against this close. A connection that
// stayed open for STABLE_CONNECTION_SECONDS starts a fresh streak.
export function recoveryStreakAfterClose(consecutiveFailures, connectedSeconds) {
  if (!Number.isInteger(consecutiveFailures) || consecutiveFailures < 0) return 0
  if (Number.isFinite(connectedSeconds) && connectedSeconds >= STABLE_CONNECTION_SECONDS) return 0
  return consecutiveFailures
}
// Android's network-available hint can arrive before DNS/routing is usable, so
// the first attempt after it may fail instantly (V8.21 evidence: 06:16:51 failed,
// next attempt waited the full 60 s). For 2 minutes after a hint, cap the wait.
export const NETWORK_HINT_WINDOW_MS = 120000
export const NETWORK_HINT_RETRY_MS = 5000
export function delayAfterNetworkHint(delayMs, msSinceHint) {
  if (!Number.isFinite(delayMs) || delayMs < 0) return RECOVERY_BACKOFF_MS[0]
  if (Number.isFinite(msSinceHint) && msSinceHint >= 0 && msSinceHint < NETWORK_HINT_WINDOW_MS) {
    return Math.min(delayMs, NETWORK_HINT_RETRY_MS)
  }
  return delayMs
}
export const PERMANENT_CLOSE_CODES = new Set([401, 403, 411])
export const MAX_UNCERTAIN_STREAK = 6
export function isUncertainClose(closeCode) {
  return !TRANSIENT_CLOSE_CODES.has(closeCode) && !PERMANENT_CLOSE_CODES.has(closeCode) && closeCode !== 515
}
export function transientRecoveryDelayMs(closeCode, pairedIdentitySaved, consecutiveFailures) {
  if (pairedIdentitySaved !== true || !Number.isInteger(consecutiveFailures) || consecutiveFailures < 0) return null
  if (isTransientClose(closeCode)) {
    return RECOVERY_BACKOFF_MS[Math.min(consecutiveFailures, RECOVERY_BACKOFF_MS.length - 1)]
  }
  if (!isUncertainClose(closeCode) || !Number.isInteger(closeCode)) return null
  if (consecutiveFailures >= MAX_UNCERTAIN_STREAK) return null
  // Skip the 2 s step: an unexplained server close deserves a breather.
  return RECOVERY_BACKOFF_MS[Math.min(consecutiveFailures + 1, RECOVERY_BACKOFF_MS.length - 1)]
}
