import { NextRequest, NextResponse } from 'next/server'

/**
 * The dashboard API can move real money (rules, privileges, policy requests)
 * and has no login of its own — so it must only ever be reachable from this
 * machine. The dev/start scripts already bind to 127.0.0.1; this middleware is
 * the backstop in case the server is ever started on a public interface.
 *
 * For a real multi-user deployment (e.g. Vercel + Postgres), replace this with
 * proper authentication — do NOT just set DASHBOARD_ALLOW_REMOTE.
 */
export function middleware(req: NextRequest) {
  if (process.env.DASHBOARD_ALLOW_REMOTE === 'true') return NextResponse.next()
  const host = (req.headers.get('host') ?? '').toLowerCase()
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
  if (!local) {
    return new NextResponse('Forbidden: dashboard API is localhost-only', { status: 403 })
  }
  return NextResponse.next()
}

export const config = {
  matcher: '/api/:path*',
}
