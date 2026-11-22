import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { createMessageService, describeMessage } from '../message-service.mjs'
import { startApiServer } from '../api-server.mjs'

const J = '111@s.whatsapp.net', G = '222@g.us'
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'msvc-'))
  const sock = { ev: new EventEmitter(), receipts: [], sent: [], reads: [], failReceipt: false }
  sock.ev.on = sock.ev.on.bind(sock.ev)
  sock.sendReceipt = async (...a) => { if (sock.failReceipt) throw new Error('net'); sock.receipts.push(a) }
  sock.sendMessage = async (jid, c) => { sock.sent.push([jid, c]); return { key: { id: 'out' + sock.sent.length } } }
  sock.readMessages = async k => { sock.reads.push(k) }
  sock.groupMetadata = async () => ({ subject: 'Team' })
  sock.profilePictureUrl = async () => 'https://x/p.jpg'
  const svc = createMessageService({ dir, getSocket: () => sock, downloadMedia: async () => Buffer.from('bytes'), fetchBuffer: async () => Buffer.from('jpg') })
  svc.attach(sock)
  const incoming = (jid, id, message, extra = {}) => ({ key: { remoteJid: jid, id, fromMe: false, ...extra.key }, message, messageTimestamp: 1700000000, pushName: extra.pushName })
  return { dir, sock, svc, incoming }
}
const flushAsync = () => new Promise(r => setTimeout(r, 30))

test('describeMessage: text, link text, media kinds, wrappers, ignored types', () => {
  assert.equal(describeMessage({ conversation: 'see https://a.b/c' }).text, 'see https://a.b/c')
  assert.equal(describeMessage({ imageMessage: { caption: 'x' } }).kind, 'image')
  assert.equal(describeMessage({ audioMessage: { ptt: true } }).kind, 'voice')
  assert.equal(describeMessage({ audioMessage: {} }).kind, 'audio')
  assert.equal(describeMessage({ videoMessage: {} }).kind, 'video')
  assert.equal(describeMessage({ ephemeralMessage: { message: { documentMessage: { fileName: 'a.pdf', mimetype: 'application/pdf' } } } }).name, 'a.pdf')
  assert.equal(describeMessage({ reactionMessage: {} }), null)
})

test('held chat: receipt withheld, message stored with held flag, pending counted, per-chat only', async () => {
  const { svc, incoming } = setup()
  await svc.ingest(incoming(J, 'a', { conversation: 'hi' }, { pushName: 'Sam' }), 'notify')
  svc.setMode(J, 'hold'); // chat existed first
  assert.equal(svc.shouldHoldDeliveryReceipt(J, undefined, 'b'), true)
  assert.equal(svc.shouldHoldDeliveryReceipt('999@s.whatsapp.net', undefined, 'c'), false) // other chat unaffected
  assert.equal(svc.shouldHoldDeliveryReceipt('status@broadcast', undefined, 'd'), false)
  await svc.ingest(incoming(J, 'b', { conversation: 'second' }), 'notify')
  assert.equal(svc.chat(J).messages.find(m => m.id === 'b').held, true)
  assert.equal(svc.chats()[0].pending, 1)
  assert.equal(svc.chats()[0].name, 'Sam')
  svc.setMaster(false)
  assert.equal(svc.shouldHoldDeliveryReceipt(J, undefined, 'e'), false)
})

test('reply releases + reads then sends; failed release keeps pending but still reports', async () => {
  const { svc, sock, incoming } = setup()
  await svc.ingest(incoming(J, 'a', { conversation: 'hi' }), 'notify')
  svc.setMode(J, 'hold')
  svc.shouldHoldDeliveryReceipt(J, undefined, 'a'); svc.shouldHoldDeliveryReceipt(J, undefined, 'b')
  sock.failReceipt = true
  const bad = await svc.release(J)
  assert.equal(bad.ok, false); assert.equal(svc.chats()[0].pending, 2)
  sock.failReceipt = false
  const r = await svc.reply(J, 'ok')
  assert.equal(r.released, 2)
  assert.deepEqual(sock.receipts[0], [J, undefined, ['a', 'b']])
  assert.equal(sock.reads.length, 1)
  assert.equal(sock.sent[0][1].text, 'ok')
  assert.equal(svc.chats()[0].pending, 0)
  assert.equal(svc.chat(J).messages.at(-1).me, true)
})

