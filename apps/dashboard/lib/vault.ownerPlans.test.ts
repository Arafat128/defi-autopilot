import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ActionType, PlanStatus, QMS_TESTNET_2, type OnChainPlan } from '@qms/core'
import type { PublicClient } from 'viem'
import {
  connectedPlansEmptyMessage,
  derivePlanIsDue,
  PLAN_LOAD_ERROR_MESSAGE,
} from './planState'
import {
  PLAN_RPC_CONCURRENCY,
  PLAN_RPC_RETRY_ATTEMPTS,
  clearPlanSwapPathCache,
  fetchOwnerPlans,
} from './vault'

const OWNER = '0x1111111111111111111111111111111111111111' as const
const OTHER = '0x3333333333333333333333333333333333333333' as const
const VAULT = '0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf' as const
const NOW = 1_800_000_000
const USDC = QMS_TESTNET_2.tokens.USDC.address
const WQMS = QMS_TESTNET_2.tokens.WQMS.address

function plan(o: Partial<OnChainPlan> = {}): OnChainPlan {
  return {
    planId: 1n,
    owner: OWNER,
    actionType: ActionType.RecurringSend,
    status: PlanStatus.Active,
    tokenIn: USDC,
    tokenOut: '0x0000000000000000000000000000000000000000',
    recipient: '0x2222222222222222222222222222222222222222',
    amountPerRun: 10n,
    intervalSeconds: 60n,
    nextRunAt: BigInt(NOW + 30),
    maxRuns: 4n,
    runsCompleted: 1n,
    expiresAt: 0n,
    maxSlippageBps: 0,
    dailyCap: 0n,
    dayWindowStart: 0n,
    spentInDay: 0n,
    balance: 100n,
    swapPath: [],
    isDue: false,
    ...o,
  }
}

function rawPlan(planId: bigint, owner: `0x${string}`, o: Record<string, unknown> = {}) {
  return {
    owner,
    actionType: ActionType.DcaSwap,
    status: PlanStatus.Active,
    tokenIn: USDC,
    tokenOut: WQMS,
    recipient: owner,
    amountPerRun: 10n,
    intervalSeconds: 60n,
    nextRunAt: BigInt(NOW - 5),
    maxRuns: 4n,
    runsCompleted: 1n,
    expiresAt: 0n,
    maxSlippageBps: 100,
    dailyCap: 0n,
    dayWindowStart: 0n,
    spentInDay: 0n,
    balance: 100n,
    ...o,
    planId,
  }
}

function mockVault(opts: {
  ownerIds: bigint[]
  plans: Record<string, ReturnType<typeof rawPlan>>
  nextPlanId?: bigint
  paused?: boolean
  fail?: (call: { functionName: string; args?: readonly unknown[] }) => unknown
  delayMs?: number
}) {
  const calls: { functionName: string; args?: readonly unknown[] }[] = []
  let inFlight = 0
  let maxInFlight = 0
  const client = {
    readContract: async ({
      functionName,
      args,
    }: {
      functionName: string
      args?: readonly unknown[]
    }) => {
      calls.push({ functionName, args })
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (opts.delayMs) await new Promise((res) => setTimeout(res, opts.delayMs))
      inFlight -= 1
      const failure = opts.fail?.({ functionName, args })
      if (failure) throw failure
      if (functionName === 'paused') return Boolean(opts.paused)
      if (functionName === 'nextPlanId') return opts.nextPlanId ?? 93n
      if (functionName === 'getOwnerPlanIds') return opts.ownerIds
      if (functionName === 'getPlan') {
        const found = opts.plans[String(args?.[0])]
        if (!found) throw new Error('PlanNotFound')
        return found
      }
      if (functionName === 'getPlanSwapPath') return [USDC, WQMS]
      if (functionName === 'isPlanDue') throw new Error('isPlanDue should not be called')
      throw new Error('unexpected ' + functionName)
    },
  }
  return {
    client: client as unknown as PublicClient,
    calls,
    max: () => maxInFlight,
    names: () => calls.map((c) => c.functionName),
  }
}

function http429(): Error & { status: number } {
  const err = new Error('HTTP request failed. Status: 429 Too Many Requests') as Error & { status: number }
  err.status = 429
  return err
}

