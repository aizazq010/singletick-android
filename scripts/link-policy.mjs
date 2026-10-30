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

// 408 (keepalive/connection timeout) and 428 (socket closed) can both be
// transient after a previously paired device has saved credentials. Never
// retry 401 (logged out), 515 (registration restart), or an unknown close.
export const MAX_TRANSIENT_RECOVERIES = 3
export function transientRecoveryDelayMs(closeCode, pairedIdentitySaved, retriesAlreadyMade) {
  if ((closeCode !== 408 && closeCode !== 428) || pairedIdentitySaved !== true ||
      !Number.isInteger(retriesAlreadyMade) || retriesAlreadyMade < 0 ||
      retriesAlreadyMade >= MAX_TRANSIENT_RECOVERIES) return null
  return [2000, 5000, 10000][retriesAlreadyMade]
}

