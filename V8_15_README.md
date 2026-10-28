# SingleTick V8.15 — persist pairing credentials, recover one 515 restart

## Why this build exists

On V8.14, the test phone received WhatsApp's `pair-success`, `pair-device`, and then a normal `515 registration_restart`. Despite that, `sessionRegistered:false` and tapping **Resume saved session** returned `resume_unavailable / no_registered_session`. This identifies a local credential-persistence gap, not an inability to display a QR.

The V8.14 `creds.update` callback ignored its update payload and saved only its existing auth object. V8.15 merges that payload into the in-memory credentials **before** saving, waits for serialized saves, then reloads the auth state from app-private storage when WhatsApp requests 515. If the saved credentials confirm registration, V8.15 opens **exactly one** new socket using those saved credentials; it does not ask the user to scan another QR.

## What changed

- Apply the `creds.update` patch to the auth state before calling `saveCreds`.
- Serialize credential-file writes and flush before the post-pairing restart.
- On 515, re-read app-private credential files and confirm `registered:true` before reconnecting, with a hard limit of one automatic restart per pairing invocation.
- If registration state is absent, stop with `registration_state_unavailable`. If saving fails, report `credential_save_failed`. Never fabricate a successful connection.
- Add safe booleans/counters: `newLoginSeen`, `credentialUpdateCount`, `credentialSaveFailed`, `registeredCredentialsOnDisk`, `post515ReconnectAttempted`, `sessionConnected`. Existing trace/QR counters remain.
- Extend pure JavaScript regression tests for merging a pairing update and limiting 515 retries.
- Use a separate Android package ID (`com.singletick.v8.qrdiag815`) to avoid changing the user's earlier installed experiments.

## Known boundaries

- No live WhatsApp connection is performed by automated CI tests; successful linking is **not** claimed.
- The test build implements no messages, media, group chats, HOLD policy, delayed delivery receipts, or master switch yet.
- This remains an unofficial WhatsApp Web/Baileys client. The account could be restricted. Use only a disposable test WhatsApp account if you elect to make a single controlled pairing attempt.
- Android package isolation means credentials from V8.14 are **not** automatically available to V8.15; a fresh QR is required on V8.15.
- Do not post the QR code, temporary local QR URL, or raw auth files. Share only **Show safe connection diagnostics**.

## Test procedure

1. Download the build artifact from the successful V8.15 GitHub Actions run and install its APK.
2. Keep the V8.15 app running in the foreground; connect PC and phone to the same trusted Wi-Fi, VPN off.
3. If you are using a disposable test account, tap **Start QR pairing (PC display)** and privately open the temporary QR URL on the PC. Scan promptly from official WhatsApp > Linked devices.
4. After the scan, **do not tap Resume** and **do not scan again**. The app should save credentials and automatically reconnect once after a 515.
5. After a minute, tap **Show safe connection diagnostics** and share that dialog only.

If `pairSuccessSeen:true` but `credentialUpdateCount:0` or `registeredCredentialsOnDisk:false`, stop. That requires a code inspection; repeatedly scanning QR will not help.
