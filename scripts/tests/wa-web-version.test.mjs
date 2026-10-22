import test from 'node:test'
import assert from 'node:assert/strict'
import { validatedWebVersion, readableWebVersion } from '../wa-web-version.mjs'
test('accepts version triple from WhatsApp Web version response', () => {
  const numbers = [2,3000,1042466098]
  assert.deepEqual(validatedWebVersion({version:numbers}),numbers)
  assert.equal(readableWebVersion(numbers),'2.3000.1042466098')
})
test('rejects malformed / untrusted version responses', () => {
  for (const response of [null,{}, {version:[2,3000]}, {version:[2,3000,'1']},
    {version:[2,0,1]}, {version:[3,3000,1]}, {version:[2,3000,-1]},
    {version:[2,3000,4294967296]}, {version:[2,3000,1,2]}]) {
    assert.throws(()=>validatedWebVersion(response))
  }
})
