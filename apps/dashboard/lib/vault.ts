import { isAddress, type PublicClient } from 'viem'
import {
  ActionType,
  ERC20_ABI,
  PlanStatus,
  QMS_ALLOWLISTED_TOKENS,
  QMS_TESTNET_2,
  QWAP_ROUTER_ABI,
  RECURRING_VAULT_ABI,
  type KeeperHealthResponse,
  type OnChainPlan,
} from '@qms/core'
import { derivePlanIsDue } from './planState'

export { fetchVaultEvents } from './vaultEvents'

export function getConfiguredVaultAddress(): `0x${string}` | null {
  const raw = process.env.NEXT_PUBLIC_RECURRING_VAULT_ADDRESS?.trim() || ''
  if (raw) {
    return isAddress(raw) ? (raw as `0x${string}`) : null
  }
  return QMS_TESTNET_2.contracts.recurringVault
}

export function getKeeperHealthUrl(): string {
  return process.env.NEXT_PUBLIC_KEEPER_HEALTH_URL?.trim() || 'http://127.0.0.1:4010/health'
}

// Quietly wakes a sleeping keeper host (e.g. a Render Free web service) by requesting
// its health endpoint. Non-blocking and silent: failures never affect the UI.
export function wakeKeeper(): void {
  if (typeof window === 'undefined') return
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 90_000)
  try {
    void fetch(getKeeperHealthUrl(), { method: 'GET', cache: 'no-store', signal: controller.signal })
      .catch(() => undefined)
      .finally(() => window.clearTimeout(timer))
  } catch {
    window.clearTimeout(timer)
  }
}

export interface VaultSnapshot {
  vaultPaused: boolean
  plans: OnChainPlan[]
}

export const PLAN_RPC_CONCURRENCY = 4
export const PLAN_RPC_RETRY_ATTEMPTS = 4
export const PLAN_RPC_RETRY_BASE_MS = 250

const planSwapPathCache = new Map<string, `0x${string}`[]>()

export function clearPlanSwapPathCache(): void {
  planSwapPathCache.clear()
}

function swapPathCacheKey(vaultAddress: `0x${string}`, planId: bigint): string {
  return `${vaultAddress.toLowerCase()}:${planId.toString()}`
}

function errorText(err: unknown): string {
  if (err instanceof Error) return `${err.name} ${err.message}`
  if (typeof err === 'string') return err
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

function readErrorStatus(err: unknown, depth = 0): number | undefined {
  if (!err || typeof err !== 'object' || depth > 4) return undefined
  const rec = err as Record<string, unknown>
  for (const key of ['status', 'statusCode']) {
    const value = rec[key]
    if (typeof value === 'number' && value >= 100 && value <= 599) return value
    if (typeof value === 'string' && /^\d{3}$/.test(value)) return Number(value)
  }
  if ('cause' in rec) return readErrorStatus(rec.cause, depth + 1)
  return undefined
}

export function isTransientRpcError(err: unknown): boolean {
  const status = readErrorStatus(err)
  if (status === 429 || status === 502 || status === 503 || status === 504) return true
  const text = errorText(err).toLowerCase()
  return (
    text.includes('429') ||
    text.includes('too many requests') ||
    text.includes('rate limit') ||
    text.includes('timeout') ||
    text.includes('timed out') ||
    text.includes('econnreset') ||
    text.includes('econnrefused') ||
    text.includes('fetch failed') ||
    text.includes('network') ||
    text.includes('socket hang up') ||
    text.includes('503') ||
    text.includes('502') ||
    text.includes('504')
  )
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function withRpcRetry<T>(
  fn: () => Promise<T>,
  opts?: {
    attempts?: number
    baseMs?: number
    sleep?: (ms: number) => Promise<void>
  }
): Promise<T> {
  const attempts = opts?.attempts ?? PLAN_RPC_RETRY_ATTEMPTS
  const baseMs = opts?.baseMs ?? PLAN_RPC_RETRY_BASE_MS
  const sleep = opts?.sleep ?? defaultSleep
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fn()
    } catch (err) {
      lastError = err
      if (!isTransientRpcError(err) || attempt === attempts - 1) throw err
      await sleep(baseMs * 2 ** attempt)
    }
  }
  throw lastError
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results: R[] = new Array(items.length)
  let nextIndex = 0
  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex
        nextIndex += 1
        results[index] = await mapper(items[index], index)
      }
    })
  )
  return results
}

