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
