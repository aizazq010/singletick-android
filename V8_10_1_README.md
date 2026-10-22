# SingleTick V8.10.1 — 408 timeout-stage diagnostic

A user observed **disconnected / 408 / connection_timeout** in V8.10 during WhatsApp linking. This build is for **diagnosis**, not an asserted fix.

- Uses separate app ID \`com.singletick.v8.timeoutdiag\` to avoid debug signature conflicts with older packages.
- Records only bounded connection milestones and boolean flags, including whether Baileys observed a QR, requested a code, received a code, or ever connected, plus seconds elapsed before disconnect.
- Captures **only** an error class name, not message text, stack traces, WhatsApp identifiers or server contents.
- Adds **Show safe timeout diagnostics**, omitting phone numbers and pairing codes. The existing status screen can display a secret pairing code for entry into official WhatsApp; do not share screenshots of that screen while a code is present.
- Uses Node.js 24 Android ARM64, Baileys 7.0.0-rc14 and the same embedded third-party runtime as V8.10.
- Temporary phone config is removed even if the JNI launch fails. Auth state remains private to the app, never sent to GitHub.
- Does not automatically reattempt pairing on 408. Unofficial connections may be restricted and excessive requests may worsen linking failures.
- Compiled APK and successful policy tests do not prove live WhatsApp pairing or sustained background connection.
- Test on a disposable account only, don't disable Play Protect, and don't uninstall/clear existing app data unnecessarily.

The report should reveal whether 408 occurred *before code issuance*, *after code issuance*, or *following an actual connected state*. A 408 by itself cannot conclusively identify server behavior, network instability or Android process suspension.
