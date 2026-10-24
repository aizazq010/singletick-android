# SingleTick V8.12 — one-time QR pairing on a private Wi-Fi network

V8.11 on a physical Android phone generated a pairing code under Baileys 6.7.23 but official WhatsApp displayed "Something went wrong"; the app timed out after 144 seconds (408) with no registered session. V8.10.1 had instead been rejected before the QR challenge with 401. **V8.12 tests QR authentication separately from phone-number pairing.** It does not claim QR will succeed.

## Isolation

- Independent Android app: `com.singletick.v8.qrpilot812`, label **SingleTick V8.12 QR Link Test**.
- Engine: pinned Baileys 6.7.23 on Android ARM64 Node 24.22.0.
- Previous app installations, saved pairing data and the existing official WhatsApp PC session are not modified.
- QR mode does not collect a phone number or call `requestPairingCode`.
- WhatsApp auth keys and session credentials remain in this app's private data; nothing is uploaded to GitHub.
- The temporary **QR itself is sensitive**. Anyone who obtains it while valid could attempt to link a device.

## One-time setup test

1. Only use an authorized disposable WhatsApp account. Do not bypass Android Play Protect if it blocks the experimental debug APK.
2. Connect the Android phone and PC to the **same trusted private Wi-Fi**. Disable VPN for this test. Do not use public/shared Wi-Fi.
3. Open V8.12, run **Run offline transport and storage test** and verify the offline report first.
4. Tap **Start QR pairing (PC display)**. After a few seconds tap **Copy PC QR URL** (or read it under **Check WhatsApp connection status / QR URL**).
5. On the PC, open that private `http://192.168.x.x:port/token` URL. The page refreshes automatically as WhatsApp rotates its QR challenge. Keep both devices online and the Android foreground service active.
6. On the official WhatsApp phone, open **Linked devices → Link a device** and scan the live QR displayed on the PC.
7. Back in V8.12, check the status. If it says `restart_required` with 515 after a successful QR scan, tap **Resume saved session** once. Do not keep making pairing attempts.
8. Send only **Show safe connection diagnostics** to the assistant if linking fails. Never share the PC QR URL, QR image, auth state, active pairing code, or the normal status screen containing a private URL.
9. Tap **Stop WhatsApp pairing service** when the test is finished. The QR page then becomes unavailable.

**Important:** The temporary PC page uses HTTP on the local LAN and is not encrypted end-to-end. It is bound only to a detected private LAN IPv4 address, uses an unpredictable 96-bit token, has no network logs, carries no session key file, and automatically stops with the Android service. Use only your own trusted Wi-Fi. The QR code is ephemeral but should still be treated like a password.

## What the experiment can establish

If QR pairs while phone-number pairing failed with the same Baileys version, the failure is more likely specific to the pairing-code registration path. If QR also fails, we should investigate protocol and server compatibility before building further features. A successful QR link would **not** prove stable background operation, selective HOLD, group support, chat UI or media behavior; those remain planned.

The CI workflow runs offline local QR access tests, validates dependencies, compiles the Android APK and verifies its contents. It does not connect to WhatsApp or prove that the Android phone can receive an incoming LAN connection.
