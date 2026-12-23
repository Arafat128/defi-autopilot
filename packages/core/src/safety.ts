// Defense-in-depth helpers used by routing + executeAction.
// Fail closed: unknown spenders and empty recipient lists are rejected.

import { APP_LIMITS, CHAINS } from './config'

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const SUI_ADDRESS = /^0x[0-9a-fA-F]{64}$/
const ERC20_APPROVE_SELECTOR = '095ea7b3'
const MAX_UINT256 = (1n << 256n) - 1n

export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase()
}

export function isEvmAddress(address: string): boolean {
  return EVM_ADDRESS.test(address.trim())
}

export function isSendableAddress(address: string): boolean {
  const a = address.trim()
  return EVM_ADDRESS.test(a) || SUI_ADDRESS.test(a)
}

function parseAddressList(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => isSendableAddress(s))
}

/** Explicit opt-in required before an empty recipient whitelist allows any send. */
export function allowAnyRecipient(): boolean {
  return (process.env.ALLOW_ANY_RECIPIENT ?? '').toLowerCase() === 'true'
}

/** Config whitelist plus optional RECIPIENT_WHITELIST env (comma-separated). */
export function recipientWhitelist(): string[] {
  const fromEnv = parseAddressList(process.env.RECIPIENT_WHITELIST)
  const merged = [...APP_LIMITS.recipientWhitelist, ...fromEnv]
  const seen = new Set<string>()
  const out: string[] = []
  for (const a of merged) {
    const n = normalizeAddress(a)
    if (!seen.has(n)) {
      seen.add(n)
      out.push(a)
    }
  }
  return out
}

/**
 * Native/Sui sends: fail closed when the whitelist is empty unless the
 * operator explicitly sets ALLOW_ANY_RECIPIENT=true.
 */
export function isRecipientAllowed(address: string): boolean {
  const list = recipientWhitelist()
  if (list.length === 0) return allowAnyRecipient()
  const target = normalizeAddress(address)
  return list.some((a) => normalizeAddress(a) === target)
}

export function lifiDiamondForChain(chainId: number): string | undefined {
  return CHAINS[chainId]?.lifiDiamond
}

/** Known ERC-20 approval spenders for a chain: LI.FI diamond, Uniswap router, env extras. */
export function approvalSpendersForChain(chainId: number): string[] {
  const chain = CHAINS[chainId]
  const extras = parseAddressList(process.env.APPROVAL_SPENDER_ALLOWLIST)
  const out: string[] = []
  if (chain?.lifiDiamond) out.push(chain.lifiDiamond)
  if (chain?.uniswapV3Router) out.push(chain.uniswapV3Router)
  out.push(...extras)
  return out
}

export function isApprovalSpenderAllowed(chainId: number, spender: string): boolean {
  if (!isEvmAddress(spender)) return false
  const target = normalizeAddress(spender)
  // Never approve the zero address or the token burning to nowhere.
  if (target === '0x0000000000000000000000000000000000000000') return false
  return approvalSpendersForChain(chainId).some((a) => normalizeAddress(a) === target)
}

export interface DecodedApprove {
  spender: string
  amount: bigint
}

/**
 * Decode ERC-20 `approve(address,uint256)` calldata.
 * Returns null when `data` is not an approve call. Throws on truncated approve calldata.
 */
export function decodeErc20Approve(data: string | undefined): DecodedApprove | null {
  if (!data) return null
  const hex = data.startsWith('0x') || data.startsWith('0X') ? data.slice(2) : data
  if (hex.length < 8) return null
  if (hex.slice(0, 8).toLowerCase() !== ERC20_APPROVE_SELECTOR) return null
  // selector (8) + spender word (64) + amount word (64)
  if (hex.length < 8 + 64 + 64) {
    throw new Error('ERC-20 approve calldata is truncated')
  }
  const spenderWord = hex.slice(8, 8 + 64)
  const amountWord = hex.slice(8 + 64, 8 + 128)
  if (!/^[0-9a-fA-F]+$/.test(spenderWord) || !/^[0-9a-fA-F]+$/.test(amountWord)) {
    throw new Error('ERC-20 approve calldata is not valid hex')
  }
  const spender = '0x' + spenderWord.slice(24)
  return { spender, amount: BigInt('0x' + amountWord) }
}

export function isUnlimitedApproval(amount: bigint): boolean {
  return amount === MAX_UINT256
}

/**
 * If calldata is ERC-20 approve, the spender must be on the chain allowlist
 * and the amount must not be unlimited. Non-approve calldata is ignored here.
 */
export function assertApproveCalldataSafe(chainId: number, data: string | undefined, actionType?: string): void {
  let decoded: DecodedApprove | null
  try {
    decoded = decodeErc20Approve(data)
  } catch (e: any) {
    throw new Error(e?.message ?? 'invalid ERC-20 approve calldata')
  }
  if (actionType === 'approve' && !decoded) {
    throw new Error('approve action is missing ERC-20 approve calldata')
  }
  if (!decoded) return
  if (!isApprovalSpenderAllowed(chainId, decoded.spender)) {
    throw new Error(`ERC-20 approve spender ${decoded.spender} is not in the allowlist for chain ${chainId}`)
  }
  if (isUnlimitedApproval(decoded.amount)) {
    throw new Error('ERC-20 unlimited approve is not allowed')
  }
}
