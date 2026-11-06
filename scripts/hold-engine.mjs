// Selective delivery-receipt HOLD. Pure state machine + durable JSON store.
// Never logs message content, JIDs or numbers; callers get only safe counters.
//
// Model: a master switch and a per-chat mode ('hold' | 'normal'). While a chat
// is held AND the master switch is on, the incoming-message delivery receipt is
// NOT sent (sender keeps one tick). The message id is stored as pending.
// release() sends the withheld receipts later. A failed send keeps the ids pending.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

export const MAX_PENDING_PER_CHAT = 5000
export const RELEASE_BATCH = 50
const MAX_CHATS = 5000

const emptyState = () => ({ version: 1, masterOn: true, defaultMode: 'normal', chats: {} })

function isJid(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
}

export function createHoldStore(file) {
  let state = load()
  let dirty = false

  function load() {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || typeof parsed.chats !== 'object') return emptyState()
      const clean = emptyState()
      clean.masterOn = parsed.masterOn !== false
      clean.defaultMode = parsed.defaultMode === 'hold' ? 'hold' : 'normal'
      for (const [jid, chat] of Object.entries(parsed.chats).slice(0, MAX_CHATS)) {
        if (!isJid(jid) || !chat || typeof chat !== 'object') continue
        clean.chats[jid] = {
          mode: chat.mode === 'hold' ? 'hold' : chat.mode === 'normal' ? 'normal' : null,
          pending: Array.isArray(chat.pending)
            ? chat.pending.filter(p => p && typeof p.id === 'string' && Number.isFinite(p.t))
              .map(p => ({ id: p.id, t: p.t, p: typeof p.p === 'string' ? p.p.slice(0, 128) : undefined })).slice(-MAX_PENDING_PER_CHAT)
            : []
        }
      }
      return clean
    } catch { return emptyState() }
  }

  function save() {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(state))
    renameSync(tmp, file) // atomic: a kill mid-write never corrupts the store
    dirty = false
  }

  function chat(jid) {
    if (!state.chats[jid]) {
      if (Object.keys(state.chats).length >= MAX_CHATS) throw new RangeError('TooManyChats')
      state.chats[jid] = { mode: null, pending: [] }
    }
    return state.chats[jid]
  }

  const effectiveMode = jid => state.chats[jid]?.mode ?? state.defaultMode

  return {
    flush() { if (dirty) save() },
    snapshotCounters() {
      let held = 0, pending = 0
      for (const [jid, c] of Object.entries(state.chats)) {
        if (effectiveMode(jid) === 'hold') held++
        pending += c.pending.length
      }
      return { masterOn: state.masterOn, chats: Object.keys(state.chats).length, heldChats: held, pending }
    },
    setMaster(on) { state.masterOn = !!on; save() },
    isMasterOn: () => state.masterOn,
    setMode(jid, mode) {
      if (!isJid(jid) || (mode !== 'hold' && mode !== 'normal')) throw new TypeError('InvalidMode')
      chat(jid).mode = mode
      save()
    },
    modeOf: effectiveMode,
    shouldHold(jid) { return state.masterOn && isJid(jid) && effectiveMode(jid) === 'hold' },
    // Returns true when the receipt must be withheld (and records it, deduped).
    holdMessage(jid, id, atMs = Date.now(), participant = undefined) {
      if (!this.shouldHold(jid) || typeof id !== 'string' || !id) return false
      const c = chat(jid)
      if (!c.pending.some(p => p.id === id)) {
        c.pending.push({ id, t: atMs, p: typeof participant === 'string' ? participant : undefined })
        if (c.pending.length > MAX_PENDING_PER_CHAT) c.pending.shift()
        save()
      }
      return true
    },
    pendingCount(jid) { return state.chats[jid]?.pending.length ?? 0 },
    pendingByChat() {
      return Object.entries(state.chats).filter(([, c]) => c.pending.length)
        .map(([jid, c]) => ({ jid, count: c.pending.length }))
    },
    pendingEntries(jid) { return (state.chats[jid]?.pending ?? []).map(p => ({ id: p.id, p: p.p })) },
    // send(jid, ids, participant) must resolve when the receipt was sent. Ids are
    // grouped by participant (groups need the sender in the receipt). On throw, the ids
    // stay pending (never lose a withheld receipt silently) and release stops.
    async release(jid, send, batch = RELEASE_BATCH) {
      const c = state.chats[jid]
      let sent = 0
      while (c && c.pending.length) {
        const first = c.pending[0].p
        const slice = []
        for (const p of c.pending) { if (p.p === first && slice.length < batch) slice.push(p); else if (p.p !== first) break }
        try { await send(jid, slice.map(p => p.id), first) }
        catch { return { sent, remaining: c.pending.length, ok: false } }
        c.pending.splice(0, slice.length)
        sent += slice.length
        save()
      }
      return { sent, remaining: c ? c.pending.length : 0, ok: true }
    }
  }
}
