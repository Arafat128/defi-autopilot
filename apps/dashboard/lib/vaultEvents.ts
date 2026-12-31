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
  removed?: boolean
}


const FEED_ABI = RECURRING_VAULT_ABI.filter(
  (x) => x.type === 'event' && (EVENT_NAMES as readonly string[]).includes(x.name)
) as unknown as typeof RECURRING_VAULT_ABI

type Collected = { item: VaultEventItem; logIndex: number }
type EventCache = {
  head: bigint
  lower: bigint
  headHash?: string
  collected: Collected[]
  blockTimes: Map<bigint, number>
  tokens: Map<bigint, `0x${string}`>
}
type ClientCache = {
  entries: Map<string, EventCache>
  queues: Map<string, Promise<unknown>>
}
const caches = new WeakMap<PublicClient, ClientCache>()

function transient(err: unknown): boolean {
  const parts: string[] = []
  let cur: any = err
  for (let i = 0; cur && i < 5; i++) {
    if (typeof cur === 'object') {
      if ([429, 502, 503, 504].includes(Number(cur.status ?? cur.statusCode))) return true
      if (cur.code === -32005 || cur.code === 429) return true
      parts.push(String(cur.name ?? ''), String(cur.shortMessage ?? ''), String(cur.details ?? ''))
      if (!cur.shortMessage) parts.push(String(cur.message ?? ''))
      cur = cur.cause
    } else {
      parts.push(String(cur))
      break
    }
  }
  const text = parts.join(' ').toLowerCase()
  return /too many requests|rate.?limit|timeout|timed out|econnreset|econnrefused|fetch failed|socket hang up|network error|\b429\b/.test(text)
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (attempt >= 3 || !transient(err)) throw err
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt))
    }
  }
}

export function clearVaultEventsCache(publicClient: PublicClient): void {
  caches.delete(publicClient)
}

export async function fetchVaultEvents(
  publicClient: PublicClient,
  vaultAddress: `0x${string}`,
  lookbackBlocks = 50_000n,
  planIds?: ReadonlySet<string>
): Promise<VaultEventItem[]> {
  if (planIds && planIds.size === 0) return []
  let clientCache = caches.get(publicClient)
  if (!clientCache) {
    clientCache = { entries: new Map(), queues: new Map() }
    caches.set(publicClient, clientCache)
  }
  const key = `${publicClient.chain?.id ?? ''}:${vaultAddress.toLowerCase()}:${lookbackBlocks}`
  const store = clientCache
  const scope = planIds ? new Set(planIds) : undefined
  const previous = store.queues.get(key) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(() =>
    fetchVaultEventsInner(publicClient, vaultAddress, lookbackBlocks, scope, store, key)
  )
  store.queues.set(key, run)
  try {
    return await run
  } finally {
    if (store.queues.get(key) === run) store.queues.delete(key)
  }
}

function decode(log: DecodedLog): Collected | null {
  const eventName = log.eventName as VaultEventKind | undefined
  if (!eventName || !EVENT_NAMES.includes(eventName)) return null
  if (log.removed) return null
  const args = (log.args ?? {}) as Record<string, unknown>
  const txHash = (log.transactionHash ?? '0x0') as `0x${string}`
  return {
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
  }
}

