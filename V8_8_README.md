# SingleTick V8.8 — offline Android transport and storage diagnostic

V8.7 passed on a real Android ARM64 phone: \`baileys-import\`, \`pino-import\`, crypto, WebCrypto and streams all returned true. V8.8 extends that same embedded Node probe (Baileys 7.0.0-rc14, Node 24.22.0) without accessing WhatsApp.

## Added checks
- **Private random-data write, rename, read and unlink**, inside app-private storage. It rejects group/world readable data. This does *not* create WhatsApp keys.
- **WebSocket echo and ping/pong** between client and listener both bound to \`127.0.0.1\`. This does not connect to the internet or WhatsApp.
- **Event-loop heartbeat** for a short interval. This does *not* demonstrate long-running background reliability.

## Install/testing boundaries
- App ID: \`com.singletick.v8.transportprobe\`; it does not replace V8.7.
- Debug-signed, experimental build; install only if Android security checks permit normally. Do not override Play Protect.
- The report is stored in the private app data folder at \`baileys-preflight/baileys-import-report.json\` (legacy filename), and can be read via the app button.
- No account pairing, chats, delivery receipt changes, WhatsApp keys, or server connections exist in this APK.

Next engineering milestone after a physical-device \`ok:true\`: implement a secure durable Baileys service and a clear user-controlled pairing UI, then test carefully on a disposable WhatsApp account. That milestone will need full reconnection/session/receipt validation; Android import success alone is not sufficient.
