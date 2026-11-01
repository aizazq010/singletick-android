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
  let wall = 0
  const health = createRuntimeHealthTracker({ now: () => now, wallNow: () => wall })
  now = 1002; wall = 1002
  health.tick()
  now = 7602; wall = 7602
  health.tick()
  now = 34602; wall = 34602
  health.tick()
  now = 35602; wall = 35602
  health.tick()
  now += 2500
  assert.deepEqual(health.snapshot(), {
    nodeHeartbeatSamples: 4,
    eventLoopLastLagMs: 0,
    eventLoopMaxLagMs: 26000,
    eventLoopStallsOver5s: 2,
    eventLoopStallsOver25s: 1,
    lastNodeHeartbeatAgeSeconds: 3,
    suspendGapCount: 0,
    maxSuspendGapSeconds: 0,
    totalSuspendSeconds: 0
  })
})

test('CPU suspend is invisible to monotonic lag but detected by the wall-clock gap', () => {
  let mono = 0, wall = 1_000_000
  const health = createRuntimeHealthTracker({ now: () => mono, wallNow: () => wall })
  for (let i = 0; i < 5; i++) { mono += 1000; wall += 1000; assert.equal(health.tick(), 0) }
  // Device sleeps 675 s: monotonic clock barely moves, wall clock jumps.
  mono += 1000; wall += 676000
  assert.equal(health.tick(), 675000)
  mono += 1000; wall += 1000
  assert.equal(health.tick(), 0)
  const snap = health.snapshot()
  assert.equal(snap.eventLoopMaxLagMs, 0)           // the V8.20 blind spot
  assert.equal(snap.suspendGapCount, 1)
  assert.equal(snap.maxSuspendGapSeconds, 675)
  assert.equal(snap.totalSuspendSeconds, 675)
})

test('small wall-clock corrections and backwards jumps are not suspend gaps', () => {
  let mono = 0, wall = 5_000_000
  const health = createRuntimeHealthTracker({ now: () => mono, wallNow: () => wall })
  mono += 1000; wall += 1000 + 3000        // 3 s NTP step
  assert.equal(health.tick(), 0)
  mono += 1000; wall -= 60000              // clock set backwards
  assert.equal(health.tick(), 0)
  assert.equal(health.snapshot().suspendGapCount, 0)
})

test('deep-sleep seconds survive a stale sample but no raw fields leak', () => {
  const raw = { sampledAt: 100000, samples: 9, deepSleepMs: 675000, screenInteractive: true, secret: 'DO_NOT_LEAK' }
  const stale = safeAndroidPowerSnapshot(raw, 400000)
  assert.equal(stale.androidProbeFresh, false)
  assert.equal(stale.androidDeepSleepSeconds, 675)
  assert.equal(safeAndroidPowerSnapshot(raw, 105000).androidDeepSleepSeconds, 675)
  assert.equal(safeAndroidPowerSnapshot({ sampledAt: 100000 }, 105000).androidDeepSleepSeconds, -1)
  assert.equal(safeAndroidPowerSnapshot(null).androidDeepSleepSeconds, -1)
  assert.doesNotMatch(JSON.stringify(stale), /DO_NOT_LEAK/)
})
