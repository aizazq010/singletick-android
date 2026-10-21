# SingleTick Android — V8.4 Android service checkpoint

**This repository builds an experimental Android service diagnostic APK, not a working WhatsApp client.**

## What has been integrated

The V8.3 research architecture for an Android-managed service is now expressed as a **separate-process foreground service** in the cloud-built APK, with user-controlled start/stop, notification, network-validation monitoring and on-device read-only checks for embedded Node/JNI/JS assets. The previous UI-only APK did not have a service.

### Deliberately not included

The Baileys research engine, WhatsApp session credentials, Node native `libnode.so`, JNI shared library, JS bundle, text/media chat flows, and selective delivery tick controls are **not in this APK**. Its name is `V8.4 Android service checkpoint`, not a connected SingleTick release.

The original full V8.3 research source and 55 Node tests remain in the standalone development archive; they were **not silently copied into this smaller repository**.

## Build and install

The GitHub Actions workflow `.github/workflows/android-ui-only.yml` runs on pushes to main. Open Actions, choose the latest green run and download artifact `SingleTick-Android-service-debug-APK`. The debug APK uses the same application ID as the previous diagnostic release and increments its version code.

On a test phone: open V8.4; tap **Start Android service test**; optionally grant notification permission; inspect the foreground notification and its validated network status; switch apps and return; tap **Stop service test**. No WhatsApp linking codes or account credentials are involved.

A foreground service is not proof that Android cannot suspend network sockets or prevent disconnects. This build only establishes an installable, controllable Android process and tests network-state callbacks.

## Next

Review and import the full V8.3 source (subject to size and dependency audit), then supply a **verified Android ARM64 Node runtime** for a testable embedded transport build. Conduct real-device WhatsApp linking and HOLD tests only after the native runtime passes independent, offline smoke tests.

Do not upload WhatsApp `auth_info`, session `state`, message histories, pairing codes or contact identifiers.
