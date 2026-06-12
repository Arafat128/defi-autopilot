import { NextRequest, NextResponse } from 'next/server'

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
 * For a real multi-user deployment (e.g. Vercel + Postgres), replace this with
 * proper authentication — do NOT just set DASHBOARD_ALLOW_REMOTE.
 */
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function isLocalHostValue(host: string): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/.test(host.toLowerCase())
}

export function middleware(req: NextRequest) {
  if (process.env.DASHBOARD_ALLOW_REMOTE === 'true') return NextResponse.next()

  // (1) localhost-only
  const host = req.headers.get('host') ?? ''
  if (!isLocalHostValue(host)) {
    return new NextResponse('Forbidden: dashboard API is localhost-only', { status: 403 })
  }

  // (2) block cross-site writes
  if (MUTATING.has(req.method)) {
    const fetchSite = req.headers.get('sec-fetch-site') // browsers: same-origin | same-site | cross-site | none
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return new NextResponse('Forbidden: cross-site request', { status: 403 })
    }
    // belt-and-suspenders: if an Origin is present it must be a local origin
    const origin = req.headers.get('origin')
    if (origin) {
      try {
        if (!isLocalHostValue(new URL(origin).host)) {
          return new NextResponse('Forbidden: cross-origin request', { status: 403 })
        }
      } catch {
        return new NextResponse('Forbidden: malformed origin', { status: 403 })
      }
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: '/api/:path*',
}