test('group receipts keep the participant, grouped per sender', async () => {
  const { svc, sock, incoming } = setup()
  await svc.ingest(incoming(G, 'g0', { conversation: 'x' }, { key: { participant: 'p1@lid' }, pushName: 'P1' }), 'notify')
  svc.setMode(G, 'hold')
  svc.shouldHoldDeliveryReceipt(G, 'p1@lid', 'g1'); svc.shouldHoldDeliveryReceipt(G, 'p2@lid', 'g2'); svc.shouldHoldDeliveryReceipt(G, 'p2@lid', 'g3')
  await svc.release(G)
  assert.deepEqual(sock.receipts.map(r => [r[1], r[2]]), [['p1@lid', ['g1']], ['p2@lid', ['g2', 'g3']]])
  await flushAsync()
  assert.equal(svc.chats().find(c => c.jid === G).name, 'Team')
})

test('media is downloaded and served; duplicates ignored; state survives reload', async () => {
  const { dir, svc, incoming } = setup()
  const m = incoming(J, 'img1', { imageMessage: { mimetype: 'image/jpeg', caption: 'pic' } })
  await svc.ingest(m, 'notify'); await svc.ingest(m, 'notify')
  const c = svc.chat(J)
  assert.equal(c.messages.length, 1)
  assert.match(c.messages[0].media, /^[a-f0-9]{20}\.jpg$/)
  assert.ok(svc.mediaPath(c.messages[0].media))
  assert.equal(svc.mediaPath('../../etc/passwd'), null)
  svc.setMode(J, 'hold'); svc.shouldHoldDeliveryReceipt(J, undefined, 'z'); svc.flush()
  const again = createMessageService({ dir, getSocket: () => null })
  assert.equal(again.chats()[0].pending, 1)
  assert.equal(again.chats()[0].mode, 'hold')
  assert.equal(await svc.photo(J) !== null, true)
})

test('slash commands mirror the desktop set', async () => {
  const { svc, sock, incoming } = setup()
  await svc.ingest(incoming(J, 'a', { conversation: 'hi' }, { pushName: 'Sam' }), 'notify')
  assert.match(await svc.runCommand('/chats'), /1\. Sam · NORMAL/)
  assert.match(await svc.runCommand('/use 1'), /Using: Sam/)
  assert.match(await svc.runCommand('/hold'), /HOLD/)
  assert.match(await svc.runCommand('/list'), /Sam/)
  svc.shouldHoldDeliveryReceipt(J, undefined, 'x')
  assert.match(await svc.runCommand('/pending'), /Sam: 1/)
  assert.match(await svc.runCommand('/release'), /sent 1/)
  svc.shouldHoldDeliveryReceipt(J, undefined, 'y')
  assert.match(await svc.runCommand('/reply hello'), /Replied/)
  assert.equal(sock.sent.length, 1)
  assert.match(await svc.runCommand('/normal'), /NORMAL/)
  assert.match(await svc.runCommand('/master off'), /OFF/)
  assert.match(await svc.runCommand('/nope'), /Commands:/)
})

