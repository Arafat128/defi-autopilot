import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  ActionType,
  PlanStatus,
  QMS_TESTNET_2,
  computeMinAmountOut,
  formatTokenAmount,
  getTokenByAddress,
  buildDefaultSwapPath,
  type KeeperRunRecord,
  type OnChainPlan,
} from "@qms/core";
import { FailureTracker, processPlan } from "./logic.js";
import { startHealthServer } from "./healthServer.js";
import { RecurringKeeper } from "./keeper.js";
import { loadWorkerConfig } from "./config.js";

function makePlan(overrides: Partial<OnChainPlan> = {}): OnChainPlan {
  return {
    planId: 1n,
    owner: "0x1111111111111111111111111111111111111111",
    actionType: ActionType.RecurringSend,
    status: PlanStatus.Active,
    tokenIn: QMS_TESTNET_2.tokens.USDC.address,
    tokenOut: "0x0000000000000000000000000000000000000000",
    recipient: "0x2222222222222222222222222222222222222222",
    amountPerRun: 10_000_000n,
    intervalSeconds: 300n,
    nextRunAt: 1_700_000_000n,
    maxRuns: 10n,
    runsCompleted: 0n,
    expiresAt: 0n,
    maxSlippageBps: 0,
    dailyCap: 0n,
    dayWindowStart: 0n,
    spentInDay: 0n,
    balance: 100_000_000n,
    swapPath: [],
    isDue: true,
    ...overrides,
  };
}

const health = () => ({
  ok: true as const,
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
  await new Promise<void>((resolve) => (server.listening ? resolve() : server.once("listening", () => resolve())));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  try {
    await fn("http://127.0.0.1:" + addr.port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("stress: /trigger auth and concurrency", () => {
  const SECRET = "stress-secret-" + "x".repeat(40);

  it("auth edge cases: short, long, prefix, case, whitespace, empty bearer", async () => {
    let calls = 0;
    await withServer({ triggerSecret: SECRET, onTrigger: async () => { calls++; return []; } }, async (base) => {
      const post = (headers: Record<string, string>) => fetch(base + "/trigger", { method: "POST", headers });
      const cases: Record<string, string>[] = [
        {},
        { Authorization: "Bearer " },
        { Authorization: "Bearer " + SECRET.slice(0, -1) },
        { Authorization: "Bearer " + SECRET + "x" },
        { Authorization: "Bearer " + SECRET.toUpperCase() },
        { Authorization: SECRET },
        { Authorization: "Basic " + SECRET },
        { "x-keeper-trigger-secret": SECRET + " " + "y" },
        { "x-keeper-trigger-secret": "   " },
      ];
      for (const h of cases) {
        const res = await post(h);
        assert.equal(res.status, 401, JSON.stringify(h).slice(0, 60));
      }
      assert.equal(calls, 0);
      assert.equal((await post({ Authorization: "bearer " + SECRET })).status, 200);
      assert.equal((await post({ Authorization: "Bearer   " + SECRET + "  " })).status, 200);
      assert.equal(calls, 2);
    });
  });

  it("unset/blank secret -> 503 even with a header; GET /trigger never triggers", async () => {
    let calls = 0;
    await withServer({ triggerSecret: "   ", onTrigger: async () => { calls++; return []; } }, async (base) => {
      const res = await fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer x" } });
      assert.equal(res.status, 503);
    });
    await withServer({ triggerSecret: SECRET, onTrigger: async () => { calls++; return []; } }, async (base) => {
      const get = await fetch(base + "/trigger", { headers: { Authorization: "Bearer " + SECRET } });
      assert.ok(get.status === 404 || get.status === 405);
      const opt = await fetch(base + "/trigger", { method: "OPTIONS" });
      assert.equal(opt.status, 204);
      const missing = await fetch(base + "/nope");
      assert.equal(missing.status, 404);
    });
    assert.equal(calls, 0);
  });

  it("20 parallel triggers never overlap execution and the lock is released afterwards", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let executions = 0;
    let polling = false;
    // Mirrors RecurringKeeper.pollOnce's single-flight guard.
    const pollOnce = async (): Promise<KeeperRunRecord[]> => {
      if (polling) return [];
      polling = true;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise((r) => setTimeout(r, 30));
        executions++;
        return [];
      } finally {
        inFlight--;
        polling = false;
      }
    };
    await withServer({ triggerSecret: SECRET, onTrigger: pollOnce }, async (base) => {
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer " + SECRET } })
        )
      );
      for (const r of results) assert.equal(r.status, 200);
      assert.equal(maxInFlight, 1);
      assert.ok(executions >= 1 && executions < 20, "executions=" + executions);
      const before = executions;
      const after = await fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer " + SECRET } });
      assert.equal(after.status, 200);
      assert.equal(executions, before + 1, "lock released after burst");
    });
  });

  it("trigger handler throwing -> 500 without leaking details, next trigger still works", async () => {
    let n = 0;
    await withServer(
      {
        triggerSecret: SECRET,
        onTrigger: async () => {
          n++;
          if (n === 1) throw new Error("rpc exploded at /srv/internal/path");
          return [];
        },
      },
      async (base) => {
        const bad = await fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer " + SECRET } });
        assert.equal(bad.status, 500);
        const text = await bad.text();
        assert.ok(!text.includes("internal/path"));
        const ok = await fetch(base + "/trigger", { method: "POST", headers: { Authorization: "Bearer " + SECRET } });
        assert.equal(ok.status, 200);
      }
    );
  });
});

