import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ActionType,
  PlanStatus,
  QMS_TESTNET_2,
  computeMinAmountOut,
  type OnChainPlan,
} from "@qms/core";
import { FailureTracker, processPlan } from "./logic.js";

function makePlan(overrides: Partial<OnChainPlan> = {}): OnChainPlan {
  return {
    planId: 1n,
    owner: "0x1111111111111111111111111111111111111111",
    actionType: ActionType.DcaSwap,
    status: PlanStatus.Active,
    tokenIn: QMS_TESTNET_2.tokens.USDC.address,
    tokenOut: QMS_TESTNET_2.tokens.WQMS.address,
    recipient: "0x1111111111111111111111111111111111111111",
    amountPerRun: 10_000_000n, // 10 USDC
    intervalSeconds: 300n,
    nextRunAt: 1_700_000_000n,
    maxRuns: 10n,
    runsCompleted: 0n,
    expiresAt: 0n,
    maxSlippageBps: 100, // 1%
    dailyCap: 50_000_000n,
    dayWindowStart: 0n,
    spentInDay: 0n,
    balance: 100_000_000n,
    swapPath: [QMS_TESTNET_2.tokens.USDC.address, QMS_TESTNET_2.tokens.WQMS.address],
    isDue: true,
    ...overrides,
  };
}

describe("computeMinAmountOut", () => {
  it("applies bps slippage floor accurately", () => {
    assert.equal(computeMinAmountOut(1_000_000n, 100), 990_000n);
    assert.equal(computeMinAmountOut(1_000_000n, 50), 995_000n);
    assert.equal(computeMinAmountOut(1_000_000n, 1000), 900_000n);
    assert.equal(computeMinAmountOut(0n, 100), 0n);
  });

  it("rejects out-of-range slippage bps", () => {
    assert.throws(() => computeMinAmountOut(1000n, 1001), RangeError);
    assert.throws(() => computeMinAmountOut(1000n, -1), RangeError);
  });
});

describe("FailureTracker", () => {
  it("applies exponential backoff and auto-flags after maxConsecutiveFailures", () => {
    const tracker = new FailureTracker(3, 10_000, 60_000);
    const t0 = 1_000_000;

    assert.equal(tracker.checkBlockReason(1n, t0), null);

    // 1st failure: 10s backoff
    const s1 = tracker.recordFailure(1n, "rpc timeout", t0);
    assert.equal(s1.consecutiveFailures, 1);
    assert.equal(s1.flagged, false);
    assert.equal(tracker.checkBlockReason(1n, t0 + 5_000), "backoff");
    assert.equal(tracker.checkBlockReason(1n, t0 + 10_000), null);

    // 2nd failure: 20s backoff
    const s2 = tracker.recordFailure(1n, "slippage", t0 + 10_000);
    assert.equal(s2.consecutiveFailures, 2);
    assert.equal(s2.flagged, false);
    assert.equal(tracker.checkBlockReason(1n, t0 + 25_000), "backoff");
    assert.equal(tracker.checkBlockReason(1n, t0 + 30_000), null);

    // 3rd failure: flagged (auto-paused)
    const s3 = tracker.recordFailure(1n, "insufficient liquidity", t0 + 30_000);
    assert.equal(s3.consecutiveFailures, 3);
    assert.equal(s3.flagged, true);
    assert.equal(tracker.checkBlockReason(1n, t0 + 999_999_999), "flagged");
    assert.deepEqual(tracker.getFlaggedPlanIds(), ["1"]);

    // Reset clears flag
    tracker.recordSuccess(1n);
    assert.equal(tracker.checkBlockReason(1n, t0 + 999_999_999), null);
    assert.deepEqual(tracker.getFlaggedPlanIds(), []);
  });
});

