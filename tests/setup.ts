import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(__dirname, '..')
const dbFile = path.join(root, 'data', 'autopilot-test.db')

process.env.DATABASE_URL = `file:${dbFile}`
process.env.PRIVILEGE_ENC_KEY = 'test-privilege-enc-key-not-a-secret'
process.env.DRY_RUN = 'true'
process.env.RPC_URL_SEPOLIA = 'http://127.0.0.1:8545'
process.env.RPC_URL_BASE_SEPOLIA = 'http://127.0.0.1:8545'
process.env.RPC_URL_ETHEREUM = 'http://127.0.0.1:8545'
process.env.RPC_URL_BASE = 'http://127.0.0.1:8545'
process.env.RPC_URL_ARBITRUM = 'http://127.0.0.1:8545'
process.env.RPC_URL_OPTIMISM = 'http://127.0.0.1:8545'
process.env.RPC_URL_POLYGON = 'http://127.0.0.1:8545'
process.env.RPC_URL_BSC = 'http://127.0.0.1:8545'
process.env.RPC_URL_LINEA = 'http://127.0.0.1:8545'
process.env.RPC_URL_SUI = 'http://127.0.0.1:8545'

fs.mkdirSync(path.dirname(dbFile), { recursive: true })
for (const suffix of ['', '-journal', '-wal', '-shm']) {
  try {
    fs.unlinkSync(dbFile + suffix)
  } catch {}
}

execSync('npx prisma db push --schema packages/core/prisma/schema.prisma --skip-generate', {
  cwd: root,
  stdio: 'pipe',
  env: { ...process.env, DATABASE_URL: `file:${dbFile}` },
})