describe("stress: keeper loop with mock JSON-RPC", () => {
  it("RPC failures are contained and polling recovers on the next cycle", async () => {
    let fail = true;
    let calls = 0;
    const rpc = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        calls++;
        if (fail) {
          res.writeHead(500);
          res.end("boom");
          return;
        }
        const parsed = JSON.parse(body);
        const one = (p: { id: number; method: string }) => ({
          jsonrpc: "2.0",
          id: p.id,
          result:
            p.method === "eth_chainId"
              ? "0x4c18"
              : p.method === "eth_call"
                ? "0x" + (1).toString(16).padStart(64, "0") // nextPlanId = 1 -> no plans
                : "0x0",
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)));
      });
    });
    await new Promise<void>((r) => rpc.listen(0, "127.0.0.1", () => r()));
    const port = (rpc.address() as { port: number }).port;
    try {
      const cfg = loadWorkerConfig({
        QMS_RPC_URL: "http://127.0.0.1:" + port,
        DRY_RUN: "true",
        ENABLE_HEALTH_SERVER: "false",
      } as NodeJS.ProcessEnv);
      const keeper = new RecurringKeeper(cfg);
      const rejections: unknown[] = [];
      const onRej = (e: unknown) => rejections.push(e);
      process.on("unhandledRejection", onRej);
      const r1 = await keeper.pollOnce();
      assert.deepEqual(r1, []);
      assert.equal(keeper.getHealth().pollCount, 1, "lock released after RPC error");
      fail = false;
      const before = calls;
      await keeper.pollOnce();
      assert.ok(calls > before, "second poll reached RPC again");
      assert.equal(keeper.getHealth().pollCount, 2);
      await new Promise((r) => setTimeout(r, 20));
      process.off("unhandledRejection", onRej);
      assert.equal(rejections.length, 0);
    } finally {
      await new Promise<void>((r) => rpc.close(() => r()));
    }
  });

  it("overlapping pollOnce calls are single-flight", async () => {
    let hits = 0;
    const rpc = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        hits++;
        setTimeout(() => {
          const parsed = JSON.parse(body);
          const one = (p: { id: number }) => ({ jsonrpc: "2.0", id: p.id, result: "0x" + (1).toString(16).padStart(64, "0") });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)));
        }, 40);
      });
    });
    await new Promise<void>((r) => rpc.listen(0, "127.0.0.1", () => r()));
    const port = (rpc.address() as { port: number }).port;
    try {
      const keeper = new RecurringKeeper(
        loadWorkerConfig({ QMS_RPC_URL: "http://127.0.0.1:" + port, DRY_RUN: "true" } as NodeJS.ProcessEnv)
      );
      await Promise.all(Array.from({ length: 10 }, () => keeper.pollOnce()));
      assert.equal(keeper.getHealth().pollCount, 1);
      await keeper.pollOnce();
      assert.equal(keeper.getHealth().pollCount, 2);
      assert.ok(hits >= 1);
    } finally {
      await new Promise<void>((r) => rpc.close(() => r()));
    }
  });
});

