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
