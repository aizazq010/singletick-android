# SingleTick V8.17 — bounded 408 recovery and truthful live-state reporting

## Evidence from V8.16

The user confirmed a successful QR pairing, a subsequent `515` restart, and a connected session. On the next manual `resume` attempt V8.16 reported `phase:connected` after 3 seconds without any new QR. About 192 seconds later it reported `phase:disconnected`, `closeCode:408`, `reason:connection_timeout`, with its paired credentials still saved.

This proves **pairing and credential persistence**, not long-term connection stability. V8.16 also incorrectly kept `sessionConnected:true` after closing, because it tracked "ever connected" rather than current state.

## What V8.17 changes

- Sets `sessionConnected:false` immediately on socket close, while `everConnected:true` records a historical successful login.
- Exposes bounded, safe diagnostics: `connectionOpenCount`, `lastConnectedSeconds`, `automaticReconnectCount`, `automaticRecoverySuccessCount`, and `lastDisconnectStatus`.
- On a `408` and **only if paired credentials exist**, saves and reloads app-private auth, waits 2, 5, or 10 seconds, then constructs a fresh Baileys socket. Caps at **three** automatic timeout recoveries per user-started session. It never generates a QR during those recoveries.
- Preserves normal one-time `515` registration restart and explicitly stops on a `401` or on recovery failure.
- Keeps the in-memory privacy-safe transport classifier active across recovered sockets. No raw messages, numbers, JIDs, keys, or QR are written to diagnostics.
- Adds pure offline regression tests for timeout recovery policy and exhaustion, alongside the existing pinned Baileys credential-storage integration test.
- Remains an isolated experimental Android diagnostic APK (`com.singletick.v8.qrdiag817`).

## Limitations and safe testing

This build does **not** implement sending/receiving WhatsApp messages, groups, media, selective HOLD, or a master switch. It does not automatically start WhatsApp when the phone boots. A stable session is not guaranteed. A repeated `408` could reflect a deeper transport or protocol issue; bounded reconnection is containment, not a root-cause repair.

As each diagnostic APK has a distinct package ID, V8.17 cannot read V8.16's private credentials. Do not keep re-linking a primary WhatsApp account. If you independently choose to run a controlled live test, use a disposable WhatsApp account on trusted Wi-Fi. It requires one new QR scan in V8.17. Once paired, leave the app foregrounded for 10–15 minutes; after any 408 it should attempt recovery without QR. Share **Show safe connection diagnostics** only, never QR, URL or auth state.

A successful recovery is demonstrated by `automaticReconnectCount:1` or greater, `automaticRecoverySuccessCount:1` or greater, and `phase:connected`. If `recovery_exhausted` appears, stop and inspect the root cause rather than repeat pairing.
