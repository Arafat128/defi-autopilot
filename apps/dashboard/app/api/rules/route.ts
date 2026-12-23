import { NextRequest, NextResponse } from 'next/server'
import { prisma, getToken, CHAINS, isRecipientAllowed } from '@autopilot/core'

export const dynamic = 'force-dynamic'

export async function GET() {
  const rules = await prisma.rule.findMany({ orderBy: { createdAt: 'desc' } })
  return NextResponse.json(rules)
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { type, action, chainId, amount } = body
  if (!['limit_order', 'scheduled', 'instant'].includes(type)) {
    return NextResponse.json({ error: 'invalid type' }, { status: 400 })
  }
  if (!['swap', 'bridge', 'send'].includes(action)) {
    return NextResponse.json({ error: 'invalid action' }, { status: 400 })
  }
  if (!chainId || !amount) {
    return NextResponse.json({ error: 'chainId and amount are required' }, { status: 400 })
  }
  // EVM addresses are 20 bytes (40 hex), Sui addresses are 32 bytes (64 hex)
  if (action === 'send' && !/^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(body.toAddress ?? '')) {
    return NextResponse.json({ error: 'send requires a valid recipient address' }, { status: 400 })
  }
  if (action === 'send' && !isRecipientAllowed(body.toAddress)) {
    return NextResponse.json(
      {
        error:
          'send recipient is not allowed: add it to APP_LIMITS.recipientWhitelist / RECIPIENT_WHITELIST, or set ALLOW_ANY_RECIPIENT=true',
      },
      { status: 400 }
    )
  }
  if (type === 'limit_order' && (!body.priceTokenId || body.targetPrice == null || !['above', 'below'].includes(body.direction))) {
    return NextResponse.json({ error: 'limit_order requires priceTokenId, targetPrice, direction' }, { status: 400 })
  }
  if (type === 'scheduled' && !body.cron) {
    return NextResponse.json({ error: 'scheduled requires a cron expression' }, { status: 400 })
  }
  if (!CHAINS[Number(chainId)]) {
    return NextResponse.json({ error: `unknown chain ${chainId}` }, { status: 400 })
  }
  if (action !== 'send') {
    if (CHAINS[Number(chainId)].family !== 'evm') {
      return NextResponse.json({ error: `${CHAINS[Number(chainId)].name} supports send only` }, { status: 400 })
    }
    if (!body.tokenIn || !getToken(Number(chainId), body.tokenIn)) {
      return NextResponse.json({ error: `token "${body.tokenIn}" does not exist on ${CHAINS[Number(chainId)].name}` }, { status: 400 })
    }
    const outChain = action === 'bridge' && body.toChainId ? Number(body.toChainId) : Number(chainId)
    // token out: a configured symbol OR a pasted ERC-20 contract address (LI.FI resolves it)
    const isAddress = /^0x[0-9a-fA-F]{40}$/.test(body.tokenOut ?? '')
    if (!body.tokenOut || (!isAddress && !getToken(outChain, body.tokenOut))) {
      return NextResponse.json({ error: `token "${body.tokenOut}" does not exist on ${CHAINS[outChain]?.name ?? outChain} (pick from the list or paste its contract address)` }, { status: 400 })
    }
  }

  const rule = await prisma.rule.create({
    data: {
      type,
      action,
      chainId: Number(chainId),
      amount: String(amount),
      tokenIn: body.tokenIn ?? null,
      tokenOut: body.tokenOut ?? null,
      toAddress: body.toAddress ?? null,
      toChainId: body.toChainId ? Number(body.toChainId) : null,
      priceTokenId: body.priceTokenId ?? null,
      targetPrice: body.targetPrice != null ? Number(body.targetPrice) : null,
      direction: body.direction ?? null,
      cron: body.cron ?? null,
      status: 'active',
    },
  })
  return NextResponse.json(rule, { status: 201 })
}
