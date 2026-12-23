/**
 * Dashboard API access control.
 *
 * Local mode (default): localhost Host + CSRF/Origin checks, no login.
 * Remote mode (DASHBOARD_ALLOW_REMOTE=true): fail closed unless
 * DASHBOARD_API_TOKEN is configured, then require that token on every
 * /api request (Authorization Bearer, x-dashboard-token, or session cookie).
 */

export const DASHBOARD_AUTH_COOKIE = 'dashboard_session'
export const AUTH_LOGIN_PATH = '/api/auth'

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function isLocalHostValue(host: string): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/.test(host.toLowerCase())
}

export function dashboardAllowRemote(): boolean {
  return process.env.DASHBOARD_ALLOW_REMOTE === 'true'
}

export function configuredDashboardToken(): string | undefined {
  const token = process.env.DASHBOARD_API_TOKEN?.trim()
  return token ? token : undefined
}

export interface AccessRequest {
  method: string
  path: string
  host: string
  origin: string | null
  fetchSite: string | null
  authorization: string | null
  dashboardTokenHeader: string | null
  cookieToken: string | null
}

export interface AccessDecision {
  ok: boolean
  status: number
  message: string
}

function deny(status: number, message: string): AccessDecision {
  return { ok: false, status, message }
}

const ALLOW: AccessDecision = { ok: true, status: 200, message: 'ok' }

/** Constant-time equality for equal-length strings; length mismatch is still scanned. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length)
  let diff = a.length === b.length ? 0 : 1
  for (let i = 0; i < len; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0
    const cb = i < b.length ? b.charCodeAt(i) : 0
    diff |= ca ^ cb
  }
  return diff === 0
}

export function extractPresentedToken(req: AccessRequest): string | null {
  const auth = req.authorization?.trim()
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth)
    if (m?.[1]) return m[1].trim()
  }
  if (req.dashboardTokenHeader?.trim()) return req.dashboardTokenHeader.trim()
  if (req.cookieToken?.trim()) return req.cookieToken.trim()
  return null
}

export function tokenMatches(presented: string | null, expected: string): boolean {
  if (!presented) return false
  return timingSafeEqualString(presented, expected)
}

function isAuthLogin(path: string, method: string): boolean {
  const p = path.split('?')[0]
  return p === AUTH_LOGIN_PATH && (method === 'GET' || method === 'POST')
}

/**
 * Evaluate whether an /api request may proceed. Pure so unit tests can cover
 * remote fail-closed auth without spinning up Next.js.
 */
export function evaluateDashboardAccess(req: AccessRequest): AccessDecision {
  if (dashboardAllowRemote()) {
    const expected = configuredDashboardToken()
    if (!expected) {
      return deny(
        403,
        'Forbidden: DASHBOARD_ALLOW_REMOTE=true requires DASHBOARD_API_TOKEN to be configured'
      )
    }
    // Login endpoint authenticates itself (POST body / GET status).
    if (isAuthLogin(req.path, req.method)) return ALLOW
    const presented = extractPresentedToken(req)
    if (!tokenMatches(presented, expected)) {
      return deny(401, 'Unauthorized: dashboard API token required')
    }
    return ALLOW
  }

  if (!isLocalHostValue(req.host)) {
    return deny(403, 'Forbidden: dashboard API is localhost-only')
  }

  if (MUTATING.has(req.method)) {
    const fetchSite = req.fetchSite
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return deny(403, 'Forbidden: cross-site request')
    }
    if (req.origin) {
      try {
        if (!isLocalHostValue(new URL(req.origin).host)) {
          return deny(403, 'Forbidden: cross-origin request')
        }
      } catch {
        return deny(403, 'Forbidden: malformed origin')
      }
    }
  }

  return ALLOW
}
