import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useMultiFileAuthState } from '@whiskeysockets/baileys'
import { applyCredentialUpdate, hasPairedIdentity } from '../link-policy.mjs'

test('Baileys 7 QR pairing identity survives file auth persistence without registered=true', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'singletick-v816-identity-'))
  try {
    const store = await useMultiFileAuthState(folder)
    assert.equal(store.state.creds.registered, false)
    assert.equal(hasPairedIdentity(store.state.creds), false)
    const pairSuccessUpdate = {
      me: { id: '123456789@s.whatsapp.net', lid: '987654321@lid' },
      account: { accountSignatureKey: Buffer.from([1, 2, 3]) },
      signalIdentities: [{ identifier: { name: 'test' }, identifierKey: Buffer.from([4, 5, 6]) }],
      platform: 'Chrome'
    }
    assert.equal(applyCredentialUpdate(store.state.creds, pairSuccessUpdate), true)
    assert.equal(store.state.creds.registered, false)
    await store.saveCreds()
    const restored = await useMultiFileAuthState(folder)
    assert.equal(restored.state.creds.registered, false)
    assert.equal(hasPairedIdentity(restored.state.creds), true)
    assert.equal(restored.state.creds.me.id, pairSuccessUpdate.me.id)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
