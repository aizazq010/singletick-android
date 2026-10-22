# SingleTick V8.9 — gated connection-controller foundation

The V8.8 Android app passed Baileys import, private storage, local WebSocket and event loop checks on a physical phone.

This phase implements an **isolated, opt-in connection controller**, not an installable WhatsApp-linked app. It does not start automatically, and its tests use fake sockets only.

- Validates international phone digits and requires explicit opt-in.
- Uses the established Baileys multi-file auth state adapter with an app-private storage root.
- Implements explicit pairing-code retrieval (never written into public diagnostics), connection event state, disconnect codes, and stop without logging out.
- Prevents overlapping starts and ignores connection events from stopped generations.
- Does not silently reconnect, send messages or alter delivery acknowledgements.
- Does not change the existing V8.8 Android APK or stored sessions.

**Remaining before a real-device pairing APK:** wire the controller to Android's isolated runtime service, implement an authenticated in-app IPC for pairing-code display, handle service lifetime/cancellation and reconnect rules, verify receipt and encryption compatibility, and run controlled testing on a disposable account. Do not expose pairing codes, credentials, private tokens or chat contents in GitHub Actions logs.

Run offline tests with \`node --test engine-preflight/tests/connection-controller.test.mjs\`. These tests work without connecting to WhatsApp.
