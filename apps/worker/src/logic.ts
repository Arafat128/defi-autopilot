import {
  ActionType,
  PlanStatus,
  actionTypeLabel,
  computeMinAmountOut,
  type KeeperRunRecord,
  type OnChainPlan,
} from "@qms/core";

export interface PlanFailureState {
  consecutiveFailures: number;
  flagged: boolean;
  nextRetryAt: number;
  lastError: string;
}

export class FailureTracker {
  private readonly states = new Map<string, PlanFailureState>();

  constructor(
    private readonly maxConsecutiveFailures = 3,
    private readonly baseBackoffMs = 15_000,
    private readonly maxBackoffMs = 300_000
  ) {}

  getState(planId: bigint): PlanFailureState | undefined {
    return this.states.get(planId.toString());
  }

  checkBlockReason(planId: bigint, nowMs: number): "flagged" | "backoff" | null {
    const state = this.states.get(planId.toString());
    if (!state) return null;
    if (state.flagged) return "flagged";
    if (nowMs < state.nextRetryAt) return "backoff";
    return null;
  }

  recordSuccess(planId: bigint): void {
    this.states.delete(planId.toString());
  }

  recordFailure(planId: bigint, error: string, nowMs: number): PlanFailureState {
    const key = planId.toString();
    const prev = this.states.get(key);
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
    const flagged = consecutiveFailures >= this.maxConsecutiveFailures;
    const backoffDelay = Math.min(
      this.baseBackoffMs * 2 ** (consecutiveFailures - 1),
      this.maxBackoffMs
    );
    const next: PlanFailureState = {
      consecutiveFailures,
      flagged,
      nextRetryAt: flagged ? Number.POSITIVE_INFINITY : nowMs + backoffDelay,
      lastError: error,
    };
    this.states.set(key, next);
    return next;
  }

  unflag(planId: bigint): void {
    this.states.delete(planId.toString());
  }

  getFlaggedPlanIds(): string[] {
    const ids: string[] = [];
    for (const [id, st] of this.states.entries()) {
      if (st.flagged) ids.push(id);
    }
    return ids;
  }
}

export interface PlanExecutionDeps {
  dryRun: boolean;
  nowMs?: () => number;
  getQuoteOut: (amountIn: bigint, swapPath: `0x${string}`[]) => Promise<bigint>;
  simulateExecute: (planId: bigint, minAmountOutHint: bigint) => Promise<bigint>;
  writeExecute: (planId: bigint, minAmountOutHint: bigint) => Promise<`0x${string}`>;
  failureTracker: FailureTracker;
}

export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const short = (err as { shortMessage?: string }).shortMessage;
    return (short || err.message).slice(0, 240);
  }
  return String(err).slice(0, 240);
}

/**
 * Evaluates and executes (or dry-run simulates) a single due plan.
 * Returns null if the plan is not eligible to run right now.
 */
export async function processPlan(
  plan: OnChainPlan,
  deps: PlanExecutionDeps
): Promise<KeeperRunRecord | null> {
  if (plan.status !== PlanStatus.Active || !plan.isDue) {
    return null;
  }

  const nowMs = (deps.nowMs ?? Date.now)();
  const timestamp = new Date(nowMs).toISOString();
  const planIdStr = plan.planId.toString();
  const actionLabel = actionTypeLabel(plan.actionType);

  const blockReason = deps.failureTracker.checkBlockReason(plan.planId, nowMs);
  if (blockReason === "flagged") {
    return {
      timestamp,
      planId: planIdStr,
      actionType: actionLabel,
      outcome: "skipped_flagged",
      dryRun: deps.dryRun,
      error: deps.failureTracker.getState(plan.planId)?.lastError,
    };
  }
  if (blockReason === "backoff") {
    return {
      timestamp,
      planId: planIdStr,
      actionType: actionLabel,
      outcome: "skipped_backoff",
      dryRun: deps.dryRun,
    };
  }

  let minAmountOutHint = 0n;
  let expectedOut: bigint | undefined;

  if (plan.actionType === ActionType.DcaSwap) {
    if (plan.swapPath.length < 2) {
      const msg = "Invalid or empty swapPath for DcaSwap plan";
      deps.failureTracker.recordFailure(plan.planId, msg, nowMs);
      return {
        timestamp,
        planId: planIdStr,
        actionType: actionLabel,
        outcome: "skipped_quote_failed",
        dryRun: deps.dryRun,
        error: msg,
      };
    }

    try {
      expectedOut = await deps.getQuoteOut(plan.amountPerRun, plan.swapPath);
      minAmountOutHint = computeMinAmountOut(expectedOut, plan.maxSlippageBps);
      if (minAmountOutHint <= 0n) {
        const msg = "Computed minAmountOutHint is zero (insufficient liquidity or dust quote)";
        deps.failureTracker.recordFailure(plan.planId, msg, nowMs);
        return {
          timestamp,
          planId: planIdStr,
          actionType: actionLabel,
          outcome: "skipped_quote_failed",
          dryRun: deps.dryRun,
          expectedOut: expectedOut.toString(),
          minAmountOutHint: "0",
          error: msg,
        };
      }
    } catch (err) {
      const msg = `Qwap quote failed: ${formatErrorMessage(err)}`;
      deps.failureTracker.recordFailure(plan.planId, msg, nowMs);
      return {
        timestamp,
        planId: planIdStr,
        actionType: actionLabel,
        outcome: "skipped_quote_failed",
        dryRun: deps.dryRun,
        error: msg,
      };
    }
  }

  try {
    await deps.simulateExecute(plan.planId, minAmountOutHint);

    if (deps.dryRun) {
      deps.failureTracker.recordSuccess(plan.planId);
      return {
        timestamp,
        planId: planIdStr,
        actionType: actionLabel,
        outcome: "simulated",
        dryRun: true,
        expectedOut: expectedOut?.toString(),
        minAmountOutHint: minAmountOutHint.toString(),
      };
    }

    const txHash = await deps.writeExecute(plan.planId, minAmountOutHint);
    deps.failureTracker.recordSuccess(plan.planId);
    return {
      timestamp,
      planId: planIdStr,
      actionType: actionLabel,
      outcome: "executed",
      dryRun: false,
      expectedOut: expectedOut?.toString(),
      minAmountOutHint: minAmountOutHint.toString(),
      txHash,
    };
  } catch (err) {
    const msg = formatErrorMessage(err);
    deps.failureTracker.recordFailure(plan.planId, msg, nowMs);
    return {
      timestamp,
      planId: planIdStr,
      actionType: actionLabel,
      outcome: "failed",
      dryRun: deps.dryRun,
      expectedOut: expectedOut?.toString(),
      minAmountOutHint: minAmountOutHint.toString(),
      error: msg,
    };
  }
}