test('API: token required, state/chat/mode/reply work, bad input rejected', async () => {
  const { dir, svc, incoming } = setup()
  await svc.ingest(incoming(J, 'a', { conversation: 'hi' }, { pushName: 'Sam' }), 'notify')
  const api = await startApiServer({ dir, service: svc, port: 0, getStatus: () => ({ connected: true, phase: 'connected' }) })
  const base = `http://127.0.0.1:${api.port}`, h = { 'x-token': api.token, 'content-type': 'application/json' }
  try {
    assert.equal((await fetch(base + '/api/state')).status, 401)
    assert.equal((await fetch(base + '/api/state?t=wrong')).status, 401)
    const st = await (await fetch(base + '/api/state', { headers: h })).json()
    assert.equal(st.chats[0].name, 'Sam'); assert.equal(st.status.connected, true)
    assert.equal((await fetch(base + '/?t=' + api.token)).status, 200)
    const mode = await fetch(base + '/api/mode', { method: 'POST', headers: h, body: JSON.stringify({ jid: J, mode: 'hold' }) })
    assert.equal(mode.status, 200)
    assert.equal((await fetch(base + '/api/mode', { method: 'POST', headers: h, body: JSON.stringify({ jid: J, mode: 'x' }) })).status, 400)
    assert.equal((await fetch(base + '/api/mode', { method: 'POST', headers: { 'x-token': api.token }, body: '{}' })).status, 415)
    const rep = await fetch(base + '/api/reply', { method: 'POST', headers: h, body: JSON.stringify({ jid: J, text: 'yo' }) })
    assert.equal(rep.status, 200)
    assert.equal((await fetch(base + '/api/reply', { method: 'POST', headers: h, body: JSON.stringify({ jid: J, text: '  ' }) })).status, 409)
    assert.equal((await fetch(base + '/media/..%2f..%2fapi.json', { headers: h })).status, 404)
    const chat = await (await fetch(base + '/api/chat?jid=' + encodeURIComponent(J), { headers: h })).json()
    assert.equal(chat.messages.at(-1).text, 'yo')
  } finally { await api.close() }
})

test('view-once stub becomes a placeholder; incoming notifies, own/history do not', async () => {
  const events = []
  const { dir, sock, incoming } = setup()
  const svc = createMessageService({ dir, getSocket: () => sock, onIncoming: e => events.push(e), now: () => 1700000100000 })
  await svc.ingest({ key: { remoteJid: J, id: 'v1', fromMe: false, isViewOnce: true }, messageTimestamp: 1700000050 }, 'notify')
  assert.equal(svc.chat(J).messages[0].kind, 'viewonce')
  await svc.ingest(incoming(J, 't1', { conversation: 'hello' }, { pushName: 'Sam' }), 'notify')
  await svc.ingest(incoming(J, 't2', { conversation: 'old' }), 'append')
  await svc.ingest({ ...incoming(J, 't3', { conversation: 'mine' }), key: { remoteJid: J, id: 't3', fromMe: true } }, 'notify')
  await svc.ingest({ ...incoming(J, 't4', { conversation: 'stale' }), messageTimestamp: 1600000000 }, 'notify')
  assert.deepEqual(events.map(e => e.text), ['View-once message. WhatsApp only lets the primary phone open these.', 'hello'])
})