describe("processPlan", () => {
  it("skips non-due or paused plans", async () => {
    const tracker = new FailureTracker();
    const res1 = await processPlan(makePlan({ isDue: false }), {
      dryRun: true,
      failureTracker: tracker,
      getQuoteOut: async () => 1_000n,
      simulateExecute: async () => 990n,
      writeExecute: async () => "0xabc",
    });
    assert.equal(res1, null);

    const res2 = await processPlan(makePlan({ status: PlanStatus.Paused, isDue: true }), {
      dryRun: true,
      failureTracker: tracker,
      getQuoteOut: async () => 1_000n,
      simulateExecute: async () => 990n,
      writeExecute: async () => "0xabc",
    });
    assert.equal(res2, null);
  });

  it("simulates DcaSwap in dry-run mode without calling writeExecute", async () => {
    const tracker = new FailureTracker();
    let writeCalled = false;
    let passedMinOut = 0n;

    const record = await processPlan(makePlan(), {
      dryRun: true,
      failureTracker: tracker,
      getQuoteOut: async () => 25_000_000_000_000_000_000n, // 25 WQMS
      simulateExecute: async (_id, minOut) => {
        passedMinOut = minOut;
        return 24_900_000_000_000_000_000n;
      },
      writeExecute: async () => {
        writeCalled = true;
        return "0x1234";
      },
    });

    assert.ok(record);
    assert.equal(record.outcome, "simulated");
    assert.equal(record.dryRun, true);
    assert.equal(writeCalled, false);
    assert.equal(passedMinOut, 24_750_000_000_000_000_000n); // 1% slippage floor
  });

  it("executes RecurringSend in live mode with minAmountOutHint = 0", async () => {
    const tracker = new FailureTracker();
    let quoteCalled = false;
    let passedMinOut = -1n;

    const record = await processPlan(
      makePlan({
        planId: 2n,
        actionType: ActionType.RecurringSend,
        tokenOut: "0x0000000000000000000000000000000000000000",
        recipient: "0x2222222222222222222222222222222222222222",
        maxSlippageBps: 0,
        swapPath: [],
      }),
      {
        dryRun: false,
        failureTracker: tracker,
        getQuoteOut: async () => {
          quoteCalled = true;
          return 0n;
        },
        simulateExecute: async (_id, minOut) => {
          passedMinOut = minOut;
          return 10_000_000n;
        },
        writeExecute: async () => "0xdeadbeef",
      }
    );

    assert.ok(record);
    assert.equal(quoteCalled, false);
    assert.equal(passedMinOut, 0n);
    assert.equal(record.outcome, "executed");
    assert.equal(record.txHash, "0xdeadbeef");
  });

  it("handles Qwap quote failure cleanly and auto-flags after 3 consecutive failures", async () => {
    const tracker = new FailureTracker(3, 1_000, 10_000);
    let now = 1_700_000_000_000;

    const run = () =>
      processPlan(makePlan({ planId: 7n }), {
        dryRun: false,
        nowMs: () => now,
        failureTracker: tracker,
        getQuoteOut: async () => {
          throw new Error("QwapRouter: INSUFFICIENT_LIQUIDITY");
        },
        simulateExecute: async () => 0n,
        writeExecute: async () => "0x0",
      });

    const r1 = await run();
    assert.equal(r1?.outcome, "skipped_quote_failed");

    // Immediately during backoff -> skipped_backoff
    const rBackoff = await run();
    assert.equal(rBackoff?.outcome, "skipped_backoff");

    // Advance past 1s backoff -> 2nd failure
    now += 2_000;
    const r2 = await run();
    assert.equal(r2?.outcome, "skipped_quote_failed");

    // Advance past 2s backoff -> 3rd failure -> flagged
    now += 5_000;
    const r3 = await run();
    assert.equal(r3?.outcome, "skipped_quote_failed");

    // Even far in the future, plan remains flagged
    now += 1_000_000;
    const rFlagged = await run();
    assert.equal(rFlagged?.outcome, "skipped_flagged");
  });
});
