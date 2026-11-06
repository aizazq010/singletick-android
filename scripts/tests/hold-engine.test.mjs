import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHoldStore } from '../hold-engine.mjs'
import { patchSource, MARKER } from '../baileys-hold-patch.mjs'

const file = () => join(mkdtempSync(join(tmpdir(), 'hold-')), 'hold.json')

test('hold only when master on and chat held; dedupes ids', () => {
  const s = createHoldStore(file())
  assert.equal(s.holdMessage('a', '1'), false)
  s.setMode('a', 'hold')
  assert.equal(s.holdMessage('a', '1'), true)
  assert.equal(s.holdMessage('a', '1'), true)
  assert.equal(s.pendingCount('a'), 1)
  s.setMaster(false)
  assert.equal(s.holdMessage('a', '2'), false)
  assert.equal(s.pendingCount('a'), 1)
})

test('state survives restart; corrupt file falls back safely', () => {
  const f = file()
  const s = createHoldStore(f)
  s.setMode('a', 'hold'); s.holdMessage('a', '1'); s.holdMessage('a', '2')
  const r = createHoldStore(f)
  assert.equal(r.pendingCount('a'), 2)
  assert.equal(r.shouldHold('a'), true)
  writeFileSync(f, '{bad')
  assert.equal(createHoldStore(f).snapshotCounters().pending, 0)
})

test('release batches, and a failed send keeps ids pending', async () => {
  const s = createHoldStore(file())
  s.setMode('a', 'hold')
  for (let i = 0; i < 5; i++) s.holdMessage('a', 'm' + i)
  let calls = 0
  const bad = await s.release('a', async () => { if (++calls === 2) throw new Error('x') }, 2)
  assert.deepEqual([bad.ok, bad.sent, bad.remaining], [false, 2, 3])
  const good = await s.release('a', async () => {}, 2)
  assert.deepEqual([good.ok, good.sent, good.remaining], [true, 3, 0])
})

test('counters expose no ids', () => {
  const s = createHoldStore(file())
  s.setMode('a', 'hold'); s.holdMessage('a', '1')
  assert.deepEqual(s.snapshotCounters(), { masterOn: true, chats: 1, heldChats: 1, pending: 1 })
})

const ANCHOR = `                        acked = true;
                        await sendReceipt(msg.key.remoteJid, participant, [msg.key.id], type);`
test('patch is idempotent and refuses unknown source', () => {
  const src = 'const config={};\n' + ANCHOR + '\n'
  const once = patchSource(src)
  assert.equal(once.changed, true)
  assert.ok(once.source.includes(MARKER))
  assert.equal(patchSource(once.source).changed, false)
  assert.throws(() => patchSource('nothing here config'), /Mismatch/)
})

test('patched code holds/sends as intended (executed)', async () => {
  const body = patchSource('const config={};\n' + ANCHOR).source
    .replace('const config={};\n', '')
  const run = async (type, hook) => {
    const sent = []
    const fn = new Function('config', 'sendReceipt', 'msg', 'participant', 'type', 'acked',
      `return (async () => { ${body} })()`)
    await fn({ shouldHoldDeliveryReceipt: hook }, async (...a) => sent.push(a), { key: { remoteJid: 'j', id: 'i' } }, undefined, type, false)
    return sent.length
  }
  assert.equal(await run(undefined, () => true), 0)
  assert.equal(await run('inactive', () => true), 0)
  assert.equal(await run(undefined, () => false), 1)
  assert.equal(await run(undefined, undefined), 1)
  assert.equal(await run(undefined, () => { throw new Error('x') }), 1) // hook failure never blocks receipts
  assert.equal(await run('sender', () => true), 1)
  assert.equal(await run('peer_msg', () => true), 1)
})

test('applies to the real Baileys source when present', () => {
  const p = process.env.BAILEYS_RECV
  if (!p || !existsSync(p)) return
  const r = patchSource(readFileSync(p, 'utf8'))
  assert.ok(r.source.includes(MARKER))
})
