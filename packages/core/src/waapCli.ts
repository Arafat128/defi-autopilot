import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { findRepoRoot } from './env'

/**
 * Resolve waap-cli without depending on the terminal's PATH (a common Windows
 * pitfall: PowerShell windows opened before `npm i -g` finished don't have the
 * npm global dir in PATH). Preference order:
 *   1. WAAP_CLI_PATH env override
 *   2. the PROJECT-LOCAL package (node_modules in this repo) run via THIS node
 *      binary — works in any terminal, any user profile, Docker
 *   3. the global package's JS entry
 *   4. the npm .cmd shim in %APPDATA%\npm
 *   5. bare `waap-cli` (PATH lookup, last resort)
 * Returns the argv prefix to prepend before the CLI args.
 */
let resolvedCli: string[] | undefined
function resolveCli(): string[] {
  if (resolvedCli) return resolvedCli
  if (process.env.WAAP_CLI_PATH && fs.existsSync(process.env.WAAP_CLI_PATH)) {
    const p = process.env.WAAP_CLI_PATH
    return (resolvedCli = p.endsWith('.js') ? [process.execPath, p] : [p])
  }
  const candidateDirs = [
    findRepoRoot(), // project-local install (preferred)
    path.resolve(__dirname, '..', '..', '..'), // repo root relative to this file
    process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : undefined, // npm global (win)
    process.platform !== 'win32' ? '/usr/local' : undefined,
    process.platform !== 'win32' ? '/usr/local/lib' : undefined,
  ].filter(Boolean) as string[]
  for (const dir of candidateDirs) {
    const entry = path.join(dir, 'node_modules', '@human.tech', 'waap-cli', 'dist', 'index.js')
    if (fs.existsSync(entry)) return (resolvedCli = [process.execPath, entry])
  }
  if (process.platform === 'win32' && process.env.APPDATA) {
    const shim = path.join(process.env.APPDATA, 'npm', 'waap-cli.cmd')
    if (fs.existsSync(shim)) return (resolvedCli = [shim])
  }
  return (resolvedCli = ['waap-cli'])
}

/** Human-readable description of how waap-cli is being invoked (for startup logs). */
export function waapCliResolution(): string {
  return resolveCli().join(' ')
}

export interface CliResult {
  ok: boolean
  json?: any
  raw: string
  stderr: string
  exitCode: number | null
  /** Classified failure mode for send-tx flows */
  failure?: 'denied' | 'timeout' | 'error'
  error?: string
}

/** Quote one arg for cmd.exe / sh. Keeps JSON payloads and hex data intact. */
function quoteArg(arg: string): string {
  if (/^[A-Za-z0-9_\-.:/=+@]+$/.test(arg)) return arg
  if (process.platform === 'win32') {
    return '"' + arg.replace(/"/g, '\\"') + '"'
  }
  return "'" + arg.replace(/'/g, "'\\''") + "'"
}

/** Render the full command for audit logs / dry-run output. */
export function renderCommand(args: string[]): string {
  return ['waap-cli', ...args.map(quoteArg)].join(' ')
}

/**
 * Run waap-cli with --json appended. JSON is parsed from stdout; progress
 * goes to stderr per the CLI contract. `timeoutMs` must exceed the native
 * Telegram approval window (5 min) for send-tx.
 */
export function runWaapCli(args: string[], opts: { timeoutMs?: number } = {}): Promise<CliResult> {
  const timeoutMs = opts.timeoutMs ?? 60_000
  const fullArgs = args.includes('--json') ? args : [...args, '--json']

  return new Promise((resolve) => {
    const [cmd, ...prefix] = resolveCli()
    const argv = [...prefix, ...fullArgs]
    // NEVER use a shell: args are always passed as an array, so no value
    // (recipient, calldata, amount, privilege token) can ever be interpreted
    // by cmd.exe/sh. The preferred resolution runs the CLI's JS entry via this
    // node binary (cmd = node.exe), which spawns fine with shell:false on every
    // platform. A bare-name/.cmd fallback that can't launch shell-less will
    // surface as a clean 'error' via child.on('error') rather than an
    // injectable shell string.
    const child = spawn(cmd, argv, { windowsHide: true })

    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)

    child.stdout.on('data', (d) => (stdout += d.toString()))
    child.stderr.on('data', (d) => (stderr += d.toString()))
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, raw: stdout, stderr, exitCode: null, failure: 'error', error: String(err) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      // Even errors come back as JSON in --json mode, but the stream can
      // contain more than one JSON object (event lines + final result).
      // Parse the LAST valid JSON value found on stdout.
      let json: any
      const trimmed = stdout.trim()
      try {
        json = JSON.parse(trimmed)
      } catch {
        const starts: number[] = []
        for (let i = 0; i < trimmed.length; i++) if (trimmed[i] === '{') starts.push(i)
        for (let i = starts.length - 1; i >= 0; i--) {
          try {
            json = JSON.parse(trimmed.slice(starts[i]))
            break
          } catch {}
        }
      }

      if (timedOut) {
        resolve({ ok: false, json, raw: stdout, stderr, exitCode: code, failure: 'timeout', error: 'waap-cli timed out (approval window exceeded)' })
        return
      }

      const errMsg: string | undefined = json?.error ?? json?.message ?? (code !== 0 ? stderr.trim() || stdout.trim() : undefined)
      if (code === 0 && json !== undefined && !json?.error) {
        resolve({ ok: true, json, raw: stdout, stderr, exitCode: code })
        return
      }

      const lower = (errMsg ?? '').toLowerCase()
      let failure: CliResult['failure'] = 'error'
      if (lower.includes('den') || lower.includes('reject')) failure = 'denied'
      else if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('expired')) failure = 'timeout'
      resolve({ ok: false, json, raw: stdout, stderr, exitCode: code, failure, error: errMsg ?? `waap-cli exited with code ${code}` })
    })
  })
}
