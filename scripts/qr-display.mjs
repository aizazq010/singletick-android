// One-time, user-requested QR preview on a trusted local Wi-Fi network.
// The QR token stays in memory; nothing is logged, uploaded or written to disk.
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomBytes } from 'node:crypto'
import QRCode from 'qrcode'

export function choosePrivateLanIp(interfaces = networkInterfaces()) {
  for (const [name, group] of Object.entries(interfaces)) {
    if (/^(lo|tun|tap|ppp|rmnet|v4-rmnet|pdp|docker|veth)/i.test(name)) continue
    for (const net of group || []) {
      if (!net || net.internal || !['IPv4', 4].includes(net.family)) continue
      const ip = net.address
      if (typeof ip !== 'string' || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) continue
      const octets = ip.split('.').map(Number)
      if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) continue
      const privateAddress = octets[0] === 10 ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168)
      if (privateAddress) return ip
    }
  }
  return null
}

function qrPage(png) {
  const body = png
    ? '<img width="360" height="360" alt="WhatsApp pairing QR" src="data:image/png;base64,' +
        png.toString('base64') + '"><p>Open WhatsApp &rarr; Linked devices &rarr; Link a device and scan this QR.</p>'
    : '<p>Waiting for a live QR challenge from WhatsApp. This page refreshes automatically.</p>'
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta http-equiv="refresh" content="3"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>SingleTick temporary QR</title>' +
    '<style>body{font-family:system-ui;background:#101418;color:#eef1f5;text-align:center;padding:28px}' +
    'img{max-width:90vw;height:auto;background:#fff;padding:16px;border-radius:12px}' +
    'p{color:#b7c6d0}</style></head><body><h2>SingleTick QR test</h2>' +
    body + '<p>Private, one-time LAN pairing display. Do not share this page.</p></body></html>'
}

export async function startQrDisplay({ host = choosePrivateLanIp(), token = randomBytes(12).toString('hex') } = {}) {
  if (!host) {
    const error = new Error('No private LAN address')
    error.name = 'NoPrivateLanAddress'
    throw error
  }
  if (!/^[a-zA-Z0-9_-]{16,64}$/.test(token)) throw new TypeError('InvalidDisplayToken')
  let currentPng = null
  let closed = false
  let pageViews = 0
  let qrRenderCount = 0
  let lastRenderAt = 0
  const server = createServer((request, response) => {
    const path = (request.url || '').split('?')[0]
    if (request.method !== 'GET' || path !== '/' + token) {
      response.writeHead(404, { 'Cache-Control': 'no-store' })
      response.end('Not found')
      return
    }
    pageViews = Math.min(9999, pageViews + 1)
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'"
    })
    response.end(qrPage(currentPng))
  })
  await new Promise((resolve, reject) => {
    const onError = error => reject(error)
    server.once('error', onError)
    server.listen(0, host, () => {
      server.off('error', onError)
      resolve()
    })
  })
  const address = server.address()
  return {
    url: 'http://' + host + ':' + address.port + '/' + token,
    async updateQr(value) {
      if (closed) return
      if (typeof value !== 'string' || value.length < 20 || value.length > 8192)
        throw new TypeError('InvalidQrChallenge')
      const nextPng = await QRCode.toBuffer(value, { type: 'png', margin: 2, width: 360, errorCorrectionLevel: 'L' })
      if (closed) return
      currentPng = nextPng
      qrRenderCount = Math.min(9999, qrRenderCount + 1)
      lastRenderAt = Date.now()
    },
    snapshot() {
      return {
        qrPageViews: pageViews,
        qrRenderCount,
        lastQrAgeSeconds: lastRenderAt ? Math.min(9999, Math.round((Date.now() - lastRenderAt) / 1000)) : -1
      }
    },
    async close() {
      if (closed) return
      closed = true
      currentPng = null
      await new Promise(resolve => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
    }
  }
}
