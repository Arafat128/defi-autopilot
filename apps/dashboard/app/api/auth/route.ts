import { NextRequest, NextResponse } from 'next/server'
import {
  configuredDashboardToken,
  DASHBOARD_AUTH_COOKIE,
  dashboardAllowRemote,
  tokenMatches,
} from '@/lib/dashboardAccess'

export const dynamic = 'force-dynamic'

/** Whether remote auth is required, and whether this request already presented a valid token. */
export async function GET(req: NextRequest) {
  const remote = dashboardAllowRemote()
  const expected = configuredDashboardToken()
  if (!remote) {
    return NextResponse.json({ remote: false, required: false, authenticated: true, configured: !!expected })
  }
  if (!expected) {
    return NextResponse.json(
      { remote: true, required: true, authenticated: false, configured: false },
      { status: 403 }
    )
  }
  const cookie = req.cookies.get(DASHBOARD_AUTH_COOKIE)?.value ?? null
  const header = req.headers.get('authorization')
  const bearer = header && /^Bearer\s+(.+)$/i.exec(header.trim())?.[1]?.trim()
  const presented = bearer || req.headers.get('x-dashboard-token') || cookie
  return NextResponse.json({
    remote: true,
    required: true,
    configured: true,
    authenticated: tokenMatches(presented, expected),
  })
}

/** Exchange the shared dashboard token for an HttpOnly session cookie. */
export async function POST(req: NextRequest) {
  if (!dashboardAllowRemote()) {
    return NextResponse.json({ error: 'remote auth is not enabled' }, { status: 400 })
  }
  const expected = configuredDashboardToken()
  if (!expected) {
    return NextResponse.json(
      { error: 'DASHBOARD_ALLOW_REMOTE=true requires DASHBOARD_API_TOKEN' },
      { status: 403 }
    )
  }
  let body: { token?: string } = {}
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid JSON' }, { status: 400 })
  }
  if (!tokenMatches(body.token ?? null, expected)) {
    return NextResponse.json({ error: 'invalid token' }, { status: 401 })
  }
  const res = NextResponse.json({ ok: true })
  res.cookies.set(DASHBOARD_AUTH_COOKIE, expected, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 12,
  })
  return res
}
