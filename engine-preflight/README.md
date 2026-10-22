# V8.6 — offline Baileys dependency preflight

The V8.5.1 Android ARM64 Node runtime passed a **real phone test** on October 22, 2026: SHA-256, timer, loopback TCP all succeeded. It had no Baileys bundle.

This experimental branch adds a non-Android CI check for installing and importing Baileys 7.0.0-rc14 under Node 24 without creating a WhatsApp socket, reading messages, or generating any linking code. It is a **dependency compatibility gate**, not Android deployment or functioning single-tick messaging.

The next gates are:
1. Create a locked dependency tree, audit native modules and package into private app assets.
2. Test the exact bundle under the Android ARM64 Node runtime **offline** (native dependencies and module resolution).
3. Integrate the Android foreground service, restricted loopback API, and registration state machine.
4. Only then test WhatsApp pairing, encryption sessions, receipt behavior, and background recovery on an expendable test account.

Do not commit auth_info, session data, contact identifiers, pairing codes, local tokens, or message logs. Do not bypass Play Protect. The V8.5.1 APK remains unchanged on main.
