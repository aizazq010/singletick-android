// Monotonic event-loop scheduling health, independent of wall-clock changes.
// Reports only bounded timing counters. Never logs application or user data.
const MAX_LAG_MS = 3600000
const MAX_COUNT = 999999

export function schedulerLagMs(elapsedMs, expectedIntervalMs = 1000) {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(expectedIntervalMs) ||
      expectedIntervalMs <= 0) throw new TypeError('InvalidSchedulerSample')
  return Math.min(MAX_LAG_MS, Math.max(0, Math.round(elapsedMs - expectedIntervalMs)))
}

// performance.now() is CLOCK_MONOTONIC: it does NOT advance while Android
// suspends the CPU, so a suspended process shows ~0 ms "lag". Date.now() does
// advance. Their difference between ticks is the time the process was asleep
// or frozen (V8.20 evidence: 1269 heartbeats in 1944 s with only 74 ms max lag).
export const SUSPEND_GAP_MIN_MS = 20000
export function createRuntimeHealthTracker({ now = () => performance.now(), wallNow = () => Date.now(), intervalMs = 1000 } = {}) {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new TypeError('InvalidInterval')
  let lastTickAt = now()
  let lastWallAt = wallNow()
  let samples = 0
  let maxLagMs = 0
  let lastLagMs = 0
  let stallsOver5s = 0
  let stallsOver25s = 0
  let suspendGapCount = 0
  let maxSuspendGapMs = 0
  let totalSuspendMs = 0
  return {
    // Returns the suspend gap (ms) detected by this tick, 0 if none.
    tick() {
      const current = now()
      const wallCurrent = wallNow()
      const monotonicElapsed = Math.max(0, current - lastTickAt)
      const wallElapsed = wallCurrent - lastWallAt
      lastLagMs = schedulerLagMs(monotonicElapsed, intervalMs)
      lastTickAt = current
      lastWallAt = wallCurrent
      maxLagMs = Math.max(maxLagMs, lastLagMs)
      samples = Math.min(MAX_COUNT, samples + 1)
      if (lastLagMs >= 5000) stallsOver5s = Math.min(MAX_COUNT, stallsOver5s + 1)
      if (lastLagMs >= 25000) stallsOver25s = Math.min(MAX_COUNT, stallsOver25s + 1)
      // A forward wall-clock jump beyond the monotonic time is time spent
      // asleep/frozen. Small NTP corrections stay below the threshold.
      const gap = Number.isFinite(wallElapsed) ? Math.round(wallElapsed - monotonicElapsed) : 0
      if (gap < SUSPEND_GAP_MIN_MS) return 0
      const bounded = Math.min(MAX_LAG_MS * 24, gap)
      suspendGapCount = Math.min(MAX_COUNT, suspendGapCount + 1)
      maxSuspendGapMs = Math.max(maxSuspendGapMs, bounded)
      totalSuspendMs = Math.min(MAX_LAG_MS * 24 * 100, totalSuspendMs + bounded)
      return bounded
    },
    snapshot() {
      return {
        nodeHeartbeatSamples: samples,
        eventLoopLastLagMs: lastLagMs,
        eventLoopMaxLagMs: maxLagMs,
        eventLoopStallsOver5s: stallsOver5s,
        eventLoopStallsOver25s: stallsOver25s,
        lastNodeHeartbeatAgeSeconds: Math.max(0, Math.round((now() - lastTickAt) / 1000)),
        suspendGapCount,
        maxSuspendGapSeconds: Math.round(maxSuspendGapMs / 1000),
        totalSuspendSeconds: Math.round(totalSuspendMs / 1000)
      }
    }
  }
}

// Strictly allowlist device-power fields supplied by the separate Android
// foreground service. Stale/missing samples are explicitly UNKNOWN.
export function safeAndroidPowerSnapshot(raw, atMs = Date.now()) {
  const unknown = {
    androidProbeFresh: false,
    androidSampleAgeSeconds: -1,
    androidScreenInteractive: 'unknown',
    androidDeviceIdle: 'unknown',
    androidWakeLockHeld: 'unknown',
    androidBatteryOptimizationExempt: 'unknown',
    androidHealthSamples: 0,
    androidDeepSleepSeconds: -1
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      !Number.isFinite(raw.sampledAt) || !Number.isFinite(atMs)) return unknown
  const age = Math.round((atMs - raw.sampledAt) / 1000)
  const recordedSamples = Number.isInteger(raw.samples) ?
    Math.min(999999, Math.max(0, raw.samples)) : 0
  // Cumulative CPU-suspend time since this service started (elapsedRealtime
  // minus uptime, from the Java sampler). Kept even when the sample is stale:
  // it is the last known evidence of device sleep.
  const deepSleep = Number.isFinite(raw.deepSleepMs) ?
    Math.min(86400 * 30, Math.max(0, Math.round(raw.deepSleepMs / 1000))) : -1
  if (age < 0 || age > 20) return {
    ...unknown,
    androidSampleAgeSeconds: Math.min(86400, Math.max(0, age)),
    // The last recorded count is useful even when the *state* is stale.
    // Never present stale screen/wake/battery fields as current readings.
    androidHealthSamples: recordedSamples,
    androidDeepSleepSeconds: deepSleep
  }
  const safeBool = value => typeof value === 'boolean' ? value : 'unknown'
  return {
    androidProbeFresh: true,
    androidSampleAgeSeconds: age,
    androidScreenInteractive: safeBool(raw.screenInteractive),
    androidDeviceIdle: safeBool(raw.deviceIdleMode),
    androidWakeLockHeld: safeBool(raw.wakeLockHeld),
    androidBatteryOptimizationExempt: safeBool(raw.batteryOptimizationExempt),
    androidHealthSamples: recordedSamples,
    androidDeepSleepSeconds: deepSleep
  }
}
