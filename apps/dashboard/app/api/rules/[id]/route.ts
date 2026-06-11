import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@autopilot/core'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json()
  const allowed = ['active', 'paused']
  if (body.status && !allowed.includes(body.status)) {
    return NextResponse.json({ error: 'status must be active or paused' }, { status: 400 })
  }
  try {
    const rule = await prisma.rule.update({
      where: { id: params.id },
      data: { status: body.status },
    })
    return NextResponse.json(rule)
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await prisma.rule.delete({ where: { id: params.id } })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}
