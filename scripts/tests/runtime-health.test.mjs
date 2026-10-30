import test from 'node:test'
import assert from 'node:assert/strict'
import { schedulerLagMs, createRuntimeHealthTracker, safeAndroidPowerSnapshot } from '../runtime-health.mjs'

test('scheduler lag is clamped, monotonic and rejects invalid samples', () => {
  assert.equal(schedulerLagMs(1000), 0)
  assert.equal(schedulerLagMs(1300), 300)
  assert.equal(schedulerLagMs(600), 0)
  assert.equal(schedulerLagMs(5000000), 3600000)
  assert.throws(() => schedulerLagMs(NaN))
  assert.throws(() => schedulerLagMs(1000, 0))
})

test('Android health samples are fresh, bounded and privacy-safe', () => {
  const raw = {
    sampledAt: 200000,
    screenInteractive: false,
    deviceIdleMode: false,
    wakeLockHeld: true,
    batteryOptimizationExempt: false,
    samples: 7,
    account: 'private-auth-token',
    otherSensitiveField: 'DO_NOT_LEAK'
  }
  const report = safeAndroidPowerSnapshot(raw, 205000)
  assert.equal(report.androidProbeFresh, true)
  assert.equal(report.androidScreenInteractive, false)
  assert.equal(report.androidWakeLockHeld, true)
  assert.equal(report.androidSampleAgeSeconds, 5)
  assert.doesNotMatch(JSON.stringify(report), /DO_NOT_LEAK|private-auth-token/)
  assert.equal(safeAndroidPowerSnapshot(raw, 230000).androidProbeFresh, false)
  assert.equal(safeAndroidPowerSnapshot(raw, 230000).androidScreenInteractive, 'unknown')
  assert.equal(safeAndroidPowerSnapshot(raw, 230000).androidHealthSamples, 7)
  assert.equal(safeAndroidPowerSnapshot(raw, 230000).androidWakeLockHeld, 'unknown')
  assert.equal(safeAndroidPowerSnapshot(null).androidProbeFresh, false)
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
