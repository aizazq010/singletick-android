// SingleTick V8.14 — in-memory, allowlisted pairing-event classification.
// This is deliberately NOT a general log sink. It never saves raw XML, PII,
// messages, QR challenges or cryptographic material. Only bounded counters and
// boolean results leave this module.
const MAX_LINE_LENGTH = 131072
const MAX_COUNT = 9999
const MAX_AGE_SECONDS = 86400

function hasTag(node, sought, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12) return false
  if (node.tag === sought) return true
  if (!Array.isArray(node.content)) return false
  // Bound traversal: never crawl binary arrays or arbitrary object properties.
  return node.content.slice(0, 64).some(child => hasTag(child, sought, depth + 1))
}

export function classifyReceivedTraceLine(line) {
  if (typeof line !== 'string' || line.length < 2 || line.length > MAX_LINE_LENGTH) return null
  let record
  try { record = JSON.parse(line) } catch { return null }
  if (!record || record.msg !== 'recv xml') return null
  // Baileys 6.7.23 logs a single printable XML string in record.xml.
  // We inspect an allowlisted tag and type ONLY; the XML is discarded.
  if (typeof record.xml === 'string') {
    const xml = record.xml
    if (xml.length > MAX_LINE_LENGTH) return null
    const match = xml.trimStart().slice(0, 768).match(/^<([a-z][a-z0-9-]*)\b([^>]{0,640})>/i)
    if (!match) return null
    const tag = match[1]
    if (tag === 'notification' &&
        /\btype=(['"])companion_reg_refresh\1/.test(match[2])) return 'companion_reg_refresh'
    if (/<pair-success(?=[\s/>])/.test(xml)) return 'pair_success'
    if (tag === 'iq' && /<pair-device(?=[\s/>])/.test(xml)) return 'pair_device'
    if (tag === 'iq' && /\btype=(['"])error\1/.test(match[2])) return 'error_iq'
    if (tag === 'notification') return 'notification_other'
    return 'frame_other'
  }
  // Other Baileys versions may log the structured binary node instead.
  const node = record.recv
  if (!node || typeof node !== 'object' || typeof node.tag !== 'string') return null
  if (node.tag === 'notification' && node.attrs?.type === 'companion_reg_refresh') return 'companion_reg_refresh'
  if (hasTag(node, 'pair-success')) return 'pair_success'
  if (node.tag === 'iq' && hasTag(node, 'pair-device')) return 'pair_device'
  if (node.tag === 'iq' && node.attrs?.type === 'error') return 'error_iq'
  if (node.tag === 'notification') return 'notification_other'
  return 'frame_other'
}

// The Baileys v7 logger emits msg='xml send' for outgoing IQ ping frames.
// Inspect the tag and namespace in memory; discard the entire raw log line.
export function isKeepAlivePingTraceLine(line) {
  if (typeof line !== 'string' || line.length > MAX_LINE_LENGTH) return false
  let record
  try { record = JSON.parse(line) } catch { return false }
  if (record?.msg !== 'xml send' || typeof record.xml !== 'string' ||
      record.xml.length > MAX_LINE_LENGTH) return false
  const xml = record.xml.trimStart()
  const opening = xml.slice(0, 900).match(/^<iq\b([^>]{0,800})>/i)
  return Boolean(opening && /\bxmlns=(['"])w:p\1/.test(opening[1]) &&
    /<ping(?=[\s/>])/.test(xml))
}

function isReceivedIqResultTraceLine(line) {
  let record
  try { record = JSON.parse(line) } catch { return false }
  if (record?.msg !== 'recv xml') return false
  if (record.recv?.tag === 'iq') return record.recv.attrs?.type === 'result'
  if (typeof record.xml !== 'string') return false
  const opening = record.xml.trimStart().slice(0, 900).match(/^<iq\b([^>]{0,800})>/i)
  return Boolean(opening && /\btype=(['"])result\1/.test(opening[1]))
}

export function createSafePairingTrace(onSignal = () => {}, now = () => Date.now()) {
  let active = true
  let frameCount = 0
  let notificationCount = 0
  let refreshSeen = false
  let successSeen = false
  let pairDeviceSeen = false
  let errorIqFrames = 0
  let keepAlivePingSentCount = 0
  let receivedIqResultCount = 0
  let lastInboundAt = null
  let lastPingSentAt = null
  return {
    // Pino destination contract. This method discards every original log line
    // before returning; only the allowlisted event category is counted.
    write(chunk) {
      if (!active) return true
      const line = typeof chunk === 'string' ? chunk :
        Buffer.isBuffer(chunk) ? chunk.toString('utf8') : ''
      if (isKeepAlivePingTraceLine(line)) {
        keepAlivePingSentCount = Math.min(MAX_COUNT, keepAlivePingSentCount + 1)
        lastPingSentAt = now()
        return true
      }
      const event = classifyReceivedTraceLine(line)
      if (event === null) return true
      lastInboundAt = now()
      frameCount = Math.min(MAX_COUNT, frameCount + 1)
      if (event === 'frame_other' && isReceivedIqResultTraceLine(line)) {
        receivedIqResultCount = Math.min(MAX_COUNT, receivedIqResultCount + 1)
      }
      if (event === 'notification_other' || event === 'companion_reg_refresh') {
        notificationCount = Math.min(MAX_COUNT, notificationCount + 1)
      }
      if (event === 'pair_device') pairDeviceSeen = true
      if (event === 'error_iq') errorIqFrames = Math.min(MAX_COUNT, errorIqFrames + 1)
      if (event === 'companion_reg_refresh' && !refreshSeen) {
        refreshSeen = true
        try { onSignal('companion_reg_refresh') } catch {}
      }
      if (event === 'pair_success' && !successSeen) {
        successSeen = true
        try { onSignal('pair_success') } catch {}
      }
      return true
    },
    snapshot() {
      return {
        traceRecvFrames: frameCount,
        traceNotificationFrames: notificationCount,
        companionRegRefreshSeen: refreshSeen,
        pairSuccessSeen: successSeen,
        pairDeviceSeen,
        traceErrorIqFrames: errorIqFrames,
        traceKeepAlivePingSentCount: keepAlivePingSentCount,
        traceReceivedIqResultCount: receivedIqResultCount,
        traceLastInboundAgeSeconds: lastInboundAt === null ? -1 :
          Math.min(MAX_AGE_SECONDS, Math.max(0, Math.round((now() - lastInboundAt) / 1000))),
        traceLastPingSentAgeSeconds: lastPingSentAt === null ? -1 :
          Math.min(MAX_AGE_SECONDS, Math.max(0, Math.round((now() - lastPingSentAt) / 1000)))
      }
    },
    stop() { active = false }
  }
}

