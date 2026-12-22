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
  type VaultEventItem,
  type VaultEventKind,
} from '@qms/core'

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

const EVENT_NAMES: readonly VaultEventKind[] = [
  'PlanCreated',
  'PlanFunded',
  'PlanExecuted',
  'PlanPaused',
  'PlanResumed',
  'PlanCancelled',
  'PlanWithdrawn',
]

export async function fetchVaultEvents(
  publicClient: PublicClient,
  vaultAddress: `0x${string}`,
  lookbackBlocks = 50_000n
): Promise<VaultEventItem[]> {
  const latestBlock = await publicClient.getBlockNumber()
  const fromBlock = latestBlock > lookbackBlocks ? latestBlock - lookbackBlocks : 0n

  const logsByEvent = await Promise.all(
    EVENT_NAMES.map(async (eventName) => {
      try {
        const logs = await publicClient.getContractEvents({
          address: vaultAddress,
          abi: RECURRING_VAULT_ABI,
          eventName,
          fromBlock,
          toBlock: latestBlock,
        })
        return { eventName, logs }
      } catch {
        return { eventName, logs: [] }
      }
    })
  )

  const items: VaultEventItem[] = []
  for (const { eventName, logs } of logsByEvent) {
    for (const log of logs) {
      const args = (log.args ?? {}) as Record<string, unknown>
      const planId = (args.planId as bigint | undefined) ?? 0n
      const txHash = (log.transactionHash ?? '0x0') as `0x${string}`
      const blockNumber = log.blockNumber ?? 0n
      items.push({
        id: `${txHash}-${log.logIndex ?? 0}-${eventName}`,
        kind: eventName,
        planId,
        blockNumber,
        txHash,
        actor: (args.keeper ?? args.owner) as `0x${string}` | undefined,
        actionType: args.actionType !== undefined ? (Number(args.actionType) as ActionType) : undefined,
        amountIn: args.amountIn as bigint | undefined,
        amountOut: args.amountOut as bigint | undefined,
        amount: (args.amountReceived ?? args.amount ?? args.refundedBalance) as bigint | undefined,
        remainingBalance: (args.remainingBalance ?? args.newBalance) as bigint | undefined,
        runsCompleted: args.runsCompleted as bigint | undefined,
        tokenIn: args.tokenIn as `0x${string}` | undefined,
        tokenOut: args.tokenOut as `0x${string}` | undefined,
      })
    }
  }

  items.sort((a, b) => (b.blockNumber > a.blockNumber ? 1 : b.blockNumber < a.blockNumber ? -1 : 0))
  const top = items.slice(0, 40)

  // Resolve timestamps for unique blocks in the top events
  const uniqueBlocks = Array.from(new Set(top.map((e) => e.blockNumber)))
  const blockTimes = new Map<bigint, number>()
  await Promise.all(
    uniqueBlocks.slice(0, 16).map(async (bn) => {
      try {
        const blk = await publicClient.getBlock({ blockNumber: bn })
        blockTimes.set(bn, Number(blk.timestamp))
      } catch {
        // ignore timestamp lookup failures
      }
    })
  )

  return top.map((e) => ({ ...e, timestamp: blockTimes.get(e.blockNumber) }))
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
