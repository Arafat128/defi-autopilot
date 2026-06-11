import { NextResponse } from 'next/server'
import { CHAINS, TOKENS } from '@autopilot/core'

export const dynamic = 'force-dynamic'

// Chains/tokens for the UI, straight from the worker's own config so the
// dashboard can never drift out of sync with what the agent supports.
export async function GET() {
  return NextResponse.json({
    chains: Object.values(CHAINS).map((c) => ({
      chainId: c.chainId,
      name: c.name,
      testnet: c.testnet,
      family: c.family,
      nativeSymbol: c.nativeSymbol,
      explorerTx: c.explorerTx ?? null,
    })),
    tokens: Object.fromEntries(
      Object.entries(TOKENS).map(([chainId, list]) => [
        chainId,
        list.map((t) => ({ symbol: t.symbol, coingeckoId: t.coingeckoId })),
      ])
    ),
  })
}
