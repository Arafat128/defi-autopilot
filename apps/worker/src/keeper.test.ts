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


import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { startHealthServer } from "./healthServer.js";

describe("BH-14 worker & ops regressions", () => {
  const repoRoot = path.resolve(process.cwd(), process.cwd().endsWith(`${path.sep}apps${path.sep}worker`) ? "../.." : ".");

  it("BH14-03: treats reverted execute receipt as failure and increments backoff", async () => {
    const tracker = new FailureTracker(3, 1_000, 10_000);
    const res = await processPlan(makePlan({ planId: 99n, actionType: ActionType.RecurringSend }), {
      dryRun: false,
      nowMs: () => 1_700_000_000_000,
      failureTracker: tracker,
      getQuoteOut: async () => 0n,
      simulateExecute: async () => 100_000_000n,
      writeExecute: async () => {
        throw new Error("execute transaction reverted on-chain: 0xdeadbeef");
      },
    });
    assert.equal(res?.outcome, "failed");
    assert.equal(tracker.getState(99n)?.consecutiveFailures, 1);
  });

  it("BH14-06: scripts/watchdog.sh is executable", () => {
    const stat = fs.statSync(path.join(repoRoot, "scripts/watchdog.sh"));
    assert.ok((stat.mode & 0o111) !== 0, "scripts/watchdog.sh must be executable");
  });

  it("BH14-07: startHealthServer handles EADDRINUSE without crashing the process", async () => {
    const blocker = http.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", () => resolve()));
    const addr = blocker.address();
    assert.ok(addr && typeof addr === "object");

    const s = startHealthServer("127.0.0.1", addr.port, () => ({
      ok: true,
      network: "QMS Testnet 2",
      chainId: 19480,
      dryRun: true,
      vaultAddress: null,
      keeperAddress: null,
      lastPollAt: null,
      pollCount: 0,
      flaggedPlanIds: [],
      recentRuns: [],
    }));

    await new Promise((r) => setTimeout(r, 150));
    s.close();
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  });

  it("BH14-08: scripts/clean-errors.ts exits cleanly without missing DB import", () => {
    const tsxBin = path.join(repoRoot, "node_modules/.bin/tsx");
    const r = spawnSync(tsxBin, ["scripts/clean-errors.ts"], { cwd: repoRoot, encoding: "utf8", timeout: 15000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /nothing to do/i);
  });
});

describe("Render Free wake-on-trigger endpoint", () => {
  type Health = ReturnType<Parameters<typeof startHealthServer>[2]>;
  const health = (): Health => ({
    ok: true,
    network: "QMS Testnet 2",
    chainId: 19480,
    dryRun: true,
    vaultAddress: null,
    keeperAddress: null,
    lastPollAt: null,
    pollCount: 0,
    flaggedPlanIds: [],
    recentRuns: [],
  });

  async function withServer(
    options: Parameters<typeof startHealthServer>[3],
    fn: (base: string) => Promise<void>
  ) {
    const server = startHealthServer("127.0.0.1", 0, health, options);
    await new Promise<void>((resolve) => {
      if (server.listening) resolve();
      else server.once("listening", () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    try {
      await fn("http://127.0.0.1:" + addr.port);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it("returns 503 when no trigger secret is configured", async () => {
    let calls = 0;
    await withServer({ triggerSecret: null, onTrigger: async () => { calls++; return []; } }, async (base) => {
      const res = await fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer anything" } });
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { ok: false, error: "Trigger secret not configured" });
    });
    assert.equal(calls, 0);
  });

  it("returns 401 for missing or wrong secret", async () => {
    let calls = 0;
    await withServer({ triggerSecret: "unit-test-secret", onTrigger: async () => { calls++; return []; } }, async (base) => {
      const missing = await fetch(base + "/trigger", { method: "POST" });
      assert.equal(missing.status, 401);
      const wrong = await fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer nope" } });
      assert.equal(wrong.status, 401);
      assert.deepEqual(await wrong.json(), { ok: false, error: "Unauthorized" });
      const wrongHeader = await fetch(base + "/trigger", { method: "POST", headers: { "x-keeper-trigger-secret": "nope" } });
      assert.equal(wrongHeader.status, 401);
    });
    assert.equal(calls, 0);
  });

  it("returns 200 and calls onTrigger with a valid secret (Bearer or X-Keeper-Trigger-Secret)", async () => {
    let calls = 0;
    await withServer({ triggerSecret: "unit-test-secret", onTrigger: async () => { calls++; return []; } }, async (base) => {
      const res = await fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer unit-test-secret" } });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { ok: boolean; triggeredAt: string; runsCount: number; runs: unknown[] };
      assert.equal(body.ok, true);
      assert.ok(!Number.isNaN(Date.parse(body.triggeredAt)));
      assert.equal(body.runsCount, 0);
      assert.deepEqual(body.runs, []);
      assert.equal(res.headers.get("access-control-allow-origin"), null);

      const viaHeader = await fetch(base + "/trigger", { method: "POST", headers: { "x-keeper-trigger-secret": "unit-test-secret" } });
      assert.equal(viaHeader.status, 200);

      const denied = await fetch(base + "/health", { headers: { Origin: "https://evil.example" } });
      assert.equal(denied.status, 403);
      const deniedPreflight = await fetch(base + "/health", { method: "OPTIONS", headers: { Origin: "https://example.com" } });
      assert.equal(deniedPreflight.status, 403);
      const allowed = await fetch(base + "/health", {
        headers: { Origin: "https://qms-recurring-dashboard.vercel.app" },
      });
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers.get("access-control-allow-origin"), "https://qms-recurring-dashboard.vercel.app");
      assert.equal(allowed.headers.get("x-frame-options"), "DENY");
      const preflight = await fetch(base + "/health", {
        method: "OPTIONS",
        headers: { Origin: "http://127.0.0.1:3000" },
      });
      assert.equal(preflight.status, 204);
      const h = await fetch(base + "/health");
      assert.equal(h.status, 200);
    });
    assert.equal(calls, 2);
  });
});
