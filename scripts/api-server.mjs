// Loopback-only HTTP API + static UI for the in-app WebView. Token-gated.
// Binds 127.0.0.1 only; the token lives in api.json inside the app-private dir.
import http from 'node:http'
import { readFileSync, writeFileSync, existsSync, createReadStream, statSync, mkdirSync, createWriteStream, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const PREFERRED_PORT = 38427
const MAX_BODY = 64 * 1024
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', ogg: 'audio/ogg', mp3: 'audio/mpeg',
  m4a: 'audio/mp4', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel' }

export function startApiServer({ dir, service, getStatus, port: preferredPort = PREFERRED_PORT, uiDir = join(dirname(fileURLToPath(import.meta.url)), 'ui') }) {
  const apiFile = join(dir, 'api.json')
  let token
  try { token = JSON.parse(readFileSync(apiFile, 'utf8')).token } catch { }
  if (typeof token !== 'string' || token.length < 32) token = randomBytes(24).toString('hex')

  const authed = req => {
    const url = new URL(req.url, 'http://x')
    const cookie = /(?:^|;\s*)st=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1]
    const given = req.headers['x-token'] || url.searchParams.get('t') || cookie || ''
    const a = Buffer.from(String(given)), b = Buffer.from(token)
    return a.length === b.length && timingSafeEqual(a, b)
  }
  const send = (res, code, body, type = 'application/json', extra = {}) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra })
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
  }
  const readBody = req => new Promise((resolve, reject) => {
    let size = 0; const parts = []
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('too_big')); req.destroy() } else parts.push(c) })
    req.on('end', () => { try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}) } catch { reject(new Error('bad_json')) } })
    req.on('error', reject)
  })

  // A stream 'error' with no listener is an uncaught exception that would kill the engine
  // (file removed mid-read, client closed the connection, disk error).
  const pipeFile = (stream, res) => {
    stream.on('error', () => { try { res.destroy() } catch { } })
    res.on('error', () => { try { stream.destroy() } catch { } })
    res.on('close', () => { try { stream.destroy() } catch { } })
    stream.pipe(res)
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x')
      if (!authed(req)) return send(res, 401, { error: 'unauthorized' })
      const cookieHdr = { 'set-cookie': `st=${token}; Path=/; HttpOnly; SameSite=Strict` }
      if (req.method === 'GET' && url.pathname === '/') {
        return send(res, 200, readFileSync(join(uiDir, 'index.html')), 'text/html; charset=utf-8',
          { ...cookieHdr, 'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'" })
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        return send(res, 200, { status: getStatus(), counters: service.counters(), masterOn: service.hold.isMasterOn(), chats: service.chats() })
      }
      if (req.method === 'GET' && url.pathname === '/api/chat') {
        const jid = url.searchParams.get('jid') || ''
        if (!service.hasChat(jid)) return send(res, 404, { error: 'no_chat' })
        service.markRead(jid)
        return send(res, 200, service.chat(jid, Number(url.searchParams.get('limit')) || 100))
      }
      if (req.method === 'GET' && url.pathname === '/photo') {
        const file = await service.photo(url.searchParams.get('jid') || '')
        if (!file) return send(res, 404, '', 'text/plain')
        return send(res, 200, readFileSync(file), 'image/jpeg', { 'cache-control': 'private, max-age=3600' })
      }
      if (req.method === 'GET' && url.pathname.startsWith('/media/')) {
        const file = service.mediaPath(url.pathname.slice(7))
        if (!file || !existsSync(file)) return send(res, 404, '', 'text/plain')
        const ext = file.split('.').pop()
        const size = statSync(file).size
        const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
        const type = MIME[ext] || 'application/octet-stream'
        // Inline only safe media types; everything else downloads (blocks script/HTML execution).
        const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff',
          'content-disposition': MIME[ext] && ext !== 'pdf' ? 'inline' : 'attachment' }
        if (range) {
          const start = range[1] ? Number(range[1]) : 0
          const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
          if (start > end || start >= size) return send(res, 416, '', 'text/plain')
          res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 })
          return pipeFile(createReadStream(file, { start, end }), res)
        }
        res.writeHead(200, { ...headers, 'content-length': size })
        return pipeFile(createReadStream(file), res)
      }
      if (req.method === 'POST' && url.pathname === '/api/send-file') {
        // Raw binary body (no multipart). Metadata in custom headers, so a cross-site form cannot call it.
        const jid = String(req.headers['x-jid'] || '')
        if (!service.hasChat(jid)) return send(res, 400, { error: 'bad_request' })
        const declared = Number(req.headers['content-length'] || 0)
        if (!declared || declared > service.MAX_UPLOAD) return send(res, 413, { error: 'file_size' })
        mkdirSync(join(dir, 'uploads'), { recursive: true })
        const tmp = join(dir, 'uploads', randomBytes(8).toString('hex'))
        let size = 0
        await new Promise((resolve, reject) => {
          const out = createWriteStream(tmp)
          req.on('data', c => { size += c.length; if (size > service.MAX_UPLOAD) { req.destroy(); out.destroy(); reject(new Error('file_size')) } })
          req.pipe(out); out.on('finish', resolve); out.on('error', reject); req.on('error', reject)
        }).catch(e => { try { unlinkSync(tmp) } catch { } throw e })
        const dec = v => { try { return decodeURIComponent(String(v || '')) } catch { return '' } }
        if (req.headers['x-voice'] === '1' && String(req.headers['content-type']).startsWith('audio/pcm')) {
          return send(res, 200, await service.sendVoicePcm(jid, tmp))
        }
        return send(res, 200, await service.sendFile(jid, tmp, {
          mime: req.headers['content-type'], name: dec(req.headers['x-filename']), caption: dec(req.headers['x-caption']), voice: req.headers['x-voice'] === '1' }))
      }
      if (req.method === 'POST') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(res, 415, { error: 'json_only' })
        const body = await readBody(req)
        switch (url.pathname) {
          case '/api/master': service.setMaster(!!body.on); return send(res, 200, { masterOn: service.hold.isMasterOn() })
          case '/api/mode':
            if (!service.hasChat(body.jid) || (body.mode !== 'hold' && body.mode !== 'normal')) return send(res, 400, { error: 'bad_request' })
            service.setMode(body.jid, body.mode); return send(res, 200, { ok: true })
          case '/api/release':
            if (!service.hasChat(body.jid)) return send(res, 400, { error: 'bad_request' })
            return send(res, 200, await service.release(body.jid))
          case '/api/reply':
            if (!service.hasChat(body.jid)) return send(res, 400, { error: 'bad_request' })
            return send(res, 200, await service.reply(body.jid, body.text))
          case '/api/block':
            if (!service.hasChat(body.jid)) return send(res, 400, { error: 'bad_request' })
            return send(res, 200, await service.setBlocked(body.jid, !!body.blocked))
          case '/api/call-reject': await service.rejectCall(body.id, body.from); return send(res, 200, { ok: true })
          case '/api/command': return send(res, 200, { output: await service.runCommand(String(body.text || '')) })
          default: return send(res, 404, { error: 'not_found' })
        }
      }
      send(res, 404, { error: 'not_found' })
    } catch (e) {
      const known = ['not_connected', 'empty', 'too_big', 'bad_json', 'file_size', 'voice_unavailable', 'bad_request', 'block_failed'].includes(e?.message)
      send(res, known ? 409 : 500, { error: known ? e.message : 'internal' })
    }
  })

  server.on('clientError', (_err, socket) => { try { socket.destroy() } catch { } })
  return new Promise(resolve => {
    const listen = port => server.listen(port, '127.0.0.1')
    server.once('error', () => { server.removeAllListeners('listening'); server.once('listening', done); server.listen(0, '127.0.0.1') })
    function done() {
      const port = server.address().port
      writeFileSync(apiFile, JSON.stringify({ port, token, startedAt: Date.now() }))
      resolve({ port, token, close: () => new Promise(r => server.close(() => r())) })
    }
    server.once('listening', done)
    listen(preferredPort)
  })
}