type RawPlan = {
  owner: `0x${string}`
  actionType: number | bigint
  status: number | bigint
  tokenIn: `0x${string}`
  tokenOut: `0x${string}`
  recipient: `0x${string}`
  amountPerRun: bigint
  intervalSeconds: bigint
  nextRunAt: bigint
  maxRuns: bigint
  runsCompleted: bigint
  expiresAt: bigint
  maxSlippageBps: number | bigint
  dailyCap: bigint
  dayWindowStart: bigint
  spentInDay: bigint
  balance: bigint
}

function mapRawPlan(
  planId: bigint,
  raw: RawPlan,
  swapPath: `0x${string}`[],
  vaultPaused: boolean,
  nowSec: number
): OnChainPlan {
  const mapped: OnChainPlan = {
    planId,
    owner: raw.owner,
    actionType: Number(raw.actionType) as ActionType,
    status: Number(raw.status) as PlanStatus,
    tokenIn: raw.tokenIn,
    tokenOut: raw.tokenOut,
    recipient: raw.recipient,
    amountPerRun: raw.amountPerRun,
    intervalSeconds: raw.intervalSeconds,
    nextRunAt: raw.nextRunAt,
    maxRuns: raw.maxRuns,
    runsCompleted: raw.runsCompleted,
    expiresAt: raw.expiresAt,
    maxSlippageBps: Number(raw.maxSlippageBps),
    dailyCap: raw.dailyCap,
    dayWindowStart: raw.dayWindowStart,
    spentInDay: raw.spentInDay,
    balance: raw.balance,
    swapPath,
    isDue: false,
  }
  mapped.isDue = derivePlanIsDue(mapped, vaultPaused, nowSec)
  return mapped
}

export interface FetchOwnerPlansOptions {
  nowSec?: number
  retryBaseMs?: number
  sleep?: (ms: number) => Promise<void>
}

export async function fetchOwnerPlans(
  publicClient: PublicClient,
  vaultAddress: `0x${string}`,
  owner: `0x${string}`,
  opts?: FetchOwnerPlansOptions
): Promise<VaultSnapshot> {
  const retry = {
    baseMs: opts?.retryBaseMs,
    sleep: opts?.sleep,
  }
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000)

  const [vaultPausedRaw, ownerPlanIds] = await Promise.all([
    withRpcRetry(
      () =>
        publicClient.readContract({
          address: vaultAddress,
          abi: RECURRING_VAULT_ABI,
          functionName: 'paused',
        }),
      retry
    ),
    withRpcRetry(
      () =>
        publicClient.readContract({
          address: vaultAddress,
          abi: RECURRING_VAULT_ABI,
          functionName: 'getOwnerPlanIds',
          args: [owner],
        }),
      retry
    ),
  ])

  const vaultPaused = Boolean(vaultPausedRaw)
  const ids = [...(ownerPlanIds as readonly bigint[])]

  const plans = await mapWithConcurrency(ids, PLAN_RPC_CONCURRENCY, async (planId): Promise<OnChainPlan> => {
    const raw = (await withRpcRetry(
      () =>
        publicClient.readContract({
          address: vaultAddress,
          abi: RECURRING_VAULT_ABI,
          functionName: 'getPlan',
          args: [planId],
        }),
      retry
    )) as RawPlan

    const actionType = Number(raw.actionType) as ActionType
    let swapPath: `0x${string}`[] = []
    if (actionType === ActionType.DcaSwap) {
      const cacheKey = swapPathCacheKey(vaultAddress, planId)
      const cached = planSwapPathCache.get(cacheKey)
      if (cached) {
        swapPath = [...cached]
      } else {
        const path = (await withRpcRetry(
          () =>
            publicClient.readContract({
              address: vaultAddress,
              abi: RECURRING_VAULT_ABI,
              functionName: 'getPlanSwapPath',
              args: [planId],
            }),
          retry
        )) as readonly `0x${string}`[]
        swapPath = [...path]
        planSwapPathCache.set(cacheKey, swapPath)
      }
    }

    return mapRawPlan(planId, raw, swapPath, vaultPaused, nowSec)
  })

  return {
    vaultPaused,
    plans: plans.reverse(),
  }
}