test('sendFile: picks type, releases first, stores media; oversize/empty rejected', async () => {
  const { dir, svc, sock, incoming } = setup()
  const { writeFileSync, existsSync } = await import('node:fs')
  await svc.ingest(incoming(J, 'a', { conversation: 'hi' }), 'notify')
  svc.setMode(J, 'hold'); svc.shouldHoldDeliveryReceipt(J, undefined, 'a')
  const f = join(dir, 'u1'); writeFileSync(f, 'pdfbytes')
  const r = await svc.sendFile(J, f, { mime: 'application/pdf', name: '../../Report 1.pdf', caption: 'see' })
  assert.equal(r.kind, 'document'); assert.equal(r.released, 1)
  const sent = sock.sent.at(-1)[1]
  assert.equal(sent.fileName, 'Report 1.pdf'); assert.equal(sent.mimetype, 'application/pdf'); assert.equal(sent.caption, 'see')
  assert.equal(existsSync(f), false)
  const m = svc.chat(J).messages.at(-1)
  assert.equal(m.me, true); assert.match(m.media, /\.pdf$/)
  const v = join(dir, 'u2'); writeFileSync(v, 'v')
  assert.equal((await svc.sendFile(J, v, { mime: 'video/mp4', name: 'a.mp4' })).kind, 'video')
  const i = join(dir, 'u3'); writeFileSync(i, 'i')
  assert.equal((await svc.sendFile(J, i, { mime: 'image/jpeg', name: 'a.jpg' })).kind, 'image')
  const a = join(dir, 'u4'); writeFileSync(a, 'a')
  assert.equal((await svc.sendFile(J, a, { mime: 'audio/mpeg', name: 'a.mp3' })).kind, 'audio')
  const e = join(dir, 'u5'); writeFileSync(e, '')
  await assert.rejects(svc.sendFile(J, e, { mime: 'image/png' }), /file_size/)
})

