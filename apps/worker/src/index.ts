import fs from 'node:fs'
import path from 'node:path'
import { loadEnv, isDryRun, setSetting, WORKER, waapCliResolution } from '@autopilot/core'
import { ensureLogin, syncPolicy, syncBalances } from './sync'
import { processRules } from './rules'
import { notify } from './notify'

const root = loadEnv()
const PID_FILE = path.join(root, 'agent.pid')

function writePidFile(): void {
  fs.writeFileSync(PID_FILE, String(process.pid))
  const cleanup = () => {
    try { fs.unlinkSync(PID_FILE) } catch {}
  }
  process.on('exit', cleanup)
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => { cleanup(); process.exit(0) })
  }
}

async function main(): Promise<void> {
  writePidFile()
  console.log(`[worker] starting (pid ${process.pid}) — DRY_RUN=${isDryRun()}`)
  console.log(`[worker] waap-cli via: ${waapCliResolution()}`)

  // login + initial sync (no tx logic yet)
  const { evm, sui } = await ensureLogin()
  console.log(`[worker] agent wallet EVM=${evm}${sui ? ` SUI=${sui}` : ''}`)
  await syncPolicy()
  await syncBalances(evm, sui)
  await setSetting('worker.dryRun', String(isDryRun()))
  await setSetting('worker.startedAt', new Date().toISOString())

  // official 24/7 pattern: 60s startup cooldown before ANY transaction logic
  console.log(`[worker] startup cooldown ${WORKER.startupCooldownMs / 1000}s before tx logic...`)
  await new Promise((r) => setTimeout(r, WORKER.startupCooldownMs))
  console.log('[worker] cooldown complete — entering main loop (every 30s)')
  await notify(`🚀 Autopilot worker started (${isDryRun() ? 'DRY RUN' : 'LIVE'}) — agent ${evm}`)

  let running = false
  let tick = 0
  const loop = async () => {
    if (running) return // a send-tx awaiting Telegram approval can outlast the interval
    running = true
    try {
      await processRules(evm)
      if (tick % 10 === 0) {
        // lightweight sync every ~5 min
        await syncPolicy()
        await syncBalances(evm, sui)
      }
      await setSetting('worker.lastTickAt', new Date().toISOString())
    } catch (e) {
      console.error('[worker] loop iteration failed (continuing):', e)
    } finally {
      tick++
      running = false
    }
  }

  await loop()
  setInterval(loop, WORKER.loopIntervalMs)
}

main().catch((e) => {
  console.error('[worker] fatal startup error:', e)
  process.exit(1)
})