describe("stress: processPlan batching, failures, dry-run", () => {
  const deps = (tracker: FailureTracker, over: Partial<Parameters<typeof processPlan>[1]> = {}) => ({
    dryRun: false,
    failureTracker: tracker,
    getQuoteOut: async () => 1_000_000n,
    simulateExecute: async () => 0n,
    writeExecute: async () => "0xabc" as `0x${string}`,
    nowMs: () => 1_000_000,
    ...over,
  });

  it("one reverting plan does not block the next plan in a batch", async () => {
    const tracker = new FailureTracker(3, 0, 0);
    const plans = [makePlan({ planId: 1n }), makePlan({ planId: 2n }), makePlan({ planId: 3n })];
    const out: (KeeperRunRecord | null)[] = [];
    for (const p of plans) {
      try {
        out.push(
          await processPlan(
            p,
            deps(tracker, {
              simulateExecute: async (id) => {
                if (id === 2n) throw new Error("execution reverted");
                return 0n;
              },
            })
          )
        );
      } catch {
        out.push(null);
      }
    }
    assert.deepEqual(out.map((r) => r?.outcome), ["executed", "failed", "executed"]);
  });

  it("plans that are not due (e.g. daily cap reached) are skipped without counting failures", async () => {
    const tracker = new FailureTracker();
    const r = await processPlan(makePlan({ isDue: false }), deps(tracker));
    assert.equal(r, null);
    assert.equal(tracker.getState(1n), undefined);
    const paused = await processPlan(makePlan({ status: PlanStatus.Paused }), deps(tracker));
    assert.equal(paused, null);
  });

  it("dry-run simulates and never writes", async () => {
    const tracker = new FailureTracker();
    let wrote = 0;
    const r = await processPlan(makePlan(), deps(tracker, { dryRun: true, writeExecute: async () => { wrote++; return "0x1"; } }));
    assert.equal(r?.outcome, "simulated");
    assert.equal(wrote, 0);
  });

  it("flags after 3 consecutive failures and resets on success", async () => {
    const tracker = new FailureTracker(3, 0, 0);
    const failing = deps(tracker, { simulateExecute: async () => { throw new Error("nope"); } });
    for (let i = 0; i < 3; i++) await processPlan(makePlan(), failing);
    assert.deepEqual(tracker.getFlaggedPlanIds(), ["1"]);
    const skipped = await processPlan(makePlan(), deps(tracker));
    assert.equal(skipped?.outcome, "skipped_flagged");
    tracker.unflag(1n);
    const ok = await processPlan(makePlan(), deps(tracker));
    assert.equal(ok?.outcome, "executed");
    assert.equal(tracker.getState(1n), undefined);

    // two failures then a success clears the counter
    await processPlan(makePlan(), failing);
    await processPlan(makePlan(), failing);
    await processPlan(makePlan(), deps(tracker));
    await processPlan(makePlan(), failing);
    assert.deepEqual(tracker.getFlaggedPlanIds(), []);
  });

  it("DCA quote failure is recorded and isolated", async () => {
    const tracker = new FailureTracker(3, 0, 0);
    const dca = makePlan({
      actionType: ActionType.DcaSwap,
      maxSlippageBps: 100,
      swapPath: [QMS_TESTNET_2.tokens.USDC.address, QMS_TESTNET_2.tokens.WQMS.address],
    });
    const r = await processPlan(dca, deps(tracker, { getQuoteOut: async () => { throw new Error("timeout"); } }));
    assert.equal(r?.outcome, "skipped_quote_failed");
    const dust = await processPlan(dca, deps(tracker, { getQuoteOut: async () => 0n }));
    assert.equal(dust?.outcome, "skipped_quote_failed");
  });
});

describe("stress: core helpers", () => {
  it("chain config matches QMS Testnet 2", () => {
    assert.equal(QMS_TESTNET_2.chainId, 19480);
    assert.equal(QMS_TESTNET_2.rpcUrl, "https://rpc.testnet.qms.finance");
    assert.equal(QMS_TESTNET_2.explorerUrl, "https://testnet.qmsscan.io");
    assert.equal(QMS_TESTNET_2.contracts.qwapRouter, "0x59Ca63b6C1e0B42377edB27d93AA9c1a211f1cb1");
    assert.equal(QMS_TESTNET_2.contracts.recurringVault, "0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf");
    assert.equal(QMS_TESTNET_2.tokens.USDC.decimals, 6);
  });

  it("formatting and slippage edge cases", () => {
    assert.equal(formatTokenAmount(0n, 6), "0");
    assert.equal(formatTokenAmount(1n, 6), "0.000001");
    assert.equal(formatTokenAmount(1_500_000n, 6), "1.5");
    assert.equal(formatTokenAmount(2n ** 256n - 1n, 18).length > 50, true);
    assert.equal(computeMinAmountOut(0n, 100), 0n);
    assert.equal(computeMinAmountOut(1n, 100), 0n);
    assert.equal(computeMinAmountOut(10_000n, 1000), 9_000n);
    assert.throws(() => computeMinAmountOut(1n, 1001));
    assert.equal(getTokenByAddress("not-an-address"), undefined);
    assert.equal(getTokenByAddress(null), undefined);
    assert.equal(getTokenByAddress(QMS_TESTNET_2.tokens.USDC.address.toLowerCase())?.symbol, "USDC");
    const p = buildDefaultSwapPath(QMS_TESTNET_2.tokens.USDC.address, QMS_TESTNET_2.tokens.WETH.address);
    assert.equal(p.length, 3);
  });
});
