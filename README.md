# SingleTick Android — V8 cloud build

**Status: experimental source/build project. Not a working WhatsApp client.**

This private repository tracks SingleTick's Android packaging effort. The initial cloud build is a deliberately **UI-only, offline diagnostic APK**. It cannot pair WhatsApp, hold delivery receipts, or replace WhatsApp. Future transport integration requires a compatible Android Node native runtime, security review, and device verification.

### What the first build proves
It checks Android Gradle Plugin configuration, SDK compilation, Android app packaging, and produces a debug APK through GitHub Actions.

**Security:** Do not commit WhatsApp `auth_info`, `state`, pairing codes, local tokens, message histories or phone numbers. This project has no credentials in its repository.

The original full V8.3 research source is retained separately; this first repository commit is a reduced build checkpoint, not the full V8.3 transport engine.
