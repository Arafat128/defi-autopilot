import { PlanStatus, type OnChainPlan } from '@qms/core'

export interface PlanViewState {
  runsFinished: boolean
  expired: boolean
  isCompleted: boolean
  isExpired: boolean
  isFinished: boolean
  canManage: boolean
  showCountdown: boolean
  dailyCapReached: boolean
}

/**
 * Derives what a plan card should show. A plan whose runs are used up (or that has expired)
 * counts as finished whether it is Active or Paused, so finished plans never offer
 * Fund / Pause / Resume / Cancel. Cancelled plans keep their Cancelled badge.
 */
export function getPlanViewState(
  plan: Pick<
    OnChainPlan,
    | 'status'
    | 'owner'
    | 'maxRuns'
    | 'runsCompleted'
    | 'expiresAt'
    | 'dailyCap'
    | 'dayWindowStart'
    | 'spentInDay'
    | 'amountPerRun'
  >,
  nowSec: number | null,
  viewer: string | null | undefined
): PlanViewState {
  const runsFinished = plan.maxRuns !== 0n && plan.runsCompleted >= plan.maxRuns
  const expired = plan.expiresAt !== 0n && nowSec !== null && nowSec >= Number(plan.expiresAt)
  const cancelled = plan.status === PlanStatus.Cancelled
  const isCompleted = !cancelled && runsFinished
  const isExpired = !cancelled && !runsFinished && expired
  const isFinished = isCompleted || isExpired
  const isOwner = Boolean(viewer && viewer.toLowerCase() === plan.owner.toLowerCase())
  const canManage = isOwner && !cancelled && !isFinished
  const showCountdown = plan.status === PlanStatus.Active && !isFinished

  // Mirror RecurringVault.isPlanDue: the daily cap blocks a run until the 1-day window rolls over.
  const dailySpent =
    plan.dayWindowStart === 0n || (nowSec !== null && nowSec >= Number(plan.dayWindowStart) + 86400)
      ? 0n
      : plan.spentInDay
  const dailyCapReached = plan.dailyCap !== 0n && dailySpent + plan.amountPerRun > plan.dailyCap

  return { runsFinished, expired, isCompleted, isExpired, isFinished, canManage, showCountdown, dailyCapReached }
}

/**
 * Mirrors RecurringVault.isPlanDue using the plan struct, vault pause flag, and a unix timestamp.
 * Completed, cancelled, paused, expired, underfunded, and daily-capped plans are not due.
 */
export function derivePlanIsDue(
  plan: Pick<
    OnChainPlan,
    | 'status'
    | 'expiresAt'
    | 'nextRunAt'
    | 'maxRuns'
    | 'runsCompleted'
    | 'balance'
    | 'amountPerRun'
    | 'dailyCap'
    | 'dayWindowStart'
    | 'spentInDay'
  >,
  vaultPaused: boolean,
  nowSec: number
): boolean {
  if (vaultPaused) return false
  if (plan.status !== PlanStatus.Active) return false
  if (plan.expiresAt !== 0n && nowSec >= Number(plan.expiresAt)) return false
  if (nowSec < Number(plan.nextRunAt)) return false
  if (plan.maxRuns !== 0n && plan.runsCompleted >= plan.maxRuns) return false
  if (plan.balance < plan.amountPerRun) return false
  if (plan.dailyCap !== 0n) {
    const spent =
      plan.dayWindowStart === 0n || nowSec >= Number(plan.dayWindowStart) + 86400 ? 0n : plan.spentInDay
    if (spent + plan.amountPerRun > plan.dailyCap) return false
  }
  return true
}

export const PLAN_LOAD_ERROR_MESSAGE = "Couldn't load your plans. Please retry."

/** Empty-list copy after a connected-wallet plan load. Failed loads never look like "no plans yet". */
export function connectedPlansEmptyMessage(opts: {
  plansLoaded: boolean
  loading: boolean
  loadError: boolean
}): string | null {
  if (opts.loadError) return null
  if (!opts.plansLoaded && opts.loading) return 'Loading your plans…'
  return 'No plans yet for this wallet. Use the builder above to create your first recurring schedule.'
}

/** Plans that still count down toward a future run (Active and not finished). */
export function isCountingPlan(
  plan: Pick<OnChainPlan, 'status' | 'maxRuns' | 'runsCompleted' | 'expiresAt'>,
  nowSec: number | null
): boolean {
  return (
    plan.status === PlanStatus.Active &&
    !(plan.maxRuns !== 0n && plan.runsCompleted >= plan.maxRuns) &&
    !(plan.expiresAt !== 0n && nowSec !== null && nowSec >= Number(plan.expiresAt))
  )
}
