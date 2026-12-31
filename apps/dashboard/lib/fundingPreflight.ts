import type { Address, PublicClient } from 'viem'
import { ERC20_ABI, RECURRING_VAULT_ABI, formatTokenAmount, getTokenByAddress } from '@qms/core'

export type FundingCall =
  | { functionName: 'createPlan'; args: any[] }
  | { functionName: 'fundPlan'; args: any[] }

export async function checkFundingBalance(
  publicClient: PublicClient,
  token: Address,
  account: Address,
  amount: bigint
): Promise<void> {
  if (amount <= 0n) return
  const balance = (await publicClient.readContract({
    address: token,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: [account],
  })) as bigint
  if (balance < amount) {
    const info = getTokenByAddress(token)
    const decimals = info?.decimals ?? 18
    const symbol = info?.symbol ?? 'token'
    throw new Error(
      'Insufficient ' + symbol + ' balance: need ' + formatTokenAmount(amount, decimals, decimals) +
      ', have ' + formatTokenAmount(balance, decimals, decimals) + '.'
    )
  }
}

export async function simulateVaultFunding(
  publicClient: PublicClient,
  vault: Address,
  account: Address,
  call: FundingCall
): Promise<void> {
  await publicClient.simulateContract({
    address: vault,
    abi: RECURRING_VAULT_ABI,
    functionName: call.functionName,
    args: call.args,
    account,
  } as any)
}

export async function preflightFunding(
  publicClient: PublicClient,
  opts: {
    token: Address
    account: Address
    vault: Address
    amount: bigint
    call: FundingCall
  }
): Promise<bigint> {
  const { token, account, vault, amount, call } = opts
  await checkFundingBalance(publicClient, token, account, amount)
  if (amount <= 0n) {
    await simulateVaultFunding(publicClient, vault, account, call)
    return 0n
  }
  const allowance = (await publicClient.readContract({
    address: token,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: [account, vault],
  })) as bigint

  if (allowance >= amount) {
    await simulateVaultFunding(publicClient, vault, account, call)
    return allowance
  }

  // The vault call would revert before approval, so check its other prerequisites first.
  const paused = await publicClient.readContract({
    address: vault,
    abi: RECURRING_VAULT_ABI,
    functionName: 'paused',
  })
  if (paused) throw new Error('The vault is paused. Try again later.')

  if (call.functionName === 'createPlan') {
    const params = call.args[0]
    for (const t of [params.tokenIn, params.actionType === 0 ? params.tokenOut : null]) {
      if (!t) continue
      const allowed = await publicClient.readContract({
        address: vault,
        abi: RECURRING_VAULT_ABI,
        functionName: 'allowlistedTokens',
        args: [t],
      })
      if (!allowed) throw new Error('This token is not allowed by the vault.')
    }
    if (params.expiresAt !== 0n) {
      const block = await publicClient.getBlock()
      if (params.expiresAt <= block.timestamp) throw new Error('The plan expiry has already passed.')
    }
  } else {
    const plan = (await publicClient.readContract({
      address: vault,
      abi: RECURRING_VAULT_ABI,
      functionName: 'getPlan',
      args: [call.args[0]],
    })) as any
    if (plan.owner.toLowerCase() !== account.toLowerCase()) throw new Error('Only the plan owner can fund this plan.')
    if (Number(plan.status) === 2) throw new Error('This plan has been cancelled.')
  }

  await publicClient.simulateContract({
    address: token,
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [vault, amount],
    account,
  })
  return allowance
}

export async function verifyBeforeFundingWrite(
  publicClient: PublicClient,
  opts: { token: Address; account: Address; vault: Address; amount: bigint; call: FundingCall }
): Promise<void> {
  await checkFundingBalance(publicClient, opts.token, opts.account, opts.amount)
  await simulateVaultFunding(publicClient, opts.vault, opts.account, opts.call)
}
