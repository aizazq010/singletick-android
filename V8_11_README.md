# SingleTick V8.11 — isolated legacy Baileys pairing test

**Purpose:** distinguish the observed V8.10.1 `401 logged_out` rejection **before the QR challenge** from a regression or incompatibility specific to Baileys v7.0.0-rc14. On the phone the WA Web version resolved, but it never obtained a QR nor registered; the official WhatsApp Linked Devices page showed only the existing PC.

This APK packages **Baileys 6.7.23**, the earlier engine used successfully in one independent rc14-vs-6.7.23 report (WhiskeySockets/Baileys issue #2248). That report is a clue, **not a verified fix** for this phone/account.

## Isolation and safety
- Package ID: `com.singletick.v8.baileys623`. Existing V8.10/V8.10.1/V8.10.2 apps and their private credentials remain untouched.
- Android ARM64 Node 24.22.0. Separate experimental debug APK, disposable test WhatsApp account only.
- One user-initiated pairing test at a time; no reconnection loops and no background contact/message operations. Do not bypass Play Protect warnings.
- Live WA Web version is fetched before any socket is created. `isLatest: false` or errors are rejected rather than silently using a stale bundled version.
- On-screen diagnostic includes only connection stage, seconds elapsed, selected web version and pinned engine version, QR/code requested booleans and 401/408/515 status; codes, numbers and credentials stay in app-private storage. **Do not share the normal status screen while it displays a pairing code.**
- If registration returns 515 restart required, the existing **Resume saved session** action can be used once. Do not clear app data automatically.
- The test does not implement chats, group messages, media, HOLD or receipt withholding. These remain planned.
- This legacy version is strictly a compatibility experiment. Do not treat it as production-safe or a long-term supported engine.

## What success would mean
After installation, test offline engine first. If the Android runtime works, pair once with an **authorized disposable WhatsApp account**, keeping official WhatsApp online. If the link opens and shows in Linked Devices, the regression hypothesis is strengthened, but stability and security remain unverified. If it still disconnects before a QR or code, send only the **safe connection diagnostics**. The existing PC link must remain untouched.

CI performs an offline module import check, validates the pinned 6.7.23 version and creates a separate APK. CI cannot prove actual WhatsApp pairing or phone runtime behavior.
