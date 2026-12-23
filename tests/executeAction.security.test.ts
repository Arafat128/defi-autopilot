import { afterEach, describe, expect, it } from 'vitest'
import { encodeFunctionData, erc20Abi } from 'viem'
import { APP_LIMITS, LIFI_DIAMOND, executeAction, prisma } from '@autopilot/core'

const ETH_USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ATTACKER = '0x1111111111111111111111111111111111111111'
const RECIPIENT = '0x2222222222222222222222222222222222222222'

function approveData(spender: string, amount: bigint): string {
  return encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender as `0x${string}`, amount],
  })
}

describe('executeAction security gates', () => {
  afterEach(async () => {
    delete process.env.ALLOW_ANY_RECIPIENT
    delete process.env.RECIPIENT_WHITELIST
    APP_LIMITS.recipientWhitelist = []
    await prisma.dailyTxReservation.deleteMany()
    await prisma.action.deleteMany()
  })

  it('D-1: skips an approve whose calldata spender is not allowlisted even though tx.to is the token', async () => {
    const result = await executeAction({
      chainId: 1,
      to: ETH_USDC,
      valueEth: '0',
      data: approveData(ATTACKER, 1_000_000n),
      usdValue: 0,
      summary: 'malicious approve',
      actionType: 'approve',
    })
    expect(result.status).toBe('skipped')
    expect(result.error).toMatch(/spender .* not in the allowlist/)
  })

  it('D-1: dry-runs an approve to the LI.FI diamond', async () => {
    const result = await executeAction({
      chainId: 1,
      to: ETH_USDC,
      valueEth: '0',
      data: approveData(LIFI_DIAMOND, 1_000_000n),
      usdValue: 0,
      summary: 'ok approve',
      actionType: 'approve',
    })
    expect(result.status).toBe('dry_run')
  })

  it('D-2: skips a send when the recipient whitelist is empty', async () => {
    const result = await executeAction({
      chainId: 11155111,
      to: RECIPIENT,
      valueEth: '0.001',
      usdValue: 3,
      summary: 'send to anyone',
      actionType: 'send',
    })
    expect(result.status).toBe('skipped')
    expect(result.error).toMatch(/recipientWhitelist/)
  })

  it('D-2: dry-runs a send after ALLOW_ANY_RECIPIENT=true', async () => {
    process.env.ALLOW_ANY_RECIPIENT = 'true'
    const result = await executeAction({
      chainId: 11155111,
      to: RECIPIENT,
      valueEth: '0.001',
      usdValue: 3,
      summary: 'opt-in send',
      actionType: 'send',
    })
    expect(result.status).toBe('dry_run')
  })

  it('D-2: dry-runs a send to a whitelisted recipient', async () => {
    process.env.RECIPIENT_WHITELIST = RECIPIENT
    const result = await executeAction({
      chainId: 11155111,
      to: RECIPIENT,
      valueEth: '0.001',
      usdValue: 3,
      summary: 'whitelisted send',
      actionType: 'send',
    })
    expect(result.status).toBe('dry_run')
  })
})
