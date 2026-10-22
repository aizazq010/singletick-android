# SingleTick V8.9 — Android experimental linked-device pilot

**Not a finished WhatsApp client. This experiment requires explicit user initiation and a disposable WhatsApp test account.**

## What changed
- Builds on V8.8, whose **offline Baileys + WebSocket + app-private storage** diagnostics passed on an actual Android ARM64 phone.
- Packages \`whatsapp-link-pilot.mjs\` into the existing private Android dependency ZIP.
- Launches it in an independent Android **:whatsapppilot** process via the embedded Node JNI runtime and a foreground notification.
- A new pairing screen takes an international number in digits-only format. Node requests a linking code **only when Baileys emits a QR-ready update**. No number, pairing code or auth keys are logged.
- Reads a small JSON state report from the application's private files directory. Pairing code is displayed to the account owner in the UI; never share screenshots containing the code.
- Auth state is stored in \`getFilesDir()/wa-pilot/auth_info/\`, Android application-private storage, with backup disabled. It is **not included in GitHub, APK assets or crash reports**.
- The **Stop** action requests graceful shutdown through a private stop marker. This diagnostic has no chat UI, message sending or delivery-receipt HOLD logic.
- New package ID \`com.singletick.v8.linkpilot\`, so it won't overwrite the earlier experimental APK.

## Steps on a disposable account
1. Install the APK only if Android permits normal installation; never disable Play Protect.
2. Keep the official WhatsApp test account online during linking. Open SingleTick V8.9; tap **Start WhatsApp pairing**.
3. Supply the test account's international number with country code but without \`+\` or spaces. It is **not** sent to GitHub.
4. Tap **Check WhatsApp connection status / code**. When \`pairing_code_ready\` is shown, type the code in WhatsApp → Linked devices → Link with phone number.
5. Watch for \`connected\`. Server acceptance of a pairing-code request is **not** successful registration.
6. If \`registration_restart\`/515 appears, wait for the service to stop and restart the pilot to resume the saved session. If 401/408/428 or another error occurs, record only the phase/reason/code **without posting private pairing codes**.
7. Tap **Stop WhatsApp pairing service** when finished.

## Limits and risks
- Baileys is an unofficial WhatsApp protocol client. It may stop working, cause account restriction, or conflict with WhatsApp policies. Never test with a primary account or rely on it for urgent messages.
- The registration state machine is minimal. It intentionally avoids uncontrolled reconnection loops; encrypted message synchronization and delivery receipts are **not implemented**.
- Session storage uses Baileys' \`useMultiFileAuthState\` for prototyping, not a production-grade encrypted keystore implementation.
- The pinned third-party Android Node runtime is not independently security-audited.
- Debug signing is not stable across cloud builds; package IDs differ to avoid accidental downgrade/signature conflicts. Uninstalling deletes local credentials for that package.

## Test gates
- **Cloud**: pinned Android runtime, offline dependency import, archive integrity, source syntax, compile, APK contents
- **Phone (unverified until tested)**: foreground service starts; code displays; WhatsApp registers; connection stays open; stop/restart restores session
- **Later**: encryption session recovery, selective receipt HOLD, media, group support, true background reliability, independent security review.
