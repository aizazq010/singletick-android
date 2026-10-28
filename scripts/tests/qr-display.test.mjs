import test from 'node:test'
import assert from 'node:assert/strict'
import { choosePrivateLanIp, startQrDisplay } from '../qr-display.mjs'

test('picks a private LAN interface, not loopback or mobile data', () => {
  assert.equal(choosePrivateLanIp({
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    rmnet0: [{ family: 'IPv4', address: '10.1.2.3', internal: false }],
    wlan0: [{ family: 'IPv4', address: '192.168.1.12', internal: false }]
  }), '192.168.1.12')
  assert.equal(choosePrivateLanIp({ eth0: [{ family: 'IPv4', address: '8.8.8.8', internal: false }] }), null)
})

test('the one-time LAN page requires a secret and renders only synthetic QR data', async () => {
  const display = await startQrDisplay({host:'127.0.0.1', token:'offline_test_token'})
  try {
    const denied = await fetch(display.url.replace('offline_test_token','wrong_token'))
    assert.equal(denied.status,404)
    const pending = await fetch(display.url)
    assert.equal(pending.status,200)
    assert.match(await pending.text(),/Waiting for a live QR/)
    await display.updateQr('SYNTHETIC-QR-FOR-OFFLINE-TEST-ONLY-12345')
    const page = await fetch(display.url)
    const html = await page.text()
    assert.match(html,/data:image\/png;base64,/)
    assert.match(page.headers.get('cache-control'),/no-store/)
    assert.doesNotMatch(html,/SYNTHETIC-QR-FOR-OFFLINE-TEST/)
    const stats = display.snapshot()
    assert.equal(stats.qrPageViews, 2)
    assert.equal(stats.qrRenderCount, 1)
    assert.ok(stats.lastQrAgeSeconds >= 0)
    assert.doesNotMatch(JSON.stringify(stats), /offline_test_token|SYNTHETIC-QR/)
  } finally {
    await display.close()
  }
})
