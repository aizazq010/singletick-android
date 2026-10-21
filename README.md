# SingleTick V8.5.1 — Native dependency fix

**Cloud compilation passed. Runtime execution on a physical phone is still unverified.**

The V8.5 Node self-test installed successfully but reported `{"ok":false,"startupError":"IllegalStateException"}`, before any JavaScript checks ran. Inspection of the actual V8.5 APK showed that `libnode.so` links against `libc++_shared.so`, yet the latter was missing from the APK.

V8.5.1 now packages the 16 KB-aligned Android C++ shared runtime from NDK 27 with `libnode.so` and `libsingletick_runtime.so`. The GitHub Actions workflow rejects APKs that omit any of these files. The JNI loader now reports the failed library stage instead of only `IllegalStateException`.

- Verified build: https://github.com/aizazq010/singletick-android/actions/runs/39637954240
- Package ID: `com.singletick.v8.nodefix` (separate from both V8.4 and V8.5)
- App label: **SingleTick V8.5.1 Node Fix**
- Scope: only the **offline** Node crypto/timer/loopback smoke test; **Baileys and WhatsApp are not included**
- Phone test: tap **Run offline Node runtime test**, wait 10–15 seconds, then tap **Read offline Node report**. Keep the existing app and session data intact.
- Safety: the runtime is a pinned third-party binary, not independently audited; do not disable Play Protect to force installation.

---

# SingleTick V8.5 — Android native Node offline diagnostic

**Build verified; phone runtime execution NOT YET verified.** This is an experimental standalone Android **runtime self-test** app. It is not a WhatsApp client.

## What changed from V8.4

- A real ARM64 Node.js 24.22.0 mobile library (`libnode.so`) is packaged with its matching JNI bridge.
- A dedicated Android `:smoke` foreground short-service runs a bundled JavaScript self-test when requested by the user. It tests SHA-256 cryptography, timers, and loopback TCP without accessing WhatsApp.
- Results are stored as private app data in `node-smoke-data/runtime-smoke.json` and displayed by **Read offline Node report**.
- The old foreground service/network notification test remains available.
- The V8.5 Android application ID is `com.singletick.v8.nodesmoke`. It **does not replace** the V8.4 `com.singletick.v8.servicecheck` application, so you should not uninstall the old app.
- No WhatsApp credentials, chat history, pairing codes, contact IDs or Baileys engine are bundled.

## Verified build

GitHub Actions run: https://github.com/aizazq010/singletick-android/actions/runs/39633320229

The build checks that: (a) the downloaded archive SHA-256 matches the pinned digest; (b) `libnode.so` is AArch64 ELF with 16 KB page alignment; (c) the JNI compilation succeeds using C++20 and Android NDK 27; (d) the built APK has the V8.5 package name; and (e) the APK includes both libraries and the offline script.

Source of mobile Node: https://github.com/fogtape/nodejs-mobile/releases/tag/v24.22.0-0 (community build, not provided or independently audited by Meta/OpenAI). The release file `nodejs-mobile-android-24.22.0-0.zip` is pinned to `9b068f4ad4c755f26c04b31883c536f037a4831e6575847a699cdf5fa72dde25`.

## Test procedure on a disposable device

1. Do not uninstall V8.4. V8.5 is a separate application named **SingleTick V8.5 Node Test**.
2. Launch V8.5 and select **Run offline Node runtime test**.
3. Wait 10 seconds, then select **Read offline Node report**.
4. If `ok:true` with crypto, timer and loopback success, the embedded Node runtime has passed its first phone-level self-test. Otherwise save the non-sensitive report; avoid sharing private app data.
5. Play Protect may flag debug-signed test builds. Do not disable Play Protect to force an installation.

This probe does not prove long-term background stability, websocket functionality, WhatsApp linking or selective delivery-receipt behavior. The next phase is a separately reviewed Baileys engine bundle after the phone-level Node runtime passes.

## Safety boundaries

- The third-party runtime is SHA-pinned for download integrity; hash verification is not equivalent to a complete security audit.
- No WhatsApp sessions, chat records, keys, numbers or link codes should be committed to GitHub.
- GitHub Actions artifacts expire after seven days. The private source repository remains available.
