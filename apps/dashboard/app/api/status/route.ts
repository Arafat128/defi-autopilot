import { NextResponse } from 'next/server'
import { prisma, getSetting } from '@autopilot/core'

export const dynamic = 'force-dynamic'

export async function GET() {
  const [addresses, balances, portfolio, dryRun, startedAt, lastTickAt, policy, tfa] = await Promise.all([
    getSetting('agent.addresses'),
    getSetting('agent.balances'),
    getSetting('agent.portfolio'),
    getSetting('worker.dryRun'),
    getSetting('worker.startedAt'),
    getSetting('worker.lastTickAt'),
    getSetting('policy.snapshot'),
    getSetting('policy.2fa'),
  ])
  const actions = await prisma.action.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
  })
  return NextResponse.json({
    addresses: addresses ? JSON.parse(addresses) : null,
    balances: balances ? JSON.parse(balances) : {},
    portfolio: portfolio ? JSON.parse(portfolio) : {},
    dryRun: dryRun !== 'false',
    startedAt,
    lastTickAt,
    policy: policy ? JSON.parse(policy) : null,
    tfa: tfa ? JSON.parse(tfa) : null,
    actions,
  })
}
