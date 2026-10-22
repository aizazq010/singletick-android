// Privacy-preserving connection timeline: no WhatsApp account, phone, code, message, JID or URL.
const names = new Set([
  'start', 'auth_loaded', 'socket_started', 'connecting', 'qr_seen',
  'pairing_requested', 'pairing_code_issued', 'connection_open', 'connection_closed',
  'local_error'
])
export function createTimeoutTracker(clock = () => Date.now()) {
  const started = clock()
  let stage = 'start'
  let updates = 0
  let registeredAtStart = false
  let sawQr = false
  let requestedCode = false
  let issuedCode = false
  let connectedOnce = false
  return {
    registered(value) { registeredAtStart = value === true },
    event(name) {
      if (!names.has(name)) throw new TypeError('Unknown diagnostic milestone')
      stage = name
      if (name === 'qr_seen') sawQr = true
      if (name === 'pairing_requested') requestedCode = true
      if (name === 'pairing_code_issued') issuedCode = true
      if (name === 'connection_open') connectedOnce = true
    },
    update() { updates = Math.min(updates + 1, 10000) },
    snapshot() {
      return {
        lastStage: stage,
        elapsedSeconds: Math.max(0, Math.floor((clock() - started) / 1000)),
        connectionUpdates: updates,
        registeredAtStart,
        sawQr,
        requestedCode,
        issuedCode,
        connectedOnce
      }
    }
  }
}
