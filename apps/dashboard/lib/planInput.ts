import { parseUnits } from 'viem'

export type ParsedAmount = { ok: true; value: bigint } | { ok: false; error: string }

/**
 * Parses a human token amount strictly: rejects negatives, scientific notation, and more
 * fractional digits than the token supports (viem's parseUnits would silently round those).
 */
export function parseTokenAmountStrict(input: string, decimals: number, label: string): ParsedAmount {
  const v = input.trim()
  if (!/^(\d+\.?\d*|\.\d+)$/.test(v)) {
    return { ok: false, error: `${label} must be a plain positive number.` }
  }
  const frac = v.split('.')[1] ?? ''
  if (frac.length > decimals) {
    return { ok: false, error: `${label} supports at most ${decimals} decimal places.` }
  }
  try {
    return { ok: true, value: parseUnits(v, decimals) }
  } catch {
    return { ok: false, error: `${label} is not a valid amount.` }
  }
}

/** Max runs must be a whole number >= 0 (0 = unlimited). */
export function parseMaxRuns(input: string): { ok: true; value: bigint } | { ok: false; error: string } {
  const v = input.trim()
  if (v === '') return { ok: true, value: 0n }
  if (!/^\d+$/.test(v)) return { ok: false, error: 'Max runs must be a whole number (0 = unlimited).' }
  return { ok: true, value: BigInt(v) }
}

/** Slippage must be a whole number of bps within [1, 1000]; no silent clamping. */
export function parseSlippageBps(input: string): { ok: true; value: number } | { ok: false; error: string } {
  const v = input.trim()
  if (!/^\d+$/.test(v)) return { ok: false, error: 'Max slippage must be between 1 and 1000 bps (0.01% – 10%).' }
  const n = Number(v)
  if (n < 1 || n > 1000) return { ok: false, error: 'Max slippage must be between 1 and 1000 bps (0.01% – 10%).' }
  return { ok: true, value: n }
}

/** Optional expiry in days; blank = never. Rejects non-positive or absurd values. */
export function parseExpiryDays(input: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const v = input.trim()
  if (v === '') return { ok: true, value: null }
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0 || n > 3650) {
    return { ok: false, error: 'Expiry must be a positive number of days (up to 3650), or left blank.' }
  }
  return { ok: true, value: n }
}