test('API upload: raw body sent, bad chat and missing length rejected', async () => {
  const { dir, svc, sock, incoming } = setup()
  await svc.ingest(incoming(J, 'a', { conversation: 'hi' }), 'notify')
  const api = await startApiServer({ dir, service: svc, port: 0, getStatus: () => ({ connected: true }) })
  const base = `http://127.0.0.1:${api.port}`
  const h = { 'x-token': api.token, 'x-jid': J, 'x-filename': encodeURIComponent('pic.jpg'), 'x-caption': encodeURIComponent('hi there'), 'content-type': 'image/jpeg', connection: 'close' }
  try {
    const ok = await fetch(base + '/api/send-file', { method: 'POST', headers: h, body: Buffer.from('jpgdata') })
    assert.equal(ok.status, 200); assert.equal((await ok.json()).kind, 'image')
    assert.equal(sock.sent.at(-1)[1].caption, 'hi there')
    assert.equal((await fetch(base + '/api/send-file', { method: 'POST', headers: { ...h, 'x-jid': 'nope@s.whatsapp.net' }, body: 'x' })).status, 400)
    assert.equal((await fetch(base + '/api/send-file', { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-jid': J, connection: 'close' }, body: 'x' })).status, 401)
  } finally { await api.close() }
})

test('voice note is sent as ptt opus; calls are recorded once and notify', async () => {
  const events = []
  const { dir, sock } = setup()
  const svc = createMessageService({ dir, getSocket: () => sock, onIncoming: e => events.push(e), now: () => 1700000100000 })
  const { writeFileSync } = await import('node:fs')
  await svc.ingest({ key: { remoteJid: J, id: 'a', fromMe: false }, message: { conversation: 'hi' }, messageTimestamp: 1700000090 }, 'notify')
  const f = join(dir, 'v1'); writeFileSync(f, 'oggbytes')
  const r = await svc.sendFile(J, f, { mime: 'audio/ogg; codecs=opus', name: 'voice.ogg', voice: true })
  assert.equal(r.kind, 'voice')
  assert.deepEqual([sock.sent.at(-1)[1].ptt, sock.sent.at(-1)[1].mimetype], [true, 'audio/ogg; codecs=opus'])
  const d = new Date(1700000095000)
  await svc.recordCall({ chatId: J, id: 'c1', status: 'offer', isVideo: false, date: d })
  await svc.recordCall({ chatId: J, id: 'c1', status: 'offer', isVideo: false, date: d })
  await svc.recordCall({ chatId: J, id: 'c1', status: 'timeout', isVideo: false, date: d })
  await svc.recordCall({ chatId: J, id: 'c1', status: 'timeout', isVideo: false, date: d })
  const calls = svc.chat(J).messages.filter(m => m.kind === 'call')
  assert.deepEqual(calls.map(m => m.text), ['Incoming voice call', 'Missed voice call'])
  const plain = events.filter(e => e.kind === 'call' && !e.call)
  assert.equal(plain.length, 1) // only the "Missed" line is an ordinary notification
  const phases = new Set(events.filter(e => e.call).map(e => e.call.phase))
  assert.deepEqual([...phases].sort(), ['end', 'ring'])
})

test('calls: ring only for a fresh live offer; any outcome ends it; decline reaches the socket', async () => {
  const events = []
  const { dir, sock } = setup()
  sock.rejectCall = async (...a) => { sock.rejected = a }
  const svc = createMessageService({ dir, getSocket: () => sock, onIncoming: e => events.push(e), now: () => 1700000100000 })
  const fresh = new Date(1700000095000)
  await svc.recordCall({ chatId: J, from: J, id: 'k1', status: 'offer', isVideo: true, date: fresh })
  await svc.recordCall({ chatId: J, from: J, id: 'k2', status: 'offer', date: new Date(1700000000000) }) // 100 s old
  await svc.recordCall({ chatId: J, from: J, id: 'k3', status: 'offer', offline: true, date: fresh })   // replayed
  assert.deepEqual(events.filter(e => e.call?.phase === 'ring').map(e => [e.call.id, e.call.video]), [['k1', true]])
  await svc.recordCall({ chatId: J, from: J, id: 'k1', status: 'accept', date: fresh })
  assert.ok(events.some(e => e.call?.phase === 'end' && e.call.id === 'k1'))
  await svc.rejectCall('k1', J)
  assert.deepEqual(sock.rejected, ['k1', J])
  await assert.rejects(svc.rejectCall('x'.repeat(100), J), /bad_request/)
})

test('API: aborted/missing media stream never throws an uncaught error', async () => {
  const { dir, svc, incoming } = setup()
  await svc.ingest(incoming(J, 'img', { imageMessage: { mimetype: 'image/jpeg' } }), 'notify')
  const api = await startApiServer({ dir, service: svc, port: 0, getStatus: () => ({}) })
  const base = `http://127.0.0.1:${api.port}`
  let uncaught = null
  const onErr = e => { uncaught = e }
  process.once('uncaughtException', onErr)
  try {
    const file = svc.chat(J).messages[0].media
    const { rmSync } = await import('node:fs')
    for (let i = 0; i < 5; i++) {
      const ctl = new AbortController()
      const p = fetch(`${base}/media/${file}`, { headers: { 'x-token': api.token }, signal: ctl.signal }).catch(() => {})
      ctl.abort(); await p
    }
    rmSync(join(dir, 'media', file))
    assert.equal((await fetch(`${base}/media/${file}`, { headers: { 'x-token': api.token } })).status, 404)
    await new Promise(r => setTimeout(r, 100))
    assert.equal(uncaught, null)
  } finally { process.off('uncaughtException', onErr); await api.close() }
})

test('voice PCM from the app is encoded to Ogg/Opus and sent as a voice note', async () => {
  const { dir, sock, incoming } = setup()
  const { writeFileSync, existsSync, readFileSync } = await import('node:fs')
  const svc = createMessageService({ dir, getSocket: () => sock,
    encodeVoice: async pcm => ({ ogg: Buffer.concat([Buffer.from('OggS'), pcm.subarray(0, 8)]), seconds: 3 }) })
  await svc.ingest(incoming(J, 'a', { conversation: 'hi' }), 'notify')
  const pcm = join(dir, 'rec.pcm'); writeFileSync(pcm, Buffer.alloc(96000))
  const r = await svc.sendVoicePcm(J, pcm)
  assert.equal(r.kind, 'voice')
  const sent = sock.sent.at(-1)[1]
  assert.deepEqual([sent.ptt, sent.seconds, sent.mimetype], [true, 3, 'audio/ogg; codecs=opus'])
  assert.equal(existsSync(pcm), false); assert.equal(existsSync(pcm + '.ogg'), false)
  const noEnc = createMessageService({ dir, getSocket: () => sock })
  const p2 = join(dir, 'rec2.pcm'); writeFileSync(p2, Buffer.alloc(96000))
  await assert.rejects(noEnc.sendVoicePcm(J, p2), /voice_unavailable/)
})

test('block/unblock: calls WhatsApp, mirrors state, rejects groups, keeps state when WhatsApp fails', async () => {
  const { sock, svc, incoming } = setup()
  const calls = []
  sock.updateBlockStatus = async (j, a) => { if (sock.failBlock) throw new Error('x'); calls.push([j, a]) }
  await svc.ingest(incoming(J, 'b1', { conversation: 'hi' }), 'notify')
  await svc.ingest(incoming(G, 'g1', { conversation: 'hi' }, { key: { participant: '333@s.whatsapp.net' } }), 'notify')
  assert.deepEqual(await svc.setBlocked(J, true), { blocked: true })
  assert.deepEqual(calls, [[J, 'block']])
  assert.equal(svc.chats().find(c => c.jid === J).blocked, true)
  assert.equal(svc.chat(J).blocked, true)
  await assert.rejects(svc.setBlocked(G, true), /bad_request/)
  sock.failBlock = true
  await assert.rejects(svc.setBlocked(J, false), /block_failed/)
  assert.equal(svc.chat(J).blocked, true)
  sock.failBlock = false
  await svc.setBlocked(J, false)
  assert.equal(svc.chat(J).blocked, false)
  sock.ev.emit('blocklist.update', { blocklist: [J], type: 'add' })
  assert.equal(svc.chat(J).blocked, true)
  assert.match(await svc.runCommand('/use 1'), /Using/)
})

test('busy group: nothing silently dropped (undecrypted placeholder replaced, unknown types shown, out-of-order sorted, >300 kept)', async () => {
  const { svc, incoming } = setup()
  const P = { key: { participant: '333@s.whatsapp.net' } }
  for (let i = 0; i < 450; i++) await svc.ingest({ ...incoming(G, 'm' + i, { conversation: 'n' + i }, P), messageTimestamp: 1700000100 + i }, 'notify')
  const full = svc.chat(G, 3000)
  assert.equal(full.messages.length, 450)
  assert.equal(full.total, 450)
  assert.equal(svc.chat(G, 300).messages.length, 300)
  // could not decrypt -> placeholder, then retry delivers the real text under the same id
  await svc.ingest({ key: { remoteJid: G, id: 'x1', fromMe: false, participant: '333@s.whatsapp.net' }, messageStubType: 2, messageTimestamp: 1700001000 }, 'notify')
  assert.equal(svc.chat(G, 3000).messages.find(m => m.id === 'x1').kind, 'undecrypted')
  await svc.ingest({ ...incoming(G, 'x1', { conversation: 'real' }, P), messageTimestamp: 1700001000 }, 'notify')
  const x1 = svc.chat(G, 3000).messages.filter(m => m.id === 'x1')
  assert.equal(x1.length, 1); assert.equal(x1[0].text, 'real')
  // poll + unknown content type are shown; reactions are not
  await svc.ingest(incoming(G, 'p1', { pollCreationMessage: { name: 'Lunch?', options: [{ optionName: 'Yes' }] } }, P), 'notify')
  await svc.ingest(incoming(G, 'u1', { somethingNewMessage: {} }, P), 'notify')
  await svc.ingest(incoming(G, 'r1', { reactionMessage: {} }, P), 'notify')
  const ids = svc.chat(G, 3000).messages.map(m => m.id)
  assert.ok(ids.includes('p1') && ids.includes('u1') && !ids.includes('r1'))
  // late older message lands in time order
  await svc.ingest({ ...incoming(G, 'old', { conversation: 'late' }, P), messageTimestamp: 1699990000 }, 'append')
  assert.equal(svc.chat(G, 3000).messages[0].id, 'old')
})