describe('owner plan loading avoids vault-wide RPC fan-out', () => {
  it('derives isDue from the plan struct and vault pause flag', () => {
    const due = plan({ nextRunAt: BigInt(NOW - 1), balance: 100n, amountPerRun: 10n })
    assert.equal(derivePlanIsDue(due, false, NOW), true)
    assert.equal(derivePlanIsDue(due, true, NOW), false)
    assert.equal(derivePlanIsDue(plan({ status: PlanStatus.Cancelled, nextRunAt: 1n }), false, NOW), false)
    assert.equal(derivePlanIsDue(plan({ runsCompleted: 4n, maxRuns: 4n, nextRunAt: 1n }), false, NOW), false)
  })

  it('reads only the connected wallet plan IDs from a vault with 92+ plans', async () => {
    clearPlanSwapPathCache()
    const ownerIds = [7n, 21n, 88n]
    const plans = Object.fromEntries(
      ownerIds.map((id) => [id.toString(), rawPlan(id, OWNER, id === 88n ? { status: PlanStatus.Cancelled } : {})])
    )
    const m = mockVault({ ownerIds, plans, nextPlanId: 93n, delayMs: 5 })
    const snap = await fetchOwnerPlans(m.client, VAULT, OWNER, {
      nowSec: NOW,
      retryBaseMs: 1,
      sleep: async () => undefined,
    })
    assert.equal(snap.plans.length, 3)
    assert.deepEqual(
      snap.plans.map((p) => p.planId),
      [88n, 21n, 7n]
    )
    assert.equal(snap.plans.find((p) => p.planId === 88n)?.status, PlanStatus.Cancelled)
    assert.ok(m.names().includes('getOwnerPlanIds'))
    assert.equal(m.names().includes('nextPlanId'), false)
    assert.equal(m.names().includes('isPlanDue'), false)
    const planReads = m.calls.filter((c) => c.functionName === 'getPlan').map((c) => c.args?.[0])
    assert.deepEqual(
      [...planReads].sort((a, b) => Number((a as bigint) - (b as bigint))),
      ownerIds
    )
    for (const id of planReads) assert.ok(ownerIds.includes(id as bigint))
    assert.ok(m.calls.length <= 13, `rpc calls ${m.calls.length}`)
    assert.ok(m.max() <= PLAN_RPC_CONCURRENCY, `concurrency ${m.max()}`)
    const ownerArg = m.calls.find((c) => c.functionName === 'getOwnerPlanIds')?.args?.[0]
    assert.equal(String(ownerArg).toLowerCase(), OWNER.toLowerCase())
    assert.notEqual(String(ownerArg).toLowerCase(), OTHER.toLowerCase())
  })

  it('caches immutable swap paths and keeps concurrency at most 4', async () => {
    clearPlanSwapPathCache()
    const ownerIds = [1n, 2n, 3n, 4n, 5n, 6n]
    const plans = Object.fromEntries(ownerIds.map((id) => [id.toString(), rawPlan(id, OWNER)]))
    const m = mockVault({ ownerIds, plans, delayMs: 8 })
    await fetchOwnerPlans(m.client, VAULT, OWNER, { nowSec: NOW, retryBaseMs: 1, sleep: async () => undefined })
    const firstPathReads = m.calls.filter((c) => c.functionName === 'getPlanSwapPath').length
    assert.equal(firstPathReads, ownerIds.length)
    assert.ok(m.max() <= PLAN_RPC_CONCURRENCY)
    await fetchOwnerPlans(m.client, VAULT, OWNER, { nowSec: NOW, retryBaseMs: 1, sleep: async () => undefined })
    const secondPathReads = m.calls.filter((c) => c.functionName === 'getPlanSwapPath').length
    assert.equal(secondPathReads, firstPathReads)
  })

  it('retries HTTP 429 with backoff and surfaces failure after retries exhaust', async () => {
    clearPlanSwapPathCache()
    const ownerIds = [4n]
    const plans = { '4': rawPlan(4n, OWNER) }
    let pausedAttempts = 0
    const sleeps: number[] = []
    const recovering = mockVault({
      ownerIds,
      plans,
      fail: ({ functionName }) => {
        if (functionName !== 'paused') return undefined
        pausedAttempts += 1
        if (pausedAttempts < 3) return http429()
        return undefined
      },
    })
    const snap = await fetchOwnerPlans(recovering.client, VAULT, OWNER, {
      nowSec: NOW,
      retryBaseMs: 10,
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    })
    assert.equal(snap.plans.length, 1)
    assert.deepEqual(sleeps, [10, 20])

    const exhausted = mockVault({
      ownerIds,
      plans,
      fail: () => http429(),
    })
    const exhaustedSleeps: number[] = []
    await assert.rejects(
      () =>
        fetchOwnerPlans(exhausted.client, VAULT, OWNER, {
          nowSec: NOW,
          retryBaseMs: 5,
          sleep: async (ms) => {
            exhaustedSleeps.push(ms)
          },
        }),
      /429/
    )
    assert.equal(exhausted.calls.filter((c) => c.functionName === 'paused').length, PLAN_RPC_RETRY_ATTEMPTS)
    assert.ok(exhaustedSleeps.includes(5))
    assert.ok(exhaustedSleeps.includes(10))
    assert.ok(exhaustedSleeps.includes(20))
    assert.equal(connectedPlansEmptyMessage({ plansLoaded: false, loading: false, loadError: true }), null)
    assert.equal(PLAN_LOAD_ERROR_MESSAGE, "Couldn't load your plans. Please retry.")
    assert.equal(PLAN_LOAD_ERROR_MESSAGE.includes('No plans yet'), false)
  })
})
