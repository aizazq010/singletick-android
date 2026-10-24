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
