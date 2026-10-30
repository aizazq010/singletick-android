// Monotonic event-loop scheduling health, independent of wall-clock changes.
// Reports only bounded timing counters. Never logs application or user data.
const MAX_LAG_MS = 3600000
const MAX_COUNT = 999999

export function schedulerLagMs(elapsedMs, expectedIntervalMs = 1000) {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(expectedIntervalMs) ||
      expectedIntervalMs <= 0) throw new TypeError('InvalidSchedulerSample')
  return Math.min(MAX_LAG_MS, Math.max(0, Math.round(elapsedMs - expectedIntervalMs)))
}

export function createRuntimeHealthTracker({ now = () => performance.now(), intervalMs = 1000 } = {}) {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new TypeError('InvalidInterval')
  let lastTickAt = now()
  let samples = 0
  let maxLagMs = 0
  let lastLagMs = 0
  let stallsOver5s = 0
  let stallsOver25s = 0
  return {
    tick() {
      const current = now()
      lastLagMs = schedulerLagMs(Math.max(0, current - lastTickAt), intervalMs)
      lastTickAt = current
      maxLagMs = Math.max(maxLagMs, lastLagMs)
      samples = Math.min(MAX_COUNT, samples + 1)
      if (lastLagMs >= 5000) stallsOver5s = Math.min(MAX_COUNT, stallsOver5s + 1)
      if (lastLagMs >= 25000) stallsOver25s = Math.min(MAX_COUNT, stallsOver25s + 1)
    },
    snapshot() {
      return {
        nodeHeartbeatSamples: samples,
        eventLoopLastLagMs: lastLagMs,
        eventLoopMaxLagMs: maxLagMs,
        eventLoopStallsOver5s: stallsOver5s,
        eventLoopStallsOver25s: stallsOver25s,
        lastNodeHeartbeatAgeSeconds: Math.max(0, Math.round((now() - lastTickAt) / 1000))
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
    androidHealthSamples: 0
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      !Number.isFinite(raw.sampledAt) || !Number.isFinite(atMs)) return unknown
  const age = Math.round((atMs - raw.sampledAt) / 1000)
  const recordedSamples = Number.isInteger(raw.samples) ?
    Math.min(999999, Math.max(0, raw.samples)) : 0
  if (age < 0 || age > 20) return {
    ...unknown,
    androidSampleAgeSeconds: Math.min(86400, Math.max(0, age)),
    // The last recorded count is useful even when the *state* is stale.
    // Never present stale screen/wake/battery fields as current readings.
    androidHealthSamples: recordedSamples
  }
  const safeBool = value => typeof value === 'boolean' ? value : 'unknown'
  return {
    androidProbeFresh: true,
    androidSampleAgeSeconds: age,
    androidScreenInteractive: safeBool(raw.screenInteractive),
    androidDeviceIdle: safeBool(raw.deviceIdleMode),
    androidWakeLockHeld: safeBool(raw.wakeLockHeld),
    androidBatteryOptimizationExempt: safeBool(raw.batteryOptimizationExempt),
    androidHealthSamples: recordedSamples
  }
}
