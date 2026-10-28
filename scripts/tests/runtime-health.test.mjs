import test from 'node:test'
import assert from 'node:assert/strict'
import { schedulerLagMs, createRuntimeHealthTracker } from '../runtime-health.mjs'

test('scheduler lag is clamped, monotonic and rejects invalid samples', () => {
  assert.equal(schedulerLagMs(1000), 0)
  assert.equal(schedulerLagMs(1300), 300)
  assert.equal(schedulerLagMs(600), 0)
  assert.equal(schedulerLagMs(5000000), 3600000)
  assert.throws(() => schedulerLagMs(NaN))
  assert.throws(() => schedulerLagMs(1000, 0))
})

test('runtime health distinguishes ordinary ticks and long scheduling pauses', () => {
  let now = 0
  const health = createRuntimeHealthTracker({ now: () => now })
  now = 1002
  health.tick()
  now = 7602
  health.tick()
  now = 34602
  health.tick()
  now = 35602
  health.tick()
  now += 2500
  assert.deepEqual(health.snapshot(), {
    nodeHeartbeatSamples: 4,
    eventLoopLastLagMs: 0,
    eventLoopMaxLagMs: 26000,
    eventLoopStallsOver5s: 2,
    eventLoopStallsOver25s: 1,
    lastNodeHeartbeatAgeSeconds: 3
  })
})
