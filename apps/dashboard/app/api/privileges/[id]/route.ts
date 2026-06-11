import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@autopilot/core'

export const dynamic = 'force-dynamic'

// Revoke = mark revoked + delete the stored token so the worker can never use it again.
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await prisma.privilege.update({
      where: { id: params.id },
      data: { revoked: true, encryptedToken: '' },
    })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}
