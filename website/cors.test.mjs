import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const port = 4179
const child = spawn('npx', ['tsx', 'website/server.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
  stdio: 'ignore',
})

async function waitFor() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`)
      if (res.ok) return
    } catch {}
    await delay(250)
  }
  throw new Error('website server did not start')
}

try {
  await waitFor()
  const denied = await fetch(`http://127.0.0.1:${port}/api/stats`, {
    headers: { Origin: 'https://evil.example' },
  })
  assert.equal(denied.status, 403)

  const allowed = await fetch(`http://127.0.0.1:${port}/api/stats`, {
    headers: { Origin: 'http://127.0.0.1:4173' },
  })
  assert.equal(allowed.status, 200)
  const body = await allowed.json()
  assert.equal(body.ok, true)
  assert.equal(body.live, true)
  assert.equal(body.chainId, 19480)
  assert.equal(typeof body.totalPlans, 'number')
  console.log('website cors/stats tests passed')
} finally {
  child.kill('SIGTERM')
}
