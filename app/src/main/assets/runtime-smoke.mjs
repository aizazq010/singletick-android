// Offline, disposable runtime probe: never accesses WhatsApp or private contacts.
// Reports contain only platform/version and success flags.
import { writeFileSync, renameSync } from 'node:fs'
import { randomBytes, createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer, connect } from 'node:net'

const report = {
  schema: 1, ok: false,
  node: process.versions.node,
  mobile: process.versions.mobile || null,
  platform: process.platform, arch: process.arch,
  steps: []
}
function save() {
  writeFileSync('runtime-smoke.json.tmp', JSON.stringify(report) + '\n', {mode: 0o600})
  renameSync('runtime-smoke.json.tmp', 'runtime-smoke.json')
}
async function test(name, fn) {
  try {
    await fn()
    report.steps.push({name, ok: true})
  } catch (error) {
    report.steps.push({name, ok: false, error: error?.constructor?.name || 'Error'})
    save()
    throw error
  }
}
save()
try {
  await test('crypto', () => {
    if (createHash('sha256').update(randomBytes(32)).digest().length !== 32)
      throw new Error('crypto mismatch')
  })
  await test('timer', async () => { await sleep(25) })
  await test('loopback', async () => {
    const server = createServer(socket => socket.end('ok'))
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      const answer = await new Promise((resolve, reject) => {
        const socket = connect(server.address().port, '127.0.0.1')
        let text = ''
        socket.setTimeout(4000, () => socket.destroy(new Error('timeout')))
        socket.on('data', b => text += b.toString('utf8'))
        socket.once('end', () => resolve(text))
        socket.once('error', reject)
      })
      if (answer !== 'ok') throw new Error('loopback mismatch')
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  })
  report.ok = report.steps.every(s => s.ok)
  save()
} catch {
  process.exitCode = 1
}
