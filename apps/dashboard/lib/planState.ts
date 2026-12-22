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
