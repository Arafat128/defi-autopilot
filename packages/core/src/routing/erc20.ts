import { createPublicClient, http, erc20Abi, encodeFunctionData } from 'viem'
import { getRpcUrl } from '../config'
import type { TxRequest } from '../types'

/**
 * Returns an approve TxRequest skeleton if `owner`'s allowance for `spender`
 * on `token` is below `amount`, otherwise undefined. Fails safe: if the
 * allowance read errors, it approves.
 */
export async function buildApproveIfNeeded(opts: {
  chainId: number
  owner: string
  token: string
  spender: string
  amount: bigint
}): Promise<Omit<TxRequest, 'usdValue' | 'summary' | 'actionType'> | undefined> {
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
  return {
    chainId: opts.chainId,
    to: opts.token,
    valueEth: '0',
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [opts.spender as `0x${string}`, opts.amount],
    }),
    ruleId: undefined,
  }
}