export async function fetchAllPlans(
  publicClient: PublicClient,
  vaultAddress: `0x${string}`
): Promise<VaultSnapshot> {
  const [nextPlanId, vaultPaused] = await Promise.all([
    publicClient.readContract({
      address: vaultAddress,
      abi: RECURRING_VAULT_ABI,
      functionName: 'nextPlanId',
    }),
    publicClient.readContract({
      address: vaultAddress,
      abi: RECURRING_VAULT_ABI,
      functionName: 'paused',
    }),
  ])

  const ids: bigint[] = []
  for (let i = 1n; i < nextPlanId; i += 1n) {
    ids.push(i)
  }

  const plans = await Promise.all(
    ids.map(async (planId): Promise<OnChainPlan> => {
      const [raw, isDue] = await Promise.all([
        publicClient.readContract({
          address: vaultAddress,
          abi: RECURRING_VAULT_ABI,
          functionName: 'getPlan',
          args: [planId],
        }),
        publicClient.readContract({
          address: vaultAddress,
          abi: RECURRING_VAULT_ABI,
          functionName: 'isPlanDue',
          args: [planId],
        }),
      ])

      const actionType = Number(raw.actionType) as ActionType
      let swapPath: `0x${string}`[] = []
      if (actionType === ActionType.DcaSwap) {
        const path = await publicClient.readContract({
          address: vaultAddress,
          abi: RECURRING_VAULT_ABI,
          functionName: 'getPlanSwapPath',
          args: [planId],
        })
        swapPath = [...path]
      }

      return {
        planId,
        owner: raw.owner,
        actionType,
        status: Number(raw.status) as PlanStatus,
        tokenIn: raw.tokenIn,
        tokenOut: raw.tokenOut,
        recipient: raw.recipient,
        amountPerRun: raw.amountPerRun,
        intervalSeconds: raw.intervalSeconds,
        nextRunAt: raw.nextRunAt,
        maxRuns: raw.maxRuns,
        runsCompleted: raw.runsCompleted,
        expiresAt: raw.expiresAt,
        maxSlippageBps: Number(raw.maxSlippageBps),
        dailyCap: raw.dailyCap,
        dayWindowStart: raw.dayWindowStart,
        spentInDay: raw.spentInDay,
        balance: raw.balance,
        swapPath,
        isDue,
      }
    })
  )

  return {
    vaultPaused,
    plans: plans.reverse(), // newest first
  }
}

export interface TokenBalanceEntry {
  symbol: string
  name: string
  address: `0x${string}`
  decimals: number
  balance: bigint
}

export async function fetchWalletBalances(
  publicClient: PublicClient,
  account: `0x${string}`
): Promise<{ nativeQms: bigint; tokens: TokenBalanceEntry[] }> {
  const [nativeQms, tokenBalances] = await Promise.all([
    publicClient.getBalance({ address: account }),
    Promise.all(
      QMS_ALLOWLISTED_TOKENS.map(async (tok) => {
        const balance = await publicClient
          .readContract({
            address: tok.address,
            abi: ERC20_ABI,
            functionName: 'balanceOf',
            args: [account],
          })
          .catch(() => 0n)
        return {
          symbol: tok.symbol,
          name: tok.name,
          address: tok.address,
          decimals: tok.decimals,
          balance,
        }
      })
    ),
  ])

  return { nativeQms, tokens: tokenBalances }
}

export async function fetchQwapQuote(
  publicClient: PublicClient,
  amountIn: bigint,
  swapPath: `0x${string}`[]
): Promise<bigint | null> {
  if (amountIn <= 0n || swapPath.length < 2) return null
  try {
    const amounts = await publicClient.readContract({
      address: QMS_TESTNET_2.contracts.qwapRouter,
      abi: QWAP_ROUTER_ABI,
      functionName: 'getAmountsOut',
      args: [amountIn, swapPath],
    })
    return amounts[amounts.length - 1] ?? null
  } catch {
    return null
  }
}

export async function fetchKeeperHealth(): Promise<KeeperHealthResponse | null> {
  const url = getKeeperHealthUrl()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2500)
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as KeeperHealthResponse
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
