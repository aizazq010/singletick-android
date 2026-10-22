# SingleTick V8.10.2 — WA Web version + 408 diagnostic APK

Based on V8.10.1 experimental linking pilot, after a physical-device test of V8.10 displayed WhatsApp's *couldn't connect, something went wrong* and 408 `connection_timeout`.

**Change 1: protocol version check.** Before the WhatsApp Web socket is started, Baileys' `fetchLatestWaWebVersion()` is called with a 12-second lookup timeout and validated version triple. The bundled version is not silently used as fallback. This addresses a **candidate** cause documented by [Baileys issue #2679](https://github.com/WhiskeySockets/Baileys/issues/2679), not a guaranteed fix.

**Change 2: safe on-screen diagnostics.** The **Show safe connection diagnostics** button includes only phase, close code, reason, elapsed seconds, handshake milestone, QR-seen, pairing-requested, registered-state boolean, and selected WhatsApp Web version. Do not share a screenshot of the *normal* code screen while a pairing code is present. No phone numbers, codes, or auth keys are shown by the safe diagnostic.

- New independent package ID: `com.singletick.v8.linkdiag102`; does **not** import credentials from V8.10 or V8.10.1.
- Existing registered session's resume is supported only within this package. User-initiated; no automatic restart loops.
- Retains embedded Android ARM64 Node 24, Baileys 7.0.0-rc14 and the prior background service implementation.
- Foreground service compilation does not prove phone-level authentication.
- Uses experimental debug signing and unaudited third-party binaries: don't bypass Android Play Protect.
- Only test on a disposable account; do not repeatedly generate linking codes; stop all older SingleTick/Termux sockets for that test account first.
- Chats, media, HOLD and release-on-reply are not present.

**If a new test still ends in 408:** copy the **safe** report. Interpret milestone/waWebVersion and compare the result with Android's network and background behavior. Do not delete/clear current session state unless needed for a deliberate retry.
