# SingleTick V8.10 — Experimental standalone link + saved-session resume

**Purpose:** Android APK that can attempt Baileys linked-device pairing using the embedded Node.js engine, and resume a registered session after 515 registration restart. This is a research client, not a working HOLD receipt client.

## Improvements over V8.9 pilot
- User-controlled **Start WhatsApp pairing**, **Resume saved session**, **Check connection status / code**, **Stop WhatsApp service**.
- The pairing phone digits are removed from the short-lived app-private config immediately after reading, including invalid config paths.
- Explicit \`mode=link\` and \`mode=resume\` policy; resume fails safely when there is no previously registered credential.
- 515 is displayed as restart-required **only with registered credentials**; retries remain user-controlled. No automatic repeated linking or socket overlap.
- Connection diagnostics provide only phase, bounded reason, HTTP/WebSocket close code and, during pairing, the confidential linking code to the device owner.
- New package ID \`com.singletick.v8.linkpilot10\` avoids overwriting earlier debug-signed pilots. That also means V8.9 credentials will **not** be transferred to V8.10 automatically.

## Testing & safety
- Unit tests verify link/resume request validation and 515 classification.
- GitHub Actions checks Node syntax and the embedded Android APK's runtime / dependency bundle.
- Physical-device validation is still required for pairing, credential persistence, 515 restart, 401/408/428, background connectivity, and reconnect rules.
- Stop and resume do not clear or revoke auth automatically.
- Only use a disposable WhatsApp account. Do not share screenshots containing pairing codes or WhatsApp keys.
- Debug APK and third-party mobile Node binary are not independently security audited. Do not disable Play Protect to install.
- There is no chat UI, file/media support, selective HOLD or release-on-reply feature in this pilot.

## Scope boundary
A successful APK compilation **does not mean** real WhatsApp pairing works. A server-acknowledged linking-code request **does not mean** a device has registered. \`connected\` should be confirmed on the phone and cross-checked with WhatsApp's linked devices list.
