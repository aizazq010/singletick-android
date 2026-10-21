# SingleTick Android — V8 cloud build

**Status: experimental source/build checkpoint. Not a functional WhatsApp client.**

This private GitHub repository holds a minimal **UI-only diagnostic Android APK** for verifying the GitHub Actions Android build pipeline. It does not yet include the complete SingleTick V8.3 research project; that source remains in the previously provided archive.

The diagnostic APK **cannot** pair WhatsApp, receive messages, or hold delivery receipts. It uses no WhatsApp credentials or unofficial network protocol.

### Cloud build

1. Open the **Actions** tab and choose **Android UI-only debug APK**.
2. Open the latest successful run and download artifact **SingleTick-UI-only-debug-APK**.
3. The APK is a build/environment check only. Do not test WhatsApp on it.

### Next engineering gate

Import and audit the complete V8.3 Android/Baileys source, then obtain a compatible Android ARM64 native Node runtime, compile an embedded-engine APK, and test registration + HOLD on a disposable device/account.

**Security:** Never commit `auth_info`, WhatsApp `state`, pairing codes, message histories, tokens, real phone numbers or local secrets.
