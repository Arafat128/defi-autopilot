// Re-exports + small helpers so rules.ts stays readable.
export {
  prisma, executeAction, getToken, buildUniswapSwap, CHAINS, isDryRun,
  getLifiQuote, lifiTokenAddress, buildApproveIfNeeded,
} from '@autopilot/core'
import { getToken, CHAINS } from '@autopilot/core'

/** Estimate the USD value of a rule's amount using current prices. */
export function parseAmountUsd(
  rule: { chainId: number; tokenIn: string | null; amount: string },
  prices: Map<string, number>
): number {
  const amount = parseFloat(rule.amount)
  if (!Number.isFinite(amount)) return 0
  const token = rule.tokenIn ? getToken(rule.chainId, rule.tokenIn) : undefined
  // sends with no tokenIn are in the chain's NATIVE asset (ETH, POL, BNB, SUI…)
  const id = token?.coingeckoId ?? CHAINS[rule.chainId]?.coingeckoNativeId ?? 'ethereum'
  const price = prices.get(id) ?? 0
  return amount * price
}