async function fetchVaultEventsInner(
  publicClient: PublicClient,
  vaultAddress: `0x${string}`,
  lookbackBlocks: bigint,
  planIds: ReadonlySet<string> | undefined,
  store: ClientCache,
  key: string
): Promise<VaultEventItem[]> {
  const inScope = (planId: bigint) => !planIds || planIds.has(planId.toString())
  const latestBlock = await withRetry(() => publicClient.getBlockNumber())
  const floor = eventScanFloor(latestBlock, lookbackBlocks)
  let cache = store.entries.get(key)

  if (cache) {
    let reset = latestBlock < cache.head || cache.head < floor
    if (!reset) {
      const checkBlock = cache.head
      const blk = await withRetry(() => publicClient.getBlock({ blockNumber: checkBlock }))
      reset = Boolean(cache.headHash && blk.hash && blk.hash !== cache.headHash)
    }
    if (reset) {
      store.entries.delete(key)
      cache = undefined
    }
  }
  if (!cache) {
    cache = {
      head: latestBlock,
      lower: latestBlock + 1n,
      collected: [],
      blockTimes: new Map(),
      tokens: new Map(),
    }
    store.entries.set(key, cache)
  }
  const c = cache

  async function scanWave(wave: BlockRange[]) {
    const results = await Promise.all(
      wave.map(async ({ fromBlock, toBlock }) => {
        try {
          const logs = (await withRetry(() =>
            publicClient.getContractEvents({
              address: vaultAddress,
              abi: FEED_ABI,
              fromBlock,
              toBlock,
            })
          )) as unknown as DecodedLog[]
          return { ok: true as const, logs }
        } catch (error) {
          return { ok: false as const, error }
        }
      })
    )
    const failed = results.find((r) => !r.ok)
    let complete = 0
    for (const r of results) {
      if (!r.ok) break
      c.collected.push(
        ...r.logs.map(decode).filter((d): d is Collected => d !== null)
      )
      complete++
    }
    return { complete, failed: failed as { ok: false; error: unknown } | undefined }
  }

  try {
    // Read the head hash before scanning so a reorg during the scan is detected next time.
    let nextHeadHash = c.head === latestBlock ? c.headHash : undefined
    if (!nextHeadHash) {
      const blk = await withRetry(() => publicClient.getBlock({ blockNumber: latestBlock }))
      nextHeadHash = blk.hash ?? undefined
    }

    // Forward incremental scan from the last fully scanned block.
    let from = c.head + 1n
    if (from < floor) from = floor
    while (from <= latestBlock) {
      const wave: BlockRange[] = []
      while (wave.length < EVENT_FETCH_CONCURRENCY && from <= latestBlock) {
        const to = from + LOG_CHUNK_BLOCKS - 1n < latestBlock ? from + LOG_CHUNK_BLOCKS - 1n : latestBlock
        wave.push({ fromBlock: from, toBlock: to })
        from = to + 1n
      }
      const res = await scanWave(wave)
      if (res.complete > 0) {
        c.head = wave[res.complete - 1].toBlock
        c.headHash = undefined
      }
      if (res.failed) throw res.failed.error
    }
    c.headHash = nextHeadHash

    const visible = () =>
      c.collected.filter((e) => e.item.blockNumber >= floor && inScope(e.item.planId))

    // Backfill older blocks only while this feed has fewer than the display limit.
    while (c.lower > floor && visible().length < EVENT_FEED_LIMIT) {
      const wave: BlockRange[] = []
      let to = c.lower - 1n
      while (wave.length < EVENT_FETCH_CONCURRENCY && to >= floor) {
        const candidate = to >= LOG_CHUNK_BLOCKS - 1n ? to - (LOG_CHUNK_BLOCKS - 1n) : 0n
        const start = candidate < floor ? floor : candidate
        wave.push({ fromBlock: start, toBlock: to })
        if (start === 0n) break
        to = start - 1n
      }
      if (wave.length === 0) break
      const res = await scanWave(wave)
      if (res.complete > 0) c.lower = wave[res.complete - 1].fromBlock
      if (res.failed) throw res.failed.error
    }
  } catch (err) {
    // Successful contiguous ranges remain cached. The failed range is fetched again
    // on the next refresh; it is never treated as an empty range.
    if (!c.headHash) {
      // Retain the previous cursor only if it can be checked for reorgs.
      const blk = await publicClient.getBlock({ blockNumber: c.head }).catch(() => null)
      if (blk?.hash) c.headHash = blk.hash
    }
    throw err
  }

  const seen = new Set<string>()
  c.collected = c.collected.filter((e) => {
    if (e.item.blockNumber < floor || seen.has(e.item.id)) return false
    seen.add(e.item.id)
    return true
  })
  for (const bn of c.blockTimes.keys()) {
    if (bn < floor) c.blockTimes.delete(bn)
  }
  const collected = c.collected.filter((e) => inScope(e.item.planId))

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
          const cached = c.blockTimes.get(bn)
          if (cached !== undefined) {
            blockTimes.set(bn, cached)
          } else {
            const blk = await publicClient.getBlock({ blockNumber: bn })
            blockTimes.set(bn, Number(blk.timestamp))
            c.blockTimes.set(bn, Number(blk.timestamp))
          }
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
  for (const [id, token] of c.tokens) {
    if (!tokenByPlan.has(id)) tokenByPlan.set(id, token)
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
          if (raw?.tokenIn) {
              tokenByPlan.set(planId, raw.tokenIn)
              c.tokens.set(planId, raw.tokenIn)
            }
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
