# SingleTick V8.16 — version-correct paired-identity recovery (unverified)

## Evidence from user V8.15 diagnostic

After scanning a QR on the test phone, V8.15 reported `pairSuccessSeen:true`, `newLoginSeen:true`, `credentialUpdateCount:1`, `credentialSaveFailed:false`, and `515 registration_restart`. However, it stopped with `registration_state_unavailable` because its `registeredCredentialsOnDisk` check was false.

**That check was incorrect for official Baileys 7.0.0-rc14.** Inspection of the upstream tagged source found:

- `configureSuccessfulPairing` emits a partial credentials update containing `me`, `account`, and `signalIdentities`, **not** `registered:true` (`src/Utils/validate-connection.ts`).
- The fresh auth structure initializes `registered:false` (`src/Utils/auth-utils.ts`).
- The socket selects its **login** payload based on whether `creds.me` exists (`src/Socket/socket.ts`), not on the `registered` flag.

The QR event therefore may have been properly saved, yet our gate blocked a valid post-pairing reconnect. This was a *local logic error*, not proof the server rejected the account.

## V8.16 changes

- Determines eligibility to resume from a saved paired identity: an account identity, its `me.id`, and nonempty Signal identity list.
- Still merges `creds.update` into the existing Baileys state and waits for durable disk writes before the 515 restart.
- Reloads auth state from app-private storage after 515; attempts exactly one new socket when paired identity exists.
- Renames the report boolean to `pairedCredentialsOnDisk` to avoid implying Baileys' `registered` flag must become true.
- Adds an offline integration test using the **pinned official** `@whiskeysockets/baileys@7.0.0-rc14` `useMultiFileAuthState`, demonstrating that `me/account/signalIdentities` can be persisted and reloaded while `registered` remains false.
- Uses isolated application ID `com.singletick.v8.qrdiag816`; previous installed builds are unchanged.

## Safety and limits

This build is a **pairing diagnostic only**. It does not read/send chats or media or implement selective HOLD, groups, delayed receipts, or a master switch. Offline tests cannot verify a live WhatsApp login, and WhatsApp does not officially support this client.

Avoid further tests on a primary WhatsApp account; repeated unofficial linking may risk restrictions. If you decide on one controlled attempt with a disposable account, keep the app foregrounded, phone/PC on trusted Wi-Fi, and privately display the QR on your PC. After scan, let the automatic single 515 reconnect happen without pressing Resume or generating a second QR. Wait one minute and share **Show safe connection diagnostics** only. Do not send the QR or temporary QR URL.

A successful result requires `sessionConnected:true` and `phase:connected`. Merely seeing `pairSuccessSeen:true` or `pairedCredentialsOnDisk:true` is not proof of a completed login.
