import path from 'node:path'
import fs from 'node:fs'
import dotenv from 'dotenv'

/** Walk up from cwd to find the repo root (the package.json with "workspaces"). */
export function findRepoRoot(start = process.cwd()): string {
  let dir = start
  for (let i = 0; i < 10; i++) {
    const pkg = path.join(dir, 'package.json')
    if (fs.existsSync(pkg)) {
      try {
        const json = JSON.parse(fs.readFileSync(pkg, 'utf8'))
        if (json.workspaces) return dir
      } catch {}
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return start
}

let loaded = false
/** Load the repo-root .env exactly once, regardless of which app we run from. */
export function loadEnv(): string {
  const root = findRepoRoot()
  if (!loaded) {
    dotenv.config({ path: path.join(root, '.env') })
    if (!process.env.DATABASE_URL) {
      // sqlite relative URLs resolve against the schema file location
      process.env.DATABASE_URL = 'file:../../../data/autopilot.db'
    }
    fs.mkdirSync(path.join(root, 'data'), { recursive: true })
    loaded = true
  }
  return root
}

export function isDryRun(): boolean {
  return (process.env.DRY_RUN ?? 'true').toLowerCase() !== 'false'
}
