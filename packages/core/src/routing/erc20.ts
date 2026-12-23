import { createPublicClient, http, erc20Abi, encodeFunctionData } from 'viem'
import { getRpcUrl } from '../config'
import { assertApproveCalldataSafe, isApprovalSpenderAllowed } from '../safety'
import type { TxRequest } from '../types'

export { decodeErc20Approve } from '../safety'

/**
 * Returns an approve TxRequest skeleton if `owner`'s allowance for `spender`
 * on `token` is below `amount`, otherwise undefined. Fails safe: if the
 * allowance read errors, it approves.
 *
 * The spender MUST be on the per-chain router/diamond allowlist — callers
 * cannot pass through a quote-supplied address unchecked.
 */
export async function buildApproveIfNeeded(opts: {
  chainId: number
  owner: string
  token: string
  spender: string
  amount: bigint
}): Promise<Omit<TxRequest, 'usdValue' | 'summary' | 'actionType'> | undefined> {
  if (!isApprovalSpenderAllowed(opts.chainId, opts.spender)) {
    throw new Error(
      `Refusing ERC-20 approve: spender ${opts.spender} is not in the allowlist for chain ${opts.chainId}`
    )
  }
  const rpc = getRpcUrl(opts.chainId)
  const client = createPublicClient({ transport: http(rpc) })
  let allowance = 0n
  try {
    allowance = await client.readContract({
      address: opts.token as `0x${string}`,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [opts.owner as `0x${string}`, opts.spender as `0x${string}`],
    })
  } catch {
    // fail safe by approving
  }
  if (allowance >= opts.amount) return undefined
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [opts.spender as `0x${string}`, opts.amount],
  })
  assertApproveCalldataSafe(opts.chainId, data, 'approve')
  return {
    chainId: opts.chainId,
    to: opts.token,
    valueEth: '0',
    data,
    ruleId: undefined,
  }
}
