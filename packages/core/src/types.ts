import { formatUnits } from "viem";
import { getTokenByAddress } from "./qms.js";

export const BPS_DENOMINATOR = 10_000n;
export const MAX_SLIPPAGE_BPS = 1000;
export const MIN_INTERVAL_SECONDS = 60;

export enum ActionType {
  DcaSwap = 0,
  RecurringSend = 1,
}

export enum PlanStatus {
  Active = 0,
  Paused = 1,
  Cancelled = 2,
}

export interface OnChainPlan {
  planId: bigint;
  owner: `0x${string}`;
  actionType: ActionType;
  status: PlanStatus;
  tokenIn: `0x${string}`;
  tokenOut: `0x${string}`;
  recipient: `0x${string}`;
  amountPerRun: bigint;
  intervalSeconds: bigint;
  nextRunAt: bigint;
  maxRuns: bigint;
  runsCompleted: bigint;
  expiresAt: bigint;
  maxSlippageBps: number;
  dailyCap: bigint;
  dayWindowStart: bigint;
  spentInDay: bigint;
  balance: bigint;
  swapPath: `0x${string}`[];
  isDue: boolean;
}

export type VaultEventKind =
  | "PlanCreated"
  | "PlanFunded"
  | "PlanExecuted"
  | "PlanPaused"
  | "PlanResumed"
  | "PlanCancelled"
  | "PlanWithdrawn";

export interface VaultEventItem {
  id: string;
  kind: VaultEventKind;
  planId: bigint;
  blockNumber: bigint;
  txHash: `0x${string}`;
  timestamp?: number;
  actor?: `0x${string}`;
  actionType?: ActionType;
  amountIn?: bigint;
  amountOut?: bigint;
  amount?: bigint;
  remainingBalance?: bigint;
  runsCompleted?: bigint;
  tokenIn?: `0x${string}`;
  tokenOut?: `0x${string}`;
}

export type KeeperRunOutcome =
  | "executed"
  | "simulated"
  | "skipped_quote_failed"
  | "skipped_flagged"
  | "skipped_backoff"
  | "failed";

export interface KeeperRunRecord {
  timestamp: string;
  planId: string;
  actionType: "DcaSwap" | "RecurringSend";
  outcome: KeeperRunOutcome;
  dryRun: boolean;
  minAmountOutHint?: string;
  expectedOut?: string;
  txHash?: string;
  error?: string;
}

export interface KeeperHealthResponse {
  ok: boolean;
  network: string;
  chainId: number;
  vaultAddress: string | null;
  dryRun: boolean;
  keeperAddress: string | null;
  lastPollAt: string | null;
  pollCount: number;
  flaggedPlanIds: string[];
  recentRuns: KeeperRunRecord[];
}

/**
 * Computes the slippage-protected minimum output amount matching RecurringVault.sol:
 * (expectedOut * (10_000 - maxSlippageBps)) / 10_000
 */
export function computeMinAmountOut(expectedOut: bigint, maxSlippageBps: number): bigint {
  if (expectedOut <= 0n) return 0n;
  if (maxSlippageBps < 0 || maxSlippageBps > MAX_SLIPPAGE_BPS) {
    throw new RangeError(`maxSlippageBps must be between 0 and ${MAX_SLIPPAGE_BPS}`);
  }
  return (expectedOut * (BPS_DENOMINATOR - BigInt(maxSlippageBps))) / BPS_DENOMINATOR;
}

export function formatTokenAmount(amount: bigint, tokenAddressOrDecimals: string | number, maxFraction = 4): string {
  const decimals =
    typeof tokenAddressOrDecimals === "number"
      ? tokenAddressOrDecimals
      : (getTokenByAddress(tokenAddressOrDecimals)?.decimals ?? 18);
  const raw = formatUnits(amount, decimals);
  const [whole, frac] = raw.split(".");
  if (!frac) return whole;
  const trimmed = frac.slice(0, maxFraction).replace(/0+$/, "");
  if (trimmed) return `${whole}.${trimmed}`;
  // Tiny non-zero amounts (e.g. 0.00001 USDC) must not be displayed as "0".
  if (whole === "0" && amount !== 0n) {
    const firstSignificant = frac.search(/[1-9]/);
    if (firstSignificant >= 0) {
      return `0.${frac.slice(0, Math.min(frac.length, firstSignificant + 2)).replace(/0+$/, "")}`;
    }
  }
  return whole;
}

export function formatInterval(seconds: number | bigint): string {
  const s = Number(seconds);
  if (s < 120) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) {
    const h = s / 3600;
    return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
  }
  const d = s / 86400;
  if (d === 7) return "Weekly";
  if (d === 1) return "Daily";
  return Number.isInteger(d) ? `${d}d` : `${d.toFixed(1)}d`;
}

export function planStatusLabel(status: PlanStatus): "Active" | "Paused" | "Cancelled" {
  switch (status) {
    case PlanStatus.Active:
      return "Active";
    case PlanStatus.Paused:
      return "Paused";
    case PlanStatus.Cancelled:
      return "Cancelled";
  }
}

export function actionTypeLabel(actionType: ActionType): "DcaSwap" | "RecurringSend" {
  return actionType === ActionType.DcaSwap ? "DcaSwap" : "RecurringSend";
}
