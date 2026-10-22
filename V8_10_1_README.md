# SingleTick 8.10.1 — linking 408 diagnosis

This branch follows one Android V8.10 linking attempt that displayed a code, failed with WhatsApp's "Something went wrong", then reported 408 timeout. **It does not claim to repair all registration failures.**

Root-cause candidate documented by Baileys maintainers/users:
- https://github.com/WhiskeySockets/Baileys/issues/2679 : bundled and fetchLatestBaileysVersion() WA Web version was stale, even when QR/code generation succeeded. Passing the separately obtained fetchLatestWaWebVersion() version fixed pairing for the reporter.
- Other recent Baileys reports indicate post-QR protocol changes and 408 may still arise independent of version.

Changes:
- Before creating a Baileys socket, retrieve **fetchLatestWaWebVersion()** and validate its three-integer version triple. No silent fallback to an outdated bundled version. If version lookup times out or returns invalid data, fail without generating a new pairing code.
- Minimal non-sensitive lifecycle state: elapsed seconds, QR received, pairing requested, whether authentication has reached registered, final milestone, selected Web version.
- Same Baileys rc14 and Android Node 24.22.0 as prior prototype.
- New isolated package \`com.singletick.v8.linkpilot101\` to avoid debug signing conflicts. V8.10 sessions stay in V8.10; this pilot does not import them.
- No account secrets, phone numbers, pairing codes or chat contents in CI test logs.
- No selective HOLD, chat UI or reliable message sync in this build.

**Use only with a disposable account and only if installation passes Android security protections.** If a linking code is displayed, never share it or an unredacted status screenshot. The status fields listed above can be safely transcribed.
