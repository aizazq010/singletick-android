# SingleTick V8.14 — upstream engine comparison (unverified)

## Why this exists

One controlled official WhatsApp Web QR link **succeeded** on the test account. SingleTick V8.13 on the same account produced a QR challenge, but the app observed only **2 incoming frames**, **0 notification frames**, **no pair-success**, and ended with **408** (timeout). Therefore, new-device linking is possible with the official client, while this unofficial client's registration fails.

V8.14 compares **two official published Baileys versions** offline (6.7.23 and 7.0.0-rc14), then packages only **7.0.0-rc14** into an isolated Android diagnostic app. It preserves the V8.13 safe trace logic and adds QR-page and handshake counters.

We reviewed upstream [Baileys PR #2765](https://github.com/WhiskeySockets/Baileys/pull/2765), which rotates the ADV secret after `companion_reg_refresh`. It remains **unmerged** and addresses an event our V8.13 report did **not** observe. We did **not** bundle that patch or any unreviewed third-party fork.

## Safety and scope

- The build does **not** send, receive, or read messages, apply HOLD rules, or suppress receipts.
- The live WhatsApp connection starts only by tapping Start QR pairing. No automated retry loops.
- Raw trace XML is consumed and discarded in memory. The **safe diagnostics** dialog shows only allowlisted counts and booleans; QR URL, phone number, messages, keys, and raw packets are not shown.
- A temporary QR URL is hosted over local HTTP on a private home LAN with a random secret path and is sensitive. Never post or screenshot the URL or QR code. Keep the app open for the test.
- This is an **unofficial linked-device client**. WhatsApp does not support it and warns about account restrictions. Use a disposable test account; do not continue pairing the primary account to troubleshoot.

## What the safe report means

| Field | Meaning |
| --- | --- |
| `qrSeen` | Baileys supplied a QR challenge |
| `qrRenderCount` | Number of QR challenges converted into PNG images |
| `qrPageViews` | Number of authenticated local webpage GETs (includes auto refresh) |
| `lastQrAgeSeconds` | Age of the most recently rendered QR at report time; -1 means none |
| `traceRecvFrames` | Count of recognized incoming XML trace envelopes |
| `pairDeviceSeen` | Initial pairing-ref IQ received from server |
| `traceErrorIqFrames` | Count of incoming IQ error envelopes (not their private content) |
| `traceNotificationFrames` | Count of incoming notification envelopes |
| `companionRegRefreshSeen` | Whether the upstream suspected refresh event was received |
| `pairSuccessSeen` | Whether a pair-success protocol tag was observed |
| `sessionRegistered` | Whether the Android client actually registered |

`false` does not definitively prove the server never sent an event. A report with `traceRecvFrames:0` is inconclusive for the event classifier. An official QR linking control that works is not proof this unofficial engine can or will link.

## Installation and one controlled test

1. Download the V8.14 APK artifact from the successful GitHub Actions run and extract it. Install **SingleTick V8.14 Engine Compare**; unique package ID `com.singletick.v8.qrdiag814` will leave previous prototypes and official WhatsApp intact.
2. If you choose to test, use **a disposable WhatsApp account** on the official primary phone. Keep V8.14 open in the foreground, connect PC and phone to the same trusted LAN, and turn off VPN.
3. Tap **Start QR pairing (PC display)**, then **Copy PC QR URL**, paste it directly into the PC browser address bar, and immediately scan the displayed QR in official WhatsApp > Linked devices > Link a device.
4. After one success or failure, tap **Show safe connection diagnostics**. Share that dialog only. Stop the service. Do not restart or keep retrying if WhatsApp rejects the session.
5. If it reaches `restart_required` with `sessionRegistered:true`, **Resume saved session** once may complete a valid 515 registration restart. Otherwise, do not attempt a blind resume.

## Verification boundary

GitHub Actions checks pinned engine imports, WebSocket/crypto/storage offline checks, QR-display and trace-counter tests, Android APK compilation and packaging. **No successful live WhatsApp pairing is asserted by those tests.** Our original requirement for a standalone Android messenger with individual/group chats, links, all media, HOLD list, and master switch remains future work contingent on a safe and reliable connection.
