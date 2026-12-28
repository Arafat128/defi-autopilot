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

export function originAllowed(origin: string | null | undefined): boolean {
  if (!origin) return true
  if (DASHBOARD_ALLOWED_ORIGINS.has(origin)) return true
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
