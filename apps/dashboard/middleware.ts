import { NextRequest, NextResponse } from 'next/server'
import {
  DASHBOARD_AUTH_COOKIE,
  evaluateDashboardAccess,
} from './lib/dashboardAccess'

/**
 * The dashboard API can move real money (rules, privileges, policy requests)
 * and has no login of its own — so it must only ever be reachable from this
 * machine, and never driven cross-site from another tab. Two defenses:
 *
 *  1. Localhost-only: the dev/start scripts bind to 127.0.0.1; this rejects
 *     any request whose Host isn't local (backstop if started on 0.0.0.0).
 *
 *  2. Cross-site write protection (CSRF / DNS-rebinding): a malicious site you
 *     visit in the same browser can POST to http://localhost:3000/api/* — the
 *     Host header is still "localhost", so the bind/host check alone wouldn't
 *     stop it. We reject any mutating request (POST/PUT/PATCH/DELETE) that the
 *     browser marks as cross-site (Sec-Fetch-Site) or whose Origin isn't local.
 *
 * DASHBOARD_ALLOW_REMOTE=true turns off those localhost checks. That flag is
 * fail-closed: remote mode refuses every /api request unless DASHBOARD_API_TOKEN
 * is set, and then requires that token (Bearer, x-dashboard-token, or the
 * HttpOnly session cookie from POST /api/auth). Those vars are loaded from the
 * repo-root .env in next.config.mjs — Next.js would otherwise ignore that file
 * and middleware would stay in localhost-only mode.
 */
export function middleware(req: NextRequest) {
  const decision = evaluateDashboardAccess({
    method: req.method,
    path: req.nextUrl.pathname,
    host: req.headers.get('host') ?? '',
    origin: req.headers.get('origin'),
    fetchSite: req.headers.get('sec-fetch-site'),
    authorization: req.headers.get('authorization'),
    dashboardTokenHeader: req.headers.get('x-dashboard-token'),
    cookieToken: req.cookies.get(DASHBOARD_AUTH_COOKIE)?.value ?? null,
  })
  if (!decision.ok) {
    return new NextResponse(decision.message, { status: decision.status })
  }
  return NextResponse.next()
}

export const config = {
  matcher: '/api/:path*',
}
