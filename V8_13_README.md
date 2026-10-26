# SingleTick V8.13 — safe QR protocol-event diagnostic

V8.12 displayed a QR, WhatsApp reported "Couldn't link device", and Baileys 6.7.23 ended with **408** after **135 seconds**, with `sessionRegistered:false`. This build is an **investigative instrument only**. It does not implement messages, receipts, HOLD, or a WhatsApp pairing fix.

## Purpose

The upstream Baileys issue https://github.com/WhiskeySockets/Baileys/issues/2737 reports a post-scan `companion_reg_refresh` event that may not receive the protocol response needed to complete device registration. V8.13 uses the already-tested 6.7.23 engine and actively classifies its **incoming trace envelope** in memory. It discards XML and all raw logs synchronously. It writes only four allowlisted values to the private diagnostic report:

- `traceRecvFrames`: bounded count of parsed `recv xml` envelopes;
- `traceNotificationFrames`: bounded count of notification envelopes;
- `companionRegRefreshSeen`: whether a `notification type="companion_reg_refresh"` envelope was observed;
- `pairSuccessSeen`: whether a `pair-success` tag was observed.

No raw trace XML, WhatsApp JIDs, phone numbers, chat content, QR challenges or session keys are persisted in these fields or shown by **Show safe connection diagnostics**. Pairing QR URL is still a sensitive temporary local URL and is **excluded from safe diagnostics**.

**A false value is not proof that WhatsApp never sent the event**. The classifier may miss unexpected formatting, and a scan may be rejected before the event. Only compare reports after an actual QR scan. Network and session startup can produce frame counts without a completed scan.

## Install and test

1. Download and unzip artifact **SingleTick-V8-13-Safe-QR-Protocol-Diagnostic-APK** from the V8.13 GitHub Actions successful run.
2. Install on an ARM64 Android phone; app label **SingleTick V8.13 QR Event Check**. Unique package `com.singletick.v8.qrdiag813` preserves V8.12 and your official WhatsApp sessions.
3. Use a disposable test WhatsApp account. On a trusted home LAN with PC and Android on the same router (VPN off), launch V8.13 and choose **Start QR pairing (PC display)**.
4. Press **Copy PC QR URL**, open it directly in the PC browser address bar, and scan its live QR with official WhatsApp > Linked devices > Link a device. Never share the QR or temporary URL.
5. When official WhatsApp shows success or failure, open **Show safe connection diagnostics** and share **only that dialog**, not the URL/status view. Stop the pairing service afterwards.
6. If a `515` registration restart appears **and** `sessionRegistered:true`, tap **Resume saved session** once and recheck status.

## Interpretation

- `companionRegRefreshSeen:true`, `pairSuccessSeen:false`, `sessionRegistered:false`: consistent with the cited Baileys regression; still not a definitive protocol root-cause proof.
- `pairSuccessSeen:true` and `sessionRegistered:false`: pairing handshake progressed; investigate auth persistence and restart behavior.
- `traceRecvFrames:0`: instrument did not see a recognized incoming trace envelope; results inconclusive and needs correction.
- `companionRegRefreshSeen:false` with frames captured: the event was not seen by this classifier. Do not infer that it was absent on the server.
- `sessionRegistered:true`, `connected`: pairing succeeded experimentally; messaging, HOLD and background stability remain unverified.

## Important limitations

This is an unofficial Baileys linked-device client. WhatsApp protocol changes and account restrictions can block it. This build must not be interpreted as a workaround for WhatsApp's linking controls. Repeated pairing retries are not recommended. All offline checks and APK compilation are CI checks; **live linking is not validated by the build**. The temporary QR page uses unencrypted local HTTP on a trusted network and must never be published.
