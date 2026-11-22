// Message store + HOLD orchestration + slash-command parity. Dependencies
// (socket, media download, photo fetch) are injected so it is testable offline.
// Data stays in the app-private working directory; nothing is logged.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync, unlinkSync, statSync, copyFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { createHoldStore } from './hold-engine.mjs'

const MAX_MSGS_PER_CHAT = 3000
const MAX_MEDIA_BYTES = 25 * 1024 * 1024
const MAX_TEXT = 8000
const KEEP_MEDIA_FILES = 400
const hashOf = value => createHash('sha1').update(String(value)).digest('hex').slice(0, 20)

const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
  'documentWithCaptionMessage', 'editedMessage', 'lottieStickerMessage']
export function unwrap(message) {
  let m = message
  for (let i = 0; i < 6 && m; i++) {
    const key = WRAPPERS.find(k => m[k]?.message)
    if (!key) break
    m = m[key].message
  }
  return m || {}
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.ms-excel': 'xls' }
const safeExt = (mime, name) => {
  const fromName = /\.([A-Za-z0-9]{1,5})$/.exec(name || '')?.[1]?.toLowerCase()
  return EXT[String(mime).split(';')[0]] || fromName || 'bin'
}

// -> { kind, text, mime, name, size, hasMedia }
export function describeMessage(message) {
  const m = unwrap(message)
  if (m.conversation) return { kind: 'text', text: m.conversation }
  if (m.extendedTextMessage) return { kind: 'text', text: m.extendedTextMessage.text || '' }
  if (m.imageMessage) return { kind: 'image', text: m.imageMessage.caption || '', mime: m.imageMessage.mimetype || 'image/jpeg', hasMedia: true }
  if (m.videoMessage) return { kind: 'video', text: m.videoMessage.caption || '', mime: m.videoMessage.mimetype || 'video/mp4', hasMedia: true }
  if (m.audioMessage) return { kind: m.audioMessage.ptt ? 'voice' : 'audio', text: '', mime: m.audioMessage.mimetype || 'audio/ogg', hasMedia: true }
  if (m.documentMessage) return { kind: 'document', text: m.documentMessage.caption || '', mime: m.documentMessage.mimetype || 'application/octet-stream',
    name: String(m.documentMessage.fileName || 'document').slice(0, 120), hasMedia: true }
  if (m.stickerMessage) return { kind: 'sticker', text: '', mime: m.stickerMessage.mimetype || 'image/webp', hasMedia: true }
  if (m.contactMessage) return { kind: 'contact', text: String(m.contactMessage.displayName || 'Contact') }
  if (m.locationMessage) return { kind: 'location', text: 'Location' }
  if (m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3) {
    const p = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3
    return { kind: 'text', text: '📊 Poll: ' + String(p.name || '') + (p.options?.length ? '\n' + p.options.map(o => '• ' + o.optionName).join('\n') : '') }
  }
  if (m.ptvMessage) return { kind: 'video', text: '', mime: m.ptvMessage.mimetype || 'video/mp4', hasMedia: true }
  if (m.liveLocationMessage) return { kind: 'location', text: 'Live location' }
  if (m.buttonsMessage || m.listMessage || m.templateMessage || m.interactiveMessage || m.buttonsResponseMessage || m.listResponseMessage) {
    const x = m.buttonsMessage || m.listMessage || m.templateMessage || m.interactiveMessage || m.buttonsResponseMessage || m.listResponseMessage
    return { kind: 'text', text: String(x.contentText || x.description || x.selectedDisplayText || x.title || x.body?.text || '[Interactive message]').slice(0, 2000) }
  }
  // Known non-content: never shown. Anything else is surfaced, so no message silently disappears.
  const IGNORE = new Set(['reactionMessage', 'encReactionMessage', 'protocolMessage', 'senderKeyDistributionMessage', 'messageContextInfo',
    'pollUpdateMessage', 'keepInChatMessage', 'pinInChatMessage', 'requestPhoneNumberMessage', 'peerDataOperationRequestMessage',
    'deviceSentMessage', 'sendPaymentMessage'])
  const other = Object.keys(m).filter(k => !IGNORE.has(k) && m[k] != null)
  return other.length ? { kind: 'text', text: '[Unsupported message: ' + other[0].replace(/Message(V\d)?$/, '') + ']' } : null
}

export const isGroupJid = jid => typeof jid === 'string' && jid.endsWith('@g.us')
const isUserChat = jid => typeof jid === 'string' && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid') || isGroupJid(jid))
const phoneLabel = jid => '+' + String(jid).split('@')[0].split(':')[0]

export function createMessageService({ dir, getSocket, downloadMedia, fetchBuffer, onIncoming, encodeVoice, now = () => Date.now() }) {
  mkdirSync(join(dir, 'msgs'), { recursive: true })
  mkdirSync(join(dir, 'media'), { recursive: true })
  mkdirSync(join(dir, 'photos'), { recursive: true })
  const hold = createHoldStore(join(dir, 'hold-state.json'))
  const chatsFile = join(dir, 'chats.json')
  let meta = readJson(chatsFile, { chats: {}, contacts: {}, selected: null })
  const cache = new Map() // jid -> messages[]
  const timers = new Map()
  const groupNames = new Map()
  const photoMiss = new Map()

  function readJson(file, fallback) {
    try { const v = JSON.parse(readFileSync(file, 'utf8')); return v && typeof v === 'object' ? { ...fallback, ...v } : fallback }
    catch { return fallback }
  }
  function writeJson(file, value) {
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(value)); renameSync(tmp, file)
  }
  const saveMeta = () => writeJson(chatsFile, meta)
  const msgFile = jid => join(dir, 'msgs', hashOf(jid) + '.json')
  function messages(jid) {
    if (!cache.has(jid)) cache.set(jid, readJson(msgFile(jid), { list: [] }).list)
    return cache.get(jid)
  }
  function scheduleSave(jid) {
    if (timers.has(jid)) return
    timers.set(jid, setTimeout(() => { timers.delete(jid); try { writeJson(msgFile(jid), { list: messages(jid) }) } catch { } }, 400))
  }
  function flush() {
    for (const [jid, t] of timers) { clearTimeout(t); timers.delete(jid); try { writeJson(msgFile(jid), { list: messages(jid) }) } catch { } }
    saveMeta(); hold.flush()
  }

  function nameOf(jid) {
    if (isGroupJid(jid)) return groupNames.get(jid) || meta.contacts[jid] || 'Group'
    return meta.contacts[jid] || meta.chats[jid]?.pushName || phoneLabel(jid)
  }
  function chatRow(jid) {
    const c = meta.chats[jid]
    return { jid, name: nameOf(jid), group: isGroupJid(jid), lastTs: c.lastTs, preview: c.preview, unread: c.unread || 0,
      mode: hold.modeOf(jid), pending: hold.pendingCount(jid), blocked: !!c.blocked }
  }

  function learnName(jid, name) {
    if (typeof jid === 'string' && typeof name === 'string' && name.trim()) meta.contacts[jid] = name.trim().slice(0, 80)
  }

  // Called by the patched Baileys BEFORE a delivery receipt is sent.
  function shouldHoldDeliveryReceipt(remoteJid, participant, id) {
    if (!isUserChat(remoteJid)) return false // never hold status/broadcast/newsletter
    return hold.holdMessage(remoteJid, id, now(), participant || undefined)
  }

  // WhatsApp calls cannot be answered here (no WebRTC media), but they must not vanish:
  // the official app is offline, so record + notify every offer / missed call.
  async function recordCall(call) {
    try {
      const jid = call?.chatId || call?.from
      if (!isUserChat(jid) || !call.id) return
      const status = String(call.status || '')
      const t = call.date instanceof Date && Number.isFinite(call.date.getTime()) ? call.date.getTime() : now()
      const label = (call.isVideo ? 'video' : 'voice') + ' call'
      // Ring only for a live, fresh offer (not one replayed after a reconnect).
      if (status === 'offer' && onIncoming && !call.offline && now() - t < 45000) {
        try { onIncoming({ jid, name: nameOf(jid), text: 'Incoming ' + label, kind: 'call', t, call: { id: call.id, from: call.from || jid, video: !!call.isVideo, phase: 'ring' } }) } catch { }
      }
      // Any outcome (missed, declined, answered on another device, hung up) stops the ringing.
      if (['timeout', 'reject', 'accept', 'terminate'].includes(status) && onIncoming) {
        try { onIncoming({ jid, name: nameOf(jid), text: '', kind: 'call', t, call: { id: call.id, phase: 'end' } }) } catch { }
      }
      const text = status === 'offer' ? 'Incoming ' + label : status === 'timeout' || status === 'reject' ? 'Missed ' + label : null
      if (!text) return
      const key = 'call:' + call.id + ':' + (status === 'offer' ? 'offer' : 'end')
      const list = messages(jid)
      if (list.some(x => x.id === key)) return
      list.push({ id: key, me: false, t, kind: 'call', text, held: false })
      const c = meta.chats[jid] ||= { lastTs: 0, preview: '', unread: 0 }
      if (t >= c.lastTs) { c.lastTs = t; c.preview = '📞 ' + text }
      c.unread = (c.unread || 0) + 1
      scheduleSave(jid); saveMeta()
      // The "Missed call" line is an ordinary notification; the offer itself is the ring above.
      if (status !== 'offer' && onIncoming && now() - t < 300000) {
        try { onIncoming({ jid, name: nameOf(jid), text: '📞 ' + text, kind: 'call', t }) } catch { }
      }
    } catch { }
  }
  // Real WhatsApp block/unblock (server-side), mirrored locally only after WhatsApp accepts it.
  async function setBlocked(jid, blocked) {
    if (!meta.chats[jid] || isGroupJid(jid) || !isUserChat(jid)) throw new Error('bad_request')
    try { await requireSock().updateBlockStatus(jid, blocked ? 'block' : 'unblock') }
    catch (e) { if (e?.message === 'not_connected') throw e; throw new Error('block_failed') }
    meta.chats[jid].blocked = !!blocked; saveMeta()
    return { blocked: !!blocked }
  }
  async function rejectCall(callId, from) {
    if (typeof callId !== 'string' || typeof from !== 'string' || callId.length > 64 || from.length > 128) throw new Error('bad_request')
    await requireSock().rejectCall(callId, from)
  }

  async function ingest(msg, type) {
    try {
      const key = msg?.key
      if (!key?.id || !isUserChat(key.remoteJid)) return
      // WhatsApp does not deliver view-once content to linked devices ("unavailable" node).
      const undecrypted = !msg.message && msg.messageStubType === 2 // CIPHERTEXT: could not decrypt (yet)
      const d = msg.message ? describeMessage(msg.message)
        : undecrypted ? { kind: 'undecrypted', text: 'Could not decrypt this message yet. WhatsApp is retrying; it replaces this when it arrives.' }
        : key.isViewOnce ? { kind: 'viewonce', text: 'View-once message. WhatsApp only lets the primary phone open these.' } : null
      if (!d) return
      const jid = key.remoteJid
      const list = messages(jid)
      const dup = list.findIndex(x => x.id === key.id)
      if (dup >= 0) {
        // A retried decrypt delivers the real content under the same id: replace the placeholder.
        if (list[dup].kind === 'undecrypted' && !undecrypted) list.splice(dup, 1)
        else return // dedupe (history replays, retries)
      }
      const t = (Number(msg.messageTimestamp) || Math.floor(now() / 1000)) * 1000
      const fromMe = !!key.fromMe
      if (!fromMe && msg.pushName) learnName(isGroupJid(jid) ? key.participant : jid, msg.pushName)
      const rec = { id: key.id, me: fromMe, t, kind: d.kind, text: String(d.text || '').slice(0, MAX_TEXT),
        from: key.participant || undefined, fromName: isGroupJid(jid) && !fromMe ? (msg.pushName || meta.contacts[key.participant] || (key.participant ? phoneLabel(key.participant) : undefined)) : undefined,
        mime: d.mime, name: d.name, media: null, held: !fromMe && hold.pendingEntries(jid).some(p => p.id === key.id) }
      let at = list.length
      while (at > 0 && list[at - 1].t > t) at-- // keep time order when a backlog arrives out of order
      list.splice(at, 0, rec)
      if (list.length > MAX_MSGS_PER_CHAT) list.splice(0, list.length - MAX_MSGS_PER_CHAT)
      const c = meta.chats[jid] ||= { lastTs: 0, preview: '', unread: 0 }
      if (t >= c.lastTs) { c.lastTs = t; c.preview = d.text ? d.text.slice(0, 80) : '[' + d.kind + ']' }
      if (!fromMe && type !== 'append') c.unread = (c.unread || 0) + 1
      if (!fromMe && !isGroupJid(jid) && msg.pushName) c.pushName = String(msg.pushName).slice(0, 80)
      scheduleSave(jid); saveMeta()
      if (!fromMe && type === 'notify' && onIncoming && now() - t < 300000) {
        try { onIncoming({ jid, name: nameOf(jid), sender: rec.fromName, text: rec.text || '[' + d.kind + ']', kind: d.kind, t }) } catch { }
      }
      if (d.hasMedia && downloadMedia) {
        try {
          const buf = await downloadMedia(msg)
          if (buf && buf.length <= MAX_MEDIA_BYTES) {
            const file = hashOf(jid + key.id) + '.' + safeExt(d.mime, d.name)
            writeFileSync(join(dir, 'media', file), buf)
            rec.media = file; scheduleSave(jid); pruneMedia()
          }
        } catch { rec.mediaFailed = true; scheduleSave(jid) }
      }
      if (isGroupJid(jid) && !groupNames.has(jid)) loadGroupName(jid)
    } catch { /* never let UI storage break the engine */ }
  }

  function pruneMedia() {
    try {
      const files = readdirSync(join(dir, 'media'))
      if (files.length <= KEEP_MEDIA_FILES) return
      const referenced = new Set()
      for (const jid of Object.keys(meta.chats)) for (const m of messages(jid)) if (m.media) referenced.add(m.media)
      for (const f of files) if (!referenced.has(f)) { try { unlinkSync(join(dir, 'media', f)) } catch { } }
    } catch { }
  }

  async function loadGroupName(jid) {
    groupNames.set(jid, 'Group')
    try {
      const md = await getSocket()?.groupMetadata(jid)
      if (md?.subject) groupNames.set(jid, String(md.subject).slice(0, 80))
    } catch { groupNames.delete(jid) }
  }

  function attach(sock) {
    sock.ev.on('messages.upsert', ({ messages: batch, type }) => { for (const m of batch || []) ingest(m, type) })
    const names = list => { for (const c of list || []) learnName(c.id, c.name || c.notify || c.verifiedName); saveMeta() }
    const mirror = (list, on) => { for (const j of list || []) if (meta.chats[j]) meta.chats[j].blocked = on; saveMeta() }
    sock.ev.on('blocklist.set', ({ blocklist }) => { for (const j of Object.keys(meta.chats)) delete meta.chats[j].blocked; mirror(blocklist, true) })
    sock.ev.on('blocklist.update', ({ blocklist, type }) => mirror(blocklist, type === 'add'))
    sock.ev.on('call', calls => { for (const c of calls || []) recordCall(c) })
    sock.ev.on('contacts.upsert', names)
    sock.ev.on('contacts.update', names)
  }

  async function photo(jid) {
    if (!isUserChat(jid)) return null
    const file = join(dir, 'photos', hashOf(jid) + '.jpg')
    try { if (existsSync(file) && now() - readFileMtime(file) < 86400000) return file } catch { }
    if ((photoMiss.get(jid) || 0) > now()) return existsSync(file) ? file : null
    try {
      const url = await getSocket()?.profilePictureUrl(jid, 'preview')
      const buf = url && fetchBuffer ? await fetchBuffer(url) : null
      if (buf?.length && buf.length < 2 * 1024 * 1024) { writeFileSync(file, buf); return file }
    } catch { }
    photoMiss.set(jid, now() + 3600000)
    return existsSync(file) ? file : null
  }
  function readFileMtime(file) { return statSync(file).mtimeMs }

  // ---- actions ----
  const requireSock = () => { const s = getSocket(); if (!s) throw new Error('not_connected'); return s }

  async function release(jid, { read = false } = {}) {
    const sock = requireSock()
    const entries = hold.pendingEntries(jid)
    const result = await hold.release(jid, (j, ids, participant) => sock.sendReceipt(j, participant, ids))
    if (read && result.ok && entries.length && sock.readMessages) {
      try { await sock.readMessages(entries.map(e => ({ remoteJid: jid, id: e.id, participant: e.p, fromMe: false }))) } catch { }
    }
    for (const m of messages(jid)) if (result.ok) m.held = false
    scheduleSave(jid)
    return result
  }
  async function reply(jid, text) {
    const body = String(text || '').trim().slice(0, MAX_TEXT)
    if (!body) throw new Error('empty')
    const sock = requireSock()
    const rel = await release(jid, { read: true }) // answering = seen: deliver + read, then reply
    const sent = await sock.sendMessage(jid, { text: body })
    await ingest({ key: { remoteJid: jid, id: sent?.key?.id || 'local-' + now(), fromMe: true }, message: { conversation: body },
      messageTimestamp: Math.floor(now() / 1000) }, 'notify')
    return { released: rel.sent, releaseOk: rel.ok }
  }
  const MAX_UPLOAD = 64 * 1024 * 1024
  // tmpPath: an uploaded file inside dir (ownership passes to this function).
  async function sendFile(jid, tmpPath, { mime, name, caption, voice, seconds } = {}) {
    try {
      const type = String(mime || 'application/octet-stream').split(';')[0].toLowerCase().slice(0, 100)
      const fileName = basename(String(name || 'file')).replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'file'
      const text = String(caption || '').slice(0, 1000) || undefined
      const size = statSync(tmpPath).size
      if (!size || size > MAX_UPLOAD) throw new Error('file_size')
      const isVoice = !!voice && type.startsWith('audio/')
      const kind = isVoice ? 'voice' : /^image\/(jpeg|png|webp)$/.test(type) ? 'image' : type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'audio' : 'document'
      const content = kind === 'image' ? { image: { url: tmpPath }, caption: text }
        : kind === 'video' ? { video: { url: tmpPath }, caption: text, mimetype: type }
        : kind === 'voice' ? { audio: { url: tmpPath }, mimetype: 'audio/ogg; codecs=opus', ptt: true, ...(seconds ? { seconds } : {}) }
        : kind === 'audio' ? { audio: { url: tmpPath }, mimetype: type }
        : { document: { url: tmpPath }, mimetype: type, fileName, caption: text }
      const sock = requireSock()
      const rel = await release(jid, { read: true }) // sending = answering: deliver + read first
      const sent = await sock.sendMessage(jid, content)
      const id = sent?.key?.id || 'local-' + now()
      const file = hashOf(jid + id) + '.' + safeExt(type, fileName)
      try { renameSync(tmpPath, join(dir, 'media', file)) } catch { copyFileSync(tmpPath, join(dir, 'media', file)) }
      const list = messages(jid)
      list.push({ id, me: true, t: now(), kind, text: text || '', mime: type, name: kind === 'document' ? fileName : undefined, media: file, held: false })
      const c = meta.chats[jid] ||= { lastTs: 0, preview: '', unread: 0 }
      c.lastTs = now(); c.preview = text ? text.slice(0, 80) : '[' + kind + ']'
      scheduleSave(jid); saveMeta()
      return { kind, released: rel.sent, releaseOk: rel.ok }
    } finally { try { unlinkSync(tmpPath) } catch { } }
  }
  // Raw 48 kHz mono PCM16 from the app -> Ogg/Opus voice note.
  async function sendVoicePcm(jid, pcmPath) {
    const oggPath = pcmPath + '.ogg'
    try {
      if (!encodeVoice) throw new Error('voice_unavailable')
      const { ogg, seconds } = await encodeVoice(readFileSync(pcmPath))
      writeFileSync(oggPath, ogg)
      return await sendFile(jid, oggPath, { mime: 'audio/ogg; codecs=opus', name: 'voice.ogg', voice: true, seconds })
    } finally {
      try { unlinkSync(pcmPath) } catch { }
      try { unlinkSync(oggPath) } catch { }
    }
  }
  function markRead(jid) { if (meta.chats[jid]) { meta.chats[jid].unread = 0; saveMeta() } }

  const sortedChats = () => Object.keys(meta.chats).map(chatRow).sort((a, b) => b.lastTs - a.lastTs)
  function resolve(arg) {
    const rows = sortedChats()
    if (!arg) return meta.selected && meta.chats[meta.selected] ? meta.selected : null
    if (/^\d+$/.test(arg)) return rows[Number(arg) - 1]?.jid || null
    const q = arg.toLowerCase()
    return rows.find(r => r.name.toLowerCase().includes(q))?.jid || null
  }

  // Desktop-command parity: /chats /use /hold /normal /list /pending /release /reply (+ /master)
  async function runCommand(line) {
    const [cmd, ...rest] = String(line || '').trim().split(/\s+/)
    const arg = rest.join(' ')
    const rows = sortedChats()
    const fmt = (r, i) => `${i + 1}. ${r.name}${r.group ? ' [group]' : ''} · ${r.mode.toUpperCase()}${r.pending ? ` · ${r.pending} held` : ''}`
    switch (cmd) {
      case '/chats': return rows.length ? rows.map(fmt).join('\n') : 'No chats yet.'
      case '/use': { const j = resolve(arg); if (!j) return 'No such chat. Use /chats.'; meta.selected = j; saveMeta(); return 'Using: ' + nameOf(j) }
      case '/hold': case '/normal': {
        const j = resolve(arg); if (!j) return 'Select a chat first (/use N).'
        hold.setMode(j, cmd === '/hold' ? 'hold' : 'normal'); return `${nameOf(j)} → ${cmd.slice(1).toUpperCase()}`
      }
      case '/block': case '/unblock': {
        const j = resolve(arg); if (!j) return 'Select a chat first (/use N).'
        try { await setBlocked(j, cmd === '/block') } catch { return 'Could not ' + cmd.slice(1) + ' ' + nameOf(j) + ' (groups cannot be blocked; needs a connection).' }
        return `${nameOf(j)} ${cmd === '/block' ? 'blocked' : 'unblocked'} on WhatsApp`
      }
      case '/list': { const h = rows.filter(r => r.mode === 'hold'); return h.length ? h.map(fmt).join('\n') : 'No held chats.' }
      case '/pending': { const p = rows.filter(r => r.pending); return p.length ? p.map(r => `${r.name}: ${r.pending}`).join('\n') : 'Nothing pending.' }
      case '/release': {
        const targets = arg === 'all' ? rows.filter(r => r.pending).map(r => r.jid) : [resolve(arg)].filter(Boolean)
        if (!targets.length) return arg === 'all' ? 'Nothing pending.' : 'Select a chat first (/use N).'
        const out = []
        for (const j of targets) { const r = await release(j); out.push(`${nameOf(j)}: sent ${r.sent}${r.ok ? '' : ', FAILED, ' + r.remaining + ' still pending'}`) }
        return out.join('\n')
      }
      case '/reply': {
        const j = meta.selected && meta.chats[meta.selected] ? meta.selected : null
        if (!j) return 'Select a chat first (/use N).'
        if (!arg) return 'Usage: /reply text'
        const r = await reply(j, arg); return `Replied to ${nameOf(j)} (released ${r.released})`
      }
      case '/master': {
        if (arg === 'on' || arg === 'off') hold.setMaster(arg === 'on')
        return 'Master: ' + (hold.isMasterOn() ? 'ON' : 'OFF')
      }
      default: return 'Commands: /chats /use N /hold /normal /list /pending /release [N|all] /reply text /block /unblock /master on|off'
    }
  }

  return {
    attach, shouldHoldDeliveryReceipt, recordCall, rejectCall, setBlocked, ingest, flush, photo, release, reply, sendFile, sendVoicePcm, MAX_UPLOAD, markRead, runCommand, hold,
    chats: sortedChats,
    chat: (jid, limit = 100) => ({ jid, name: nameOf(jid), group: isGroupJid(jid), mode: hold.modeOf(jid), pending: hold.pendingCount(jid), blocked: !!meta.chats[jid]?.blocked,
      total: messages(jid).length, messages: messages(jid).slice(-Math.min(MAX_MSGS_PER_CHAT, limit)) }),
    hasChat: jid => !!meta.chats[jid],
    setMode: (jid, mode) => hold.setMode(jid, mode),
    setMaster: on => hold.setMaster(on),
    counters: () => hold.snapshotCounters(),
    mediaPath: file => (/^[a-f0-9]{20}\.[a-z0-9]{1,5}$/.test(file) ? join(dir, 'media', file) : null)
  }
}
