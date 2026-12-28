export const DASHBOARD_ALLOWED_ORIGINS = new Set([
  'https://qms-recurring-dashboard.vercel.app',
  'https://qms-recurring-agent.vercel.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
])

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
}

const HOSTNAME_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i

export type CorsEnv = Record<string, string | undefined>

function originFromHost(host: string | undefined): string | null {
  const value = host?.trim().toLowerCase()
  if (!value || value.includes('/') || value.includes(':') || !HOSTNAME_RE.test(value)) return null
  return `https://${value}`
}

function originsFromList(raw: string | undefined): string[] {
  if (!raw) return []
  const origins: string[] = []
  for (const part of raw.split(',')) {
    const value = part.trim()
    if (!value) continue
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
      if (url.origin !== value.replace(/\/$/, '')) continue
      origins.push(url.origin)
    } catch {
      // Ignore malformed configured origins.
    }
  }
  return origins
}

export function allowedOrigins(env: CorsEnv = process.env): Set<string> {
  const origins = new Set(DASHBOARD_ALLOWED_ORIGINS)
  for (const host of [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    const origin = originFromHost(host)
    if (origin) origins.add(origin)
  }
  for (const origin of originsFromList(env.DASHBOARD_ALLOWED_ORIGINS)) {
    origins.add(origin)
  }
  return origins
}

export function originAllowed(origin: string | null | undefined, env: CorsEnv = process.env): boolean {
  if (!origin) return true
  if (allowedOrigins(env).has(origin)) return true
  try {
    const url = new URL(origin)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    )
  } catch {
    return false
  }
}
