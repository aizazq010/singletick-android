import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyReceivedTraceLine, createSafePairingTrace, isKeepAlivePingTraceLine } from '../safe-pairing-trace.mjs'

const personallySensitive = '923001234567@s.whatsapp.net'
const privateText = 'DO_NOT_LEAK_PERSONAL_MESSAGE'

function frame(tag, attrs = {}, content = []) {
  return JSON.stringify({
    level: 10,
    msg: 'recv xml',
    recv: { tag, attrs: { ...attrs, from: personallySensitive }, content },
    unrelated: privateText
  }) + '\n'
}

test('detects only the server notification and pair success, not unrelated text', () => {
  const refresh = frame('notification', { type: 'companion_reg_refresh', id: privateText })
  assert.equal(classifyReceivedTraceLine(refresh), 'companion_reg_refresh')
  const pairSuccess = frame('iq', {}, [{tag:'pair-success',content:[{tag:'identity',content:privateText}]}])
  assert.equal(classifyReceivedTraceLine(pairSuccess), 'pair_success')
  assert.equal(classifyReceivedTraceLine(frame('notification', {type:'presence'})), 'notification_other')
  assert.equal(classifyReceivedTraceLine(frame('iq', {type:'result'})), 'frame_other')
  assert.equal(classifyReceivedTraceLine(frame('iq', {}, [{tag:'pair-device'}])), 'pair_device')
  assert.equal(classifyReceivedTraceLine(frame('iq', {type:'error'})), 'error_iq')
  assert.equal(classifyReceivedTraceLine(JSON.stringify({msg:'some other log',recv:{tag:'notification',attrs:{type:'companion_reg_refresh'}}})), null)
  assert.equal(classifyReceivedTraceLine('not json'), null)
  assert.equal(classifyReceivedTraceLine('x'.repeat(131073)), null)
})

test('records only fixed-size counters and booleans, never XML or private fields', () => {
  const events = []
  const sink = createSafePairingTrace(event => events.push(event))
  sink.write(frame('notification', {type:'companion_reg_refresh'}))
  sink.write(frame('notification', {type:'companion_reg_refresh'}))
  sink.write(frame('notification', {type:'presence'}))
  sink.write(frame('iq', {}, [{tag:'pair-success'}]))
  sink.write(frame('iq', {}, [{tag:'pair-device'}]))
  sink.write(frame('iq', {type:'error'}))
  assert.deepEqual(sink.snapshot(), {
    traceRecvFrames: 6,
    traceNotificationFrames: 3,
    companionRegRefreshSeen: true,
    pairSuccessSeen: true,
    pairDeviceSeen: true,
    traceErrorIqFrames: 1,
    traceKeepAlivePingSentCount: 0,
    traceReceivedIqResultCount: 0,
    traceLastInboundAgeSeconds: 0,
    traceLastPingSentAgeSeconds: -1
  })
  assert.deepEqual(events, ['companion_reg_refresh','pair_success'])
  const snapshot = JSON.stringify(sink.snapshot())
  assert.doesNotMatch(snapshot, /923001234567|DO_NOT_LEAK|companion_reg_refresh|pair-success|s.whatsapp.net/)
  sink.stop()
  sink.write(frame('notification', {type:'presence'}))
  assert.equal(sink.snapshot().traceRecvFrames, 6)
})

test('Baileys 6.7.23 trace format reports XML strings without leaking their contents', () => {
  const refreshed = JSON.stringify({
    level:10,msg:'recv xml',
    xml:"<notification from='"+personallySensitive+"' type='companion_reg_refresh' id='123'><companion_reg_refresh /></notification>"
  }) + '\n'
  const success = JSON.stringify({msg:'recv xml', xml:"<iq><pair-success /></iq>"})
  const unrelated = JSON.stringify({msg:'recv xml', xml:"<notification type='presence'><text>companion_reg_refresh and "+privateText+"</text></notification>"})
  assert.equal(classifyReceivedTraceLine(refreshed),'companion_reg_refresh')
  assert.equal(classifyReceivedTraceLine(success),'pair_success')
  assert.equal(classifyReceivedTraceLine(JSON.stringify({msg:'recv xml',xml:'<iq type="set"><pair-device /></iq>'})),'pair_device')
  assert.equal(classifyReceivedTraceLine(JSON.stringify({msg:'recv xml',xml:'<iq type="error"><error code="400" /></iq>'})),'error_iq')
  assert.equal(classifyReceivedTraceLine(unrelated),'notification_other')
})

test('unrecognized and absent trace frames remain inconclusive', () => {
  const sink = createSafePairingTrace()
  sink.write('random bytes and personal data')
  assert.equal(sink.snapshot().traceRecvFrames, 0)
  assert.equal(sink.snapshot().companionRegRefreshSeen, false)
})

test('only keepalive IQ sends and received IQ results increment timing counters', () => {
  let now = 10000
  const sink = createSafePairingTrace(() => {}, () => now)
  const ping = JSON.stringify({ msg:'xml send', xml:
    '<iq to="s.whatsapp.net" id="PRIVATE_ID" xmlns="w:p" type="get"><ping /></iq>' })
  const notPing = JSON.stringify({ msg:'xml send', xml:
    '<iq to="s.whatsapp.net" xmlns="w:p"><private>'+privateText+'</private></iq>' })
  assert.equal(isKeepAlivePingTraceLine(ping), true)
  assert.equal(isKeepAlivePingTraceLine(notPing), false)
  assert.equal(isKeepAlivePingTraceLine(JSON.stringify({ msg:'recv xml', xml: '<iq><ping /></iq>' })), false)
  sink.write(notPing)
  sink.write(ping)
  now = 12000
  sink.write(JSON.stringify({msg:'recv xml',xml:
    '<iq id="PRIVATE_ID" type="result" from="s.whatsapp.net" />'}))
  now = 14500
  const result = sink.snapshot()
  assert.equal(result.traceKeepAlivePingSentCount, 1)
  assert.equal(result.traceReceivedIqResultCount, 1)
  assert.equal(result.traceRecvFrames, 1)
  assert.equal(result.traceLastInboundAgeSeconds, 3)
  assert.equal(result.traceLastPingSentAgeSeconds, 5)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_ID|PRIVATE_MESSAGE|923001234567/)
  sink.stop()
})

