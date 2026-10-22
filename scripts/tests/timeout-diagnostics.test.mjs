import test from 'node:test'
import assert from 'node:assert/strict'
import { createTimeoutTracker } from '../timeout-diagnostics.mjs'
test('timeout report shows whether code was received before disconnect', () => {
  let now = 1000
  const d = createTimeoutTracker(() => now)
  d.registered(false)
  d.event('auth_loaded');d.event('socket_started');d.event('connecting')
  d.update();d.event('qr_seen');d.event('pairing_requested')
  now += 60100
  d.event('connection_closed')
  const s = d.snapshot()
  assert.equal(s.elapsedSeconds,60)
  assert.equal(s.sawQr,true)
  assert.equal(s.requestedCode,true)
  assert.equal(s.issuedCode,false)
  assert.equal(s.connectedOnce,false)
  assert.equal(s.lastStage,'connection_closed')
})
test('report is whitelisted, bounded, and excludes sensitive fields',()=>{
  const d = createTimeoutTracker(() => 0)
  d.registered(true)
  d.event('pairing_code_issued')
  assert.equal(d.snapshot().registeredAtStart,true)
  assert.equal(d.snapshot().issuedCode,true)
  for(let i=0;i<10010;i++)d.update()
  assert.equal(d.snapshot().connectionUpdates,10000)
  assert.throws(()=>d.event('phone:923001234567'))
  assert.equal(JSON.stringify(d.snapshot()).includes('923001234567'),false)
  assert.deepEqual(Object.keys(d.snapshot()),[
    'lastStage','elapsedSeconds','connectionUpdates','registeredAtStart',
    'sawQr','requestedCode','issuedCode','connectedOnce'
  ])
})
