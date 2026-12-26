import type { PublicClient } from 'viem'
import {
  ActionType,
  RECURRING_VAULT_ABI,
  type VaultEventItem,
  type VaultEventKind,
} from '@qms/core'

export const VAULT_DEPLOY_BLOCK = 187_643n
// QMS Testnet 2's free RPC rejects eth_getLogs ranges over 100 blocks (inclusive).
export const LOG_CHUNK_BLOCKS = 100n
export const EVENT_FEED_LIMIT = 40
export const EVENT_FETCH_CONCURRENCY = 4
// Bounds how far back the feed scans so it stays fast as chain height grows.
export const MAX_EVENT_LOOKBACK_BLOCKS = 20_000n

const EVENT_NAMES: readonly VaultEventKind[] = [
  'PlanCreated',
  'PlanFunded',
  'PlanExecuted',
  'PlanPaused',
  'PlanResumed',
  'PlanCancelled',
  'PlanWithdrawn',
]

export interface BlockRange {
  fromBlock: bigint
  toBlock: bigint
}

// Newest-first list of inclusive ranges, each spanning at most LOG_CHUNK_BLOCKS blocks.
export function buildLogChunks(latestBlock: bigint, floorBlock: bigint): BlockRange[] {
  const chunks: BlockRange[] = []
  let toBlock = latestBlock
  while (toBlock >= floorBlock) {
    let fromBlock = toBlock >= LOG_CHUNK_BLOCKS - 1n ? toBlock - (LOG_CHUNK_BLOCKS - 1n) : 0n
    if (fromBlock < floorBlock) fromBlock = floorBlock
    chunks.push({ fromBlock, toBlock })
    if (fromBlock <= floorBlock || fromBlock === 0n) break
    toBlock = fromBlock - 1n
  }
  return chunks
}

export function eventScanFloor(latestBlock: bigint, lookbackBlocks: bigint): bigint {
  const capped = lookbackBlocks > MAX_EVENT_LOOKBACK_BLOCKS ? MAX_EVENT_LOOKBACK_BLOCKS : lookbackBlocks
  const lookbackFloor = latestBlock >= capped ? latestBlock - capped + 1n : 0n
  return lookbackFloor > VAULT_DEPLOY_BLOCK ? lookbackFloor : VAULT_DEPLOY_BLOCK
}

type DecodedLog = {
  eventName?: string
  args?: unknown
  blockNumber: bigint | null
  transactionHash: `0x${string}` | null
  logIndex: number | null
  transactionIndex?: number | null
}

export async function fetchVaultEvents(
  publicClient: PublicClient,
  vaultAddress: `0x${string}`,
  lookbackBlocks = 50_000n,
  planIds?: ReadonlySet<string>
): Promise<VaultEventItem[]> {
  // When scoped to a wallet's plans, only those plans' events count toward the feed limit.
  if (planIds && planIds.size === 0) return []
  const inScope = (planId: bigint) => !planIds || planIds.has(planId.toString())
  let latestBlock: bigint
  try {
    latestBlock = await publicClient.getBlockNumber()
  } catch {
    return []
  }

  const chunks = buildLogChunks(latestBlock, eventScanFloor(latestBlock, lookbackBlocks))
  const collected: { item: VaultEventItem; logIndex: number }[] = []

  for (let i = 0; i < chunks.length && collected.length < EVENT_FEED_LIMIT; i += EVENT_FETCH_CONCURRENCY) {
    const wave = chunks.slice(i, i + EVENT_FETCH_CONCURRENCY)
    const results = await Promise.all(
      wave.map(async ({ fromBlock, toBlock }) => {
        try {
          const logs = await publicClient.getContractEvents({
            address: vaultAddress,
            abi: RECURRING_VAULT_ABI,
            fromBlock,
            toBlock,
          })
          return logs as unknown as DecodedLog[]
        } catch {
          return [] as DecodedLog[]
        }
      })
    )
    for (const log of results.flat()) {
      const eventName = log.eventName as VaultEventKind | undefined
      if (!eventName || !EVENT_NAMES.includes(eventName)) continue
      const eventPlanId = ((log.args ?? {}) as Record<string, unknown>).planId as bigint | undefined
      if (!inScope(eventPlanId ?? 0n)) continue
      const args = (log.args ?? {}) as Record<string, unknown>
      const txHash = (log.transactionHash ?? '0x0') as `0x${string}`
      collected.push({
        logIndex: log.logIndex ?? 0,
        item: {
          id: `${txHash}-${log.logIndex ?? 0}-${eventName}`,
          kind: eventName,
          planId: (args.planId as bigint | undefined) ?? 0n,
          blockNumber: log.blockNumber ?? 0n,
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
        },
      })
    }
  }

  collected.sort((a, b) => {
    if (a.item.blockNumber !== b.item.blockNumber) return b.item.blockNumber > a.item.blockNumber ? 1 : -1
    return b.logIndex - a.logIndex
  })
  const top = collected.slice(0, EVENT_FEED_LIMIT).map((c) => c.item)

  const uniqueBlocks = Array.from(new Set(top.map((e) => e.blockNumber)))
  const blockTimes = new Map<bigint, number>()
  for (let i = 0; i < uniqueBlocks.length; i += EVENT_FETCH_CONCURRENCY) {
    await Promise.all(
      uniqueBlocks.slice(i, i + EVENT_FETCH_CONCURRENCY).map(async (bn) => {
        try {
          const blk = await publicClient.getBlock({ blockNumber: bn })
          blockTimes.set(bn, Number(blk.timestamp))
        } catch {
          // ignore timestamp lookup failures
        }
      })
    )
  }

  // Only PlanCreated carries tokenIn; other events need the plan's token to pick the right decimals.
  const tokenByPlan = new Map<bigint, `0x${string}`>()
  for (const { item } of collected) {
    if (item.kind === 'PlanCreated' && item.tokenIn) tokenByPlan.set(item.planId, item.tokenIn)
  }
  const unresolved = Array.from(
    new Set(top.filter((e) => !e.tokenIn && !tokenByPlan.has(e.planId)).map((e) => e.planId))
  )
  for (let i = 0; i < unresolved.length; i += EVENT_FETCH_CONCURRENCY) {
    await Promise.all(
      unresolved.slice(i, i + EVENT_FETCH_CONCURRENCY).map(async (planId) => {
        try {
          const raw = (await publicClient.readContract({
            address: vaultAddress,
            abi: RECURRING_VAULT_ABI,
            functionName: 'getPlan',
            args: [planId],
          })) as { tokenIn: `0x${string}` }
          if (raw?.tokenIn) tokenByPlan.set(planId, raw.tokenIn)
        } catch {
          // leave token unknown; the feed falls back to 18 decimals
        }
      })
    )
  }

  return top.map((e) => ({
    ...e,
    tokenIn: e.tokenIn ?? tokenByPlan.get(e.planId),
    timestamp: blockTimes.get(e.blockNumber),
  }))
}
