import { NextRequest, NextResponse } from 'next/server'
import { prisma, encryptToken } from '@autopilot/core'

export const dynamic = 'force-dynamic'

export async function GET() {
  const privileges = await prisma.privilege.findMany({ orderBy: { createdAt: 'desc' } })
  // never return the encrypted token to the browser
  return NextResponse.json(privileges.map(({ encryptedToken, ...rest }) => rest))
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { token, chainId, allowedAddresses, amountUsd, expirySeconds } = body
  if (!token || !chainId || !amountUsd || !expirySeconds) {
    return NextResponse.json({ error: 'token, chainId, amountUsd, expirySeconds required' }, { status: 400 })
  }
  const privilege = await prisma.privilege.create({
    data: {
      chainId: Number(chainId),
      allowedAddresses: JSON.stringify(allowedAddresses ?? []),
      amountUsd: String(amountUsd),
      expiresAt: new Date(Date.now() + Number(expirySeconds) * 1000),
      encryptedToken: encryptToken(typeof token === 'string' ? token : JSON.stringify(token)),
    },
  })
  const { encryptedToken, ...rest } = privilege
  return NextResponse.json(rest, { status: 201 })
}
