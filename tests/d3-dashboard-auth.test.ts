import { afterEach, describe, expect, it } from 'vitest'
import {
  evaluateDashboardAccess,
  timingSafeEqualString,
  type AccessRequest,
} from '../apps/dashboard/lib/dashboardAccess'

function req(partial: Partial<AccessRequest> = {}): AccessRequest {
  return {
    method: 'GET',
    path: '/api/status',
    host: 'localhost:3000',
    origin: null,
    fetchSite: null,
    authorization: null,
    dashboardTokenHeader: null,
    cookieToken: null,
    ...partial,
  }
}

describe('D-3 dashboard remote auth fail-closed', () => {
  afterEach(() => {
    delete process.env.DASHBOARD_ALLOW_REMOTE
    delete process.env.DASHBOARD_API_TOKEN
  })

  it('keeps localhost checks when remote mode is off', () => {
    expect(evaluateDashboardAccess(req()).ok).toBe(true)
    const remoteHost = evaluateDashboardAccess(req({ host: 'evil.example:3000' }))
    expect(remoteHost.ok).toBe(false)
    expect(remoteHost.status).toBe(403)
  })

  it('still blocks cross-site writes in local mode', () => {
    const decision = evaluateDashboardAccess(
      req({ method: 'POST', path: '/api/rules', fetchSite: 'cross-site' })
    )
    expect(decision.ok).toBe(false)
    expect(decision.status).toBe(403)
  })

  it('refuses every remote API request when DASHBOARD_ALLOW_REMOTE=true and no token is configured', () => {
    process.env.DASHBOARD_ALLOW_REMOTE = 'true'
    const decision = evaluateDashboardAccess(req({ host: 'dashboard.example' }))
    expect(decision.ok).toBe(false)
    expect(decision.status).toBe(403)
    expect(decision.message).toMatch(/DASHBOARD_API_TOKEN/)
  })

  it('refuses remote requests that omit or present the wrong token', () => {
    process.env.DASHBOARD_ALLOW_REMOTE = 'true'
    process.env.DASHBOARD_API_TOKEN = 'correct-horse-battery-staple'
    expect(evaluateDashboardAccess(req({ host: 'dashboard.example' })).status).toBe(401)
    expect(
      evaluateDashboardAccess(
        req({ host: 'dashboard.example', authorization: 'Bearer wrong-token' })
      ).status
    ).toBe(401)
  })

  it('accepts a matching Bearer token, x-dashboard-token header, or session cookie', () => {
    process.env.DASHBOARD_ALLOW_REMOTE = 'true'
    process.env.DASHBOARD_API_TOKEN = 'correct-horse-battery-staple'
    expect(
      evaluateDashboardAccess(
        req({ host: 'dashboard.example', authorization: 'Bearer correct-horse-battery-staple' })
      ).ok
    ).toBe(true)
    expect(
      evaluateDashboardAccess(
        req({ host: 'dashboard.example', dashboardTokenHeader: 'correct-horse-battery-staple' })
      ).ok
    ).toBe(true)
    expect(
      evaluateDashboardAccess(
        req({ host: 'dashboard.example', cookieToken: 'correct-horse-battery-staple' })
      ).ok
    ).toBe(true)
  })

  it('lets POST /api/auth through so the login form can exchange the token', () => {
    process.env.DASHBOARD_ALLOW_REMOTE = 'true'
    process.env.DASHBOARD_API_TOKEN = 'correct-horse-battery-staple'
    const decision = evaluateDashboardAccess(
      req({ method: 'POST', path: '/api/auth', host: 'dashboard.example' })
    )
    expect(decision.ok).toBe(true)
  })

  it('still refuses /api/auth when remote is on but the token env is missing', () => {
    process.env.DASHBOARD_ALLOW_REMOTE = 'true'
    const decision = evaluateDashboardAccess(
      req({ method: 'POST', path: '/api/auth', host: 'dashboard.example' })
    )
    expect(decision.ok).toBe(false)
    expect(decision.status).toBe(403)
  })

  it('timingSafeEqualString matches only identical secrets', () => {
    expect(timingSafeEqualString('abc', 'abc')).toBe(true)
    expect(timingSafeEqualString('abc', 'abd')).toBe(false)
    expect(timingSafeEqualString('abc', 'abcd')).toBe(false)
  })
})
