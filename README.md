# SingleTick V8.4 — Isolated Android service install check

**This private GitHub repository builds an experimental Android foreground-service diagnostic APK, NOT a WhatsApp messaging client.** Do not link any WhatsApp account to it or expect HOLD/single-tick operation.

## Why this APK is different

A previously shared `app-debug.apk` was blocked on the phone with `App not installed as package conflicts with an existing package`. Android requires APK updates to use the same signing certificate as the app already installed under that application ID.

To prevent replacing or uninstalling the existing app, this test package uses a **new** install identity:

- Application ID: `com.singletick.v8.servicecheck`
- Visible app label: **SingleTick V8 Service Test**
- Version code: **4**
- Previous test application ID: `com.singletick.v8.foundation` (not changed or uninstalled).

The Java/Gradle namespace remains `com.singletick.v8.foundation`; it does **not** determine the installed application ID. This change has intentionally not migrated WhatsApp credentials or state.

## What it can and cannot test

The APK contains a foreground service with a separate `:engine` process, notification, network-status monitoring and diagnostic screens. It **does not contain** Baileys, native Node.js `libnode.so`, JNI runtime, encrypted WhatsApp sessions, text/media chats, or selective receipt controls. The larger V8.4 development source is preserved separately.

Play Protect may still warn about an APK built with a temporary debug signing key; this warning is separate from the package conflict. **Do not disable Play Protect or force installation to complete a test.**

## Building

Open the repository's [GitHub Actions page](https://github.com/aizazq010/singletick-android/actions), choose the latest successful run named *SingleTick V8.4 isolated service APK*, and download the artifact **SingleTick-V8-4-Isolated-Service-Debug-APK**. The workflow compiles the app using Android SDK 35 and Gradle 8.9, then uses Android's `aapt` tool to assert the installed package identity before uploading the debug APK. A green build verifies compilation and package identity, **not** device installation or WhatsApp compatibility.

No previous app should be uninstalled. This is a private experimental build and is not a finished SingleTick product.
