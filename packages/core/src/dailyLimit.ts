// Atomic rolling-24h transaction counter. The previous executeAction path
// counted `executed` rows and then sent, so two concurrent rules could both
// observe 49 and both land — exceeding maxDailyTxCount. Reservation happens
// inside a write-locked transaction so only one caller can take the last slot.

import { Prisma } from '@prisma/client'
import { prisma } from './db'
import { APP_LIMITS } from './config'

const LOCK_KEY = 'lock.dailyTx'
const WINDOW_MS = 24 * 3600 * 1000

export class DailyLimitExceededError extends Error {
  readonly used: number
  readonly max: number
  constructor(used: number, max: number) {
    super(`App limit: daily tx count ${used} >= ${max}`)
    this.name = 'DailyLimitExceededError'
    this.used = used
    this.max = max
  }
}

async function usedSlots(
  db: Prisma.TransactionClient | typeof prisma,
  since: Date
): Promise<number> {
  // Sequential on purpose: Prisma's SQLite interactive transactions cannot run
  // overlapping queries ("Transaction already closed: A batch query...").
  const reserved = await db.dailyTxReservation.count({ where: { createdAt: { gte: since } } })
  // Every live send since this fix holds a reservation (kept after success).
  // Also count executed rows that have NO reservation: pre-upgrade rows and
  // executed policy_set rows written by sync.ts. max() undercounted whenever
  // such rows coexisted with in-flight reservations.
  const reservedIds = (
    await db.dailyTxReservation.findMany({
      where: { createdAt: { gte: since } },
      select: { actionId: true },
    })
  ).map((r) => r.actionId)
  const executedUnreserved = await db.action.count({
    where: {
      status: 'executed',
      createdAt: { gte: since },
      ...(reservedIds.length > 0 ? { id: { notIn: reservedIds } } : {}),
    },
  })
  return reserved + executedUnreserved
}

function isTransientDbError(err: unknown): boolean {
  const code = (err as { code?: string })?.code
  const msg = String((err as { message?: string })?.message ?? err)
  return (
    code === 'P1008' ||
    code === 'P2028' ||
    code === 'P2034' ||
    /database is locked|SQLITE_BUSY|timed out|Transaction already closed/i.test(msg)
  )
}

// In-process queue so concurrent executeAction calls in this worker do not
// stampede SQLite. Cross-process safety still comes from the DB transaction.
let reserveChain: Promise<unknown> = Promise.resolve()

/** Read-only check used by dry-run (does not consume a slot). */
export async function dailyTxCount(now = new Date()): Promise<number> {
  return usedSlots(prisma, new Date(now.getTime() - WINDOW_MS))
}

/**
 * Atomically reserve one daily slot for `actionId`. Throws
 * DailyLimitExceededError when the rolling 24h cap is already reached.
 */
export async function reserveDailyTxSlot(
  actionId: string,
  max = APP_LIMITS.maxDailyTxCount
): Promise<void> {
  const run = reserveChain.then(() => reserveDailyTxSlotOnce(actionId, max))
  reserveChain = run.catch(() => {})
  return run
}

async function reserveDailyTxSlotOnce(actionId: string, max: number): Promise<void> {
  const since = new Date(Date.now() - WINDOW_MS)
  let lastErr: unknown
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await prisma.$transaction(
        async (tx) => {
          // Write the lock row first so SQLite serializes concurrent reservers.
          await tx.setting.upsert({
            where: { key: LOCK_KEY },
            create: { key: LOCK_KEY, value: String(Date.now()) },
            update: { value: String(Date.now()) },
          })
          const used = await usedSlots(tx, since)
          if (used >= max) throw new DailyLimitExceededError(used, max)
          await tx.dailyTxReservation.create({ data: { actionId } })
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 10_000,
          timeout: 10_000,
        }
      )
      return
    } catch (e) {
      if (e instanceof DailyLimitExceededError) throw e
      lastErr = e
      if (!isTransientDbError(e) || attempt === 7) throw e
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
    }
  }
  throw lastErr
}

/** Give the slot back when the send did not actually execute. */
export async function releaseDailyTxSlot(actionId: string): Promise<void> {
  await prisma.dailyTxReservation.deleteMany({ where: { actionId } }).catch((e) => {
    console.error('[dailyLimit] failed to release reservation:', e)
  })
}
