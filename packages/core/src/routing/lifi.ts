// LI.FI routing for swaps + bridges. Mainnet-ready; LI.FI testnet coverage is
// limited, so the worker uses Uniswap directly on Sepolia for swap demos and
// keeps bridges in dry-run on testnets.
import { formatEther } from 'viem'
import { isApprovalSpenderAllowed, lifiDiamondForChain, normalizeAddress } from '../safety'
import type { TxRequest } from '../types'

const LIFI_BASE = 'https://li.quest/v1'

export interface LifiQuoteParams {
  fromChainId: number
  toChainId: number
  fromToken: string // address or symbol
  toToken: string
  fromAmount: string // base units
  fromAddress: string
}

export async function getLifiQuote(p: LifiQuoteParams): Promise<{
  tx: Omit<TxRequest, 'usdValue' | 'summary' | 'actionType'>
  estimateUsd: number
  tool: string
  /** spender to approve when fromToken is an ERC-20 */
  approvalAddress?: string
}> {
  const url = new URL(`${LIFI_BASE}/quote`)
  url.searchParams.set('fromChain', String(p.fromChainId))
  url.searchParams.set('toChain', String(p.toChainId))
  url.searchParams.set('fromToken', p.fromToken)
  url.searchParams.set('toToken', p.toToken)
  url.searchParams.set('fromAmount', p.fromAmount)
  url.searchParams.set('fromAddress', p.fromAddress)

  const headers: Record<string, string> = { accept: 'application/json' }
  if (process.env.LIFI_API_KEY) headers['x-lifi-api-key'] = process.env.LIFI_API_KEY

  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`LI.FI quote failed: ${res.status} ${await res.text()}`)
  const quote: any = await res.json()
  const txReq = quote.transactionRequest
  if (!txReq?.to || !txReq?.data) throw new Error('LI.FI quote missing transactionRequest')

  const diamond = lifiDiamondForChain(p.fromChainId)
  if (!diamond) throw new Error(`No LI.FI diamond configured for chain ${p.fromChainId}`)
  if (normalizeAddress(txReq.to) !== normalizeAddress(diamond)) {
    throw new Error(
      `LI.FI quote target ${txReq.to} is not the configured diamond ${diamond} for chain ${p.fromChainId}`
    )
  }

  const approvalAddress: string | undefined = quote.estimate?.approvalAddress
  if (approvalAddress && !isApprovalSpenderAllowed(p.fromChainId, approvalAddress)) {
    throw new Error(
      `LI.FI approvalAddress ${approvalAddress} is not in the allowlist for chain ${p.fromChainId}`
    )
  }

  // transactionRequest.value is hex wei → waap-cli wants ETH units.
  // formatEther keeps full precision and never emits scientific notation
  // (Number() would corrupt values above 2^53 wei and break tiny ones).
  const valueWei = BigInt(txReq.value ?? '0x0')
  const valueEth = formatEther(valueWei)

  return {
    tx: { chainId: p.fromChainId, to: txReq.to, data: txReq.data, valueEth, ruleId: undefined },
    estimateUsd: parseFloat(quote.estimate?.fromAmountUSD ?? '0'),
    tool: quote.tool ?? 'lifi',
    approvalAddress,
  }
}

/** LI.FI represents the native asset as the zero address. */
export function lifiTokenAddress(addressOrNative: string): string {
  return addressOrNative === 'native' ? '0x0000000000000000000000000000000000000000' : addressOrNative
}
