import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeFunctionData, erc20Abi } from 'viem'
import {
  CHAINS,
  LIFI_DIAMOND,
  assertApproveCalldataSafe,
  buildApproveIfNeeded,
  decodeErc20Approve,
  getLifiQuote,
  isApprovalSpenderAllowed,
} from '@autopilot/core'

const ETH_USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ATTACKER = '0x1111111111111111111111111111111111111111'
const SEPOLIA_ROUTER = CHAINS[11155111].uniswapV3Router!

function approveData(spender: string, amount: bigint): string {
  return encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender as `0x${string}`, amount],
  })
}

describe('D-1 LI.FI approvalAddress + ERC-20 approve spender', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.APPROVAL_SPENDER_ALLOWLIST
  })

  it('allowlists the canonical LI.FI diamond on Ethereum and rejects an arbitrary spender', () => {
    expect(isApprovalSpenderAllowed(1, LIFI_DIAMOND)).toBe(true)
    expect(isApprovalSpenderAllowed(1, LIFI_DIAMOND.toLowerCase())).toBe(true)
    expect(isApprovalSpenderAllowed(1, ATTACKER)).toBe(false)
    expect(isApprovalSpenderAllowed(1, '0x0000000000000000000000000000000000000000')).toBe(false)
  })

  it('uses the per-chain diamond (Linea is not the canonical address)', () => {
    const linea = CHAINS[59144].lifiDiamond!
    expect(linea.toLowerCase()).not.toBe(LIFI_DIAMOND.toLowerCase())
    expect(isApprovalSpenderAllowed(59144, linea)).toBe(true)
    expect(isApprovalSpenderAllowed(59144, LIFI_DIAMOND)).toBe(false)
  })

  it('allowlists the Sepolia Uniswap router used by the testnet swap path', () => {
    expect(isApprovalSpenderAllowed(11155111, SEPOLIA_ROUTER)).toBe(true)
  })

  it('honors APPROVAL_SPENDER_ALLOWLIST extras', () => {
    expect(isApprovalSpenderAllowed(1, ATTACKER)).toBe(false)
    process.env.APPROVAL_SPENDER_ALLOWLIST = ATTACKER
    expect(isApprovalSpenderAllowed(1, ATTACKER)).toBe(true)
  })

  it('decodes approve calldata and rejects a non-allowlisted spender', () => {
    const data = approveData(ATTACKER, 1_000_000n)
    const decoded = decodeErc20Approve(data)
    expect(decoded?.spender.toLowerCase()).toBe(ATTACKER)
    expect(decoded?.amount).toBe(1_000_000n)
    expect(() => assertApproveCalldataSafe(1, data, 'approve')).toThrow(/not in the allowlist/)
  })

  it('accepts approve calldata whose spender is the LI.FI diamond', () => {
    const data = approveData(LIFI_DIAMOND, 1_000_000n)
    expect(() => assertApproveCalldataSafe(1, data, 'approve')).not.toThrow()
  })

  it('rejects unlimited approvals even to an allowlisted spender', () => {
    const data = approveData(LIFI_DIAMOND, (1n << 256n) - 1n)
    expect(() => assertApproveCalldataSafe(1, data, 'approve')).toThrow(/unlimited/)
  })

  it('rejects truncated approve calldata', () => {
    expect(() => decodeErc20Approve('0x095ea7b3abcd')).toThrow(/truncated/)
  })

  it('buildApproveIfNeeded refuses a quote-supplied attacker spender before any RPC read', async () => {
    await expect(
      buildApproveIfNeeded({
        chainId: 1,
        owner: '0x2222222222222222222222222222222222222222',
        token: ETH_USDC,
        spender: ATTACKER,
        amount: 1n,
      })
    ).rejects.toThrow(/not in the allowlist/)
  })

  it('getLifiQuote rejects a MITM approvalAddress that is not the chain diamond', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          tool: 'lifi',
          estimate: { approvalAddress: ATTACKER, fromAmountUSD: '10' },
          transactionRequest: {
            to: LIFI_DIAMOND,
            data: '0xdeadbeef',
            value: '0x0',
          },
        }),
      }))
    )
    await expect(
      getLifiQuote({
        fromChainId: 1,
        toChainId: 1,
        fromToken: ETH_USDC,
        toToken: 'ETH',
        fromAmount: '1000000',
        fromAddress: '0x2222222222222222222222222222222222222222',
      })
    ).rejects.toThrow(/approvalAddress .* not in the allowlist/)
  })

  it('getLifiQuote rejects a transactionRequest.to that is not the configured diamond', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          tool: 'lifi',
          estimate: { approvalAddress: LIFI_DIAMOND, fromAmountUSD: '10' },
          transactionRequest: {
            to: ATTACKER,
            data: '0xdeadbeef',
            value: '0x0',
          },
        }),
      }))
    )
    await expect(
      getLifiQuote({
        fromChainId: 1,
        toChainId: 1,
        fromToken: ETH_USDC,
        toToken: 'ETH',
        fromAmount: '1000000',
        fromAddress: '0x2222222222222222222222222222222222222222',
      })
    ).rejects.toThrow(/not the configured diamond/)
  })

  it('getLifiQuote accepts the canonical diamond as target and approval spender', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          tool: 'lifi',
          estimate: { approvalAddress: LIFI_DIAMOND, fromAmountUSD: '10' },
          transactionRequest: {
            to: LIFI_DIAMOND,
            data: '0xabcdef',
            value: '0x0',
          },
        }),
      }))
    )
    const quote = await getLifiQuote({
      fromChainId: 1,
      toChainId: 1,
      fromToken: ETH_USDC,
      toToken: 'ETH',
      fromAmount: '1000000',
      fromAddress: '0x2222222222222222222222222222222222222222',
    })
    expect(quote.approvalAddress).toBe(LIFI_DIAMOND)
    expect(quote.tx.to).toBe(LIFI_DIAMOND)
  })
})
