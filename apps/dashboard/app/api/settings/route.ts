import { NextRequest, NextResponse } from 'next/server'
import { getSetting, setSetting } from '@autopilot/core'

export const dynamic = 'force-dynamic'

export async function GET() {
  const [policy, tfa, pendingLimit, dryRun] = await Promise.all([
    getSetting('policy.snapshot'),
    getSetting('policy.2fa'),
    getSetting('policy.pendingDailyLimit'),
    getSetting('worker.dryRun'),
  ])
  return NextResponse.json({
    policy: policy ? JSON.parse(policy) : null,
    tfa: tfa ? JSON.parse(tfa) : null,
    pendingDailyLimit: pendingLimit,
    dryRun: dryRun !== 'false',
  })
}

// The dashboard never runs waap-cli — it queues a request that the worker applies.
export async function POST(req: NextRequest) {
  const body = await req.json()
  if (body.dailyLimit != null) {
    const limit = Math.floor(Number(body.dailyLimit))
    if (!Number.isFinite(limit) || limit < 0 || limit > 10000) {
      return NextResponse.json({ error: 'dailyLimit must be 0-10000 USD' }, { status: 400 })
    }
    await setSetting('policy.pendingDailyLimit', String(limit))
  }
  return NextResponse.json({ ok: true })
}
