import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { originAllowed, SECURITY_HEADERS } from './lib/cors'

function applySecurityHeaders(res: NextResponse, origin: string | null) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.headers.set(key, value)
  }
  res.headers.delete('Access-Control-Allow-Origin')
  if (origin && originAllowed(origin)) {
    res.headers.set('Access-Control-Allow-Origin', origin)
    res.headers.append('Vary', 'Origin')
    // Origin-specific CORS must not be stored by a shared cache.
    res.headers.set('Cache-Control', 'private, no-store')
  }
  return res
}

export function middleware(req: NextRequest) {
  const origin = req.headers.get('origin')
  if (!originAllowed(origin)) {
    const denied = new NextResponse(JSON.stringify({ ok: false, error: 'origin not allowed' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
    return applySecurityHeaders(denied, origin)
  }

  if (req.method === 'OPTIONS') {
    const preflight = new NextResponse(null, { status: 204 })
    preflight.headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
    preflight.headers.set('Access-Control-Allow-Headers', 'Content-Type')
    return applySecurityHeaders(preflight, origin)
  }

  return applySecurityHeaders(NextResponse.next(), origin)
}

export const config = {
  matcher: ['/:path*'],
}
