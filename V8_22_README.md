# SingleTick V8.22 — self-healing link

Package `com.singletick.app` (permanent), signed with the fixed experimental key
`app/singletick-debug.keystore` (public password, sideload-testing only). Later builds
install OVER this one and keep the pairing. V8.22 itself needs ONE fresh QR pairing
(new package); older `com.singletick.v8.*` test apps are separate and can be removed.

What changed vs V8.21
- Engine rewrites its report every 15 s in every state; the app compares the report's
  age to the clock. Older than 90 s = "ENGINE NOT RUNNING" (status line + dialog banner).
- If the link was active but the engine is dead (e.g. phone cleared recent apps), opening
  the app resumes it automatically. A deliberate Stop or a 401 disables this.
- After Android reports the network is back, retries wait at most 5 s for 2 minutes
  (V8.21 waited the full 60 s after one failed attempt).
- Lifecycle log is now a readable summary: restarts, offline periods, CPU deep sleep,
  Doze/screen counts, then the last 30 events with times.

Known limits (unchanged): no chat UI, no HOLD/receipt engine, no media yet. Clearing
recent apps may still kill the service on some phones; lock the app card in recents and
allow auto-start for it in the phone's own settings.
