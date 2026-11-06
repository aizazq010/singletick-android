// Build-time, idempotent patch of Baileys messages-recv.js adding a
// `shouldHoldDeliveryReceipt` config hook. sendReceipt is captured at socket
// creation, so it cannot be wrapped at runtime; the call site must change.
// Fails loudly if the upstream code differs (never patches blindly).
import { readFileSync, writeFileSync } from 'node:fs'

export const MARKER = '/*SINGLETICK_HOLD*/'
const ANCHOR = `                        acked = true;
                        await sendReceipt(msg.key.remoteJid, participant, [msg.key.id], type);`
const REPLACEMENT = `                        acked = true;
                        ${MARKER}
                        // Hold only plain delivery receipts (no type, or 'inactive'); never read/sender/peer/hist.
                        let singletickHold = false;
                        if ((type === undefined || type === 'inactive') && typeof config.shouldHoldDeliveryReceipt === 'function') {
                            try { singletickHold = !!(await config.shouldHoldDeliveryReceipt(msg.key.remoteJid, participant, msg.key.id, msg)); }
                            catch { singletickHold = false; }
                        }
                        if (!singletickHold) await sendReceipt(msg.key.remoteJid, participant, [msg.key.id], type);`

export function patchSource(source) {
  if (source.includes(MARKER)) return { source, changed: false }
  const first = source.indexOf(ANCHOR)
  if (first < 0 || source.indexOf(ANCHOR, first + 1) >= 0) throw new Error('HoldPatchAnchorMismatch')
  if (!/\bconfig\b/.test(source)) throw new Error('HoldPatchNoConfig')
  return { source: source.replace(ANCHOR, () => REPLACEMENT), changed: true }
}

export function patchFile(file) {
  const result = patchSource(readFileSync(file, 'utf8'))
  if (result.changed) writeFileSync(file, result.source)
  return result.changed
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const file = process.argv[2]
  if (!file) { console.error('usage: baileys-hold-patch.mjs <messages-recv.js>'); process.exit(2) }
  try { console.log(patchFile(file) ? 'patched' : 'already patched') }
  catch (e) { console.error('HOLD PATCH FAILED:', e.message); process.exit(1) }
}
