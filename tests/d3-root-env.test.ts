// W1 regression: D-3 remote dashboard auth must honour DASHBOARD_ALLOW_REMOTE /
// DASHBOARD_API_TOKEN set in the repo-root .env (the documented config file).
// Starts `next start` WITHOUT those vars in the process env and asserts an
// unauthenticated /api/rules request is refused.
import { spawn, execSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '..')
const dash = path.join(root, 'apps', 'dashboard')
const envFile = path.join(root, '.env')
const port = process.env.D3_TEST_PORT ?? '15704'
const token = 'w1-dummy-token-for-local-test'

let server: ChildProcess | undefined
let envBackup: string | null = null
let wroteEnv = false

async function waitForLogin(base: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(base + '/login')
      return
    } catch {
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  throw new Error(`dashboard did not start on ${base}`)
}

describe('W1 D-3: middleware honours repo-root .env remote auth', () => {
  beforeAll(async () => {
    execSync('npx prisma db push --schema packages/core/prisma/schema.prisma --skip-generate', {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env, DATABASE_URL: 'file:../../../data/autopilot.db' },
    })
    if (!fs.existsSync(path.join(dash, '.next', 'BUILD_ID'))) {
      execSync('npx next build', { cwd: dash, stdio: 'pipe' })
    }
    if (fs.existsSync(envFile)) envBackup = fs.readFileSync(envFile, 'utf8')
    fs.writeFileSync(
      envFile,
      [
        'DATABASE_URL="file:../../../data/autopilot.db"',
        'DASHBOARD_ALLOW_REMOTE=true',
        `DASHBOARD_API_TOKEN=${token}`,
        '',
      ].join('\n')
    )
    wroteEnv = true

    const childEnv = { ...process.env }
    delete childEnv.DASHBOARD_ALLOW_REMOTE
    delete childEnv.DASHBOARD_API_TOKEN
    server = spawn('npx', ['next', 'start', '-H', '127.0.0.1', '-p', port], {
      cwd: dash,
      env: childEnv,
      stdio: 'ignore',
    })
    await waitForLogin(`http://127.0.0.1:${port}`)
  }, 180_000)

  afterAll(() => {
    server?.kill('SIGTERM')
    if (wroteEnv) {
      if (envBackup == null) fs.rmSync(envFile, { force: true })
      else fs.writeFileSync(envFile, envBackup)
    }
  })

  it('refuses /api/rules without a token when remote auth is set only in root .env', async () => {
    const base = `http://127.0.0.1:${port}`
    const noTok = await fetch(base + '/api/rules', { headers: { Host: `localhost:${port}` } })
    const withTok = await fetch(base + '/api/rules', { headers: { Authorization: `Bearer ${token}` } })
    const auth = await (await fetch(base + '/api/auth')).json()
    expect(auth.remote).toBe(true)
    expect(noTok.status).toBe(401)
    expect(withTok.status).toBe(200)
  })
})
