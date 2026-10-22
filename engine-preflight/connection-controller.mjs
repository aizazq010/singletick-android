// SingleTick V8.9 connection foundation.
// Research client only. Nothing connects until start({phone}) is called by the user-facing controller.
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'

export function normalizePhone(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{7,14}$/.test(value)) {
    throw new TypeError('Phone must be an international number without + or spaces')
  }
  return value
}
export function publicState(input) {
  return {
    schema: 1,
    status: input.status,
    connected: input.status === 'connected',
    paired: !!input.paired,
    lastDisconnectCode: input.lastDisconnectCode ?? null,
    pairingCodeAvailable: Boolean(input.pairingCode),
    // Never return pairing codes, credentials, keys, phone, or contact data in diagnostics.
  }
}
export class ConnectionController {
  constructor({root, socketFactory, authFactory, clock = () => Date.now()}) {
    if (!root || typeof socketFactory !== 'function' || typeof authFactory !== 'function') throw Error('Missing engine dependency')
    this.root = root
    this.socketFactory = socketFactory
    this.authFactory = authFactory
    this.clock = clock
    this.status = 'idle'
    this.paired = false
    this.pairingCode = null
    this.lastDisconnectCode = null
    this.socket = null
    this.started = false
    this.generation = 0
  }
  diagnostics() { return publicState(this) }
  async start({ phone, consent }) {
    normalizePhone(phone)
    if (consent !== true) throw Error('Explicit pairing consent required')
    if (this.started) throw Error('Connection already active')
    this.started = true
    this.status = 'connecting'
    const generation = ++this.generation
    try {
      await fs.mkdir(this.root, {recursive: true, mode: 0o700})
      // Sensitive auth never leaves app-private data; no GitHub/email export.
      const authRoot = path.join(this.root, 'auth_info')
      await fs.mkdir(authRoot, {recursive:true, mode: 0o700})
      const {state, saveCreds} = await this.authFactory(authRoot)
      this.paired = Boolean(state.creds?.registered)
      const socket = await this.socketFactory({auth: state, printQRInTerminal:false, markOnlineOnConnect:false})
      this.socket = socket
      socket.ev.on('creds.update', saveCreds)
      socket.ev.on('connection.update', event => {
        if (generation !== this.generation) return
        if (event.connection === 'open') {
          this.status = 'connected'
          this.paired = true
          this.pairingCode = null
        } else if (event.connection === 'close') {
          const code = Number(event.lastDisconnect?.error?.output?.statusCode)
          this.lastDisconnectCode = Number.isInteger(code) ? code : null
          this.status = 'disconnected'
          this.pairingCode = null
          // Never auto-reconnect during uncertain registration. Safe explicit start only.
          this.started = false
        }
      })
      if (!this.paired) {
        this.status = 'awaiting-pairing'
        const code = await socket.requestPairingCode(phone)
        if (generation !== this.generation) return
        if (typeof code !== 'string' || !/^[A-Za-z0-9-]{6,20}$/.test(code)) throw Error('Invalid pairing response')
        this.pairingCode = code
      }
      return this.diagnostics()
    } catch (error) {
      this.status = 'error'
      this.started = false
      this.pairingCode = null
      throw new Error('Engine start failed: ' + (error?.name || 'Error'))
    }
  }
  consumePairingCode() {
    // Pairing code is intentionally not included in diagnostics, and is single-read.
    const code = this.pairingCode
    this.pairingCode = null
    return code
  }
  stop() {
    ++this.generation
    this.started = false
    this.status = 'stopped'
    this.pairingCode = null
    const sock = this.socket
    this.socket = null
    // Close the underlying WebSocket, but don't log out/revoke WhatsApp credentials.
    try { sock?.ws?.close() } catch {}
    return this.diagnostics()
  }
}

// Imported dynamically so running tests cannot accidentally start a real WhatsApp socket.
export async function createRealController(root) {
  const baileys = await import('@whiskeysockets/baileys')
  return new ConnectionController({
    root,
    authFactory: baileys.useMultiFileAuthState,
    socketFactory: async options => (baileys.default || baileys.makeWASocket)(options)
  })
}
