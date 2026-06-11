import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@autopilot/core'

export const dynamic = 'force-dynamic'

// Only noise can be dismissed. Executed transactions are the audit trail of
// real money movements and stay permanent.
const DISMISSABLE = ['error', 'denied', 'timeout', 'skipped', 'dry_run']

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const action = await prisma.action.findUnique({ where: { id: params.id } })
  if (!action) return NextResponse.json({ error: 'not found' }, { status: 404 })
  if (!DISMISSABLE.includes(action.status)) {
    return NextResponse.json({ error: `cannot dismiss an "${action.status}" action (audit trail)` }, { status: 400 })
  }
  await prisma.action.delete({ where: { id: params.id } })
  return NextResponse.json({ ok: true })
}
