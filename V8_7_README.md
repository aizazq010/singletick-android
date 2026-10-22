# SingleTick V8.7 — Android Baileys offline module-import diagnostic

This **does not** connect to WhatsApp or control delivery receipts. It contains an embedded Android Node 24 runtime and a packaged copy of Baileys 7.0.0-rc14 to test Android ARM64 module resolution and native-dependency compatibility.

After the successful V8.5.1 real-phone runtime test and V8.6 Linux CI import check, the next independent checkpoint is to invoke that same Baileys import inside the Android Node runtime. V8.7 starts a distinct Android \`:baileysprobe\` service and writes a minimal no-account report.

- Package: \`com.singletick.v8.baileysprobe\` — does not overwrite the previously installed V8.5.1 app.
- No pairing codes, chat IDs, HOLD receipt state or WhatsApp credentials are included.
- Build: GitHub Actions workflow \`.github/workflows/android-baileys-offline.yml\`.
- Runtime source: pinned third-party mobile Node library used in V8.5.1.
- Installed dependency snapshot: prepared in cloud CI using npm with scripts disabled. Linux native packages may not work on Android; **the purpose of the test is to detect that**, not assume compatibility.
- Source is private; do not upload session data or keys to the repository.

## Phone test (only after Play Protect permits normal installation)

Open **SingleTick V8.7 Baileys Offline**, tap **Run offline Baileys import test**, wait for the notification to disappear, then tap **Read offline Baileys report**. Share only the no-account JSON status, never a WhatsApp code or credential.

\`ok:true\` means crypto/WebCrypto/stream/Pino and Baileys exports are available on Android; it does **not** mean WhatsApp connection, encryption, delivery controls or background recovery have been demonstrated.

If the new test fails, the safe response is to fix the embedded dependency bundle. Do not bypass Play Protect, disable security protections or link a primary WhatsApp account.
