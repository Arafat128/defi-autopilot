import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ActionType, PlanStatus, QMS_TESTNET_2, formatTokenAmount, type OnChainPlan } from "@qms/core";
import {
  connectedPlansEmptyMessage,
  getPlanViewState,
  isCountingPlan,
  PLAN_LOAD_ERROR_MESSAGE,
} from "../../dashboard/lib/planState.js";
import {
  parseExpiryDays,
  parseMaxRuns,
  parseSlippageBps,
  parseTokenAmountStrict,
} from "../../dashboard/lib/planInput.js";
import { formatCountdown } from "../../dashboard/lib/countdown.js";
import { originAllowed } from "../../dashboard/lib/cors.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PublicClient } from "viem";
import {
  EVENT_FETCH_CONCURRENCY,
  MAX_EVENT_LOOKBACK_BLOCKS,
  VAULT_DEPLOY_BLOCK,
  buildLogChunks,
  eventScanFloor,
  fetchVaultEvents,
} from "../../dashboard/lib/vaultEvents.js";

const OWNER = "0x1111111111111111111111111111111111111111" as const;
const NOW = 1_800_000_000;

function plan(o: Partial<OnChainPlan> = {}): OnChainPlan {
  return {
    planId: 1n,
    owner: OWNER,
    actionType: ActionType.RecurringSend,
    status: PlanStatus.Active,
    tokenIn: QMS_TESTNET_2.tokens.USDC.address,
    tokenOut: "0x0000000000000000000000000000000000000000",
    recipient: "0x2222222222222222222222222222222222222222",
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
  };
}

describe("regression: PlanCard state matrix", () => {
  it("active running plan is manageable by owner only", () => {
    const s = getPlanViewState(plan(), NOW, OWNER);
    assert.equal(s.isFinished, false);
    assert.equal(s.canManage, true);
    assert.equal(s.showCountdown, true);
    assert.equal(getPlanViewState(plan(), NOW, "0x3333333333333333333333333333333333333333").canManage, false);
    assert.equal(getPlanViewState(plan(), NOW, null).canManage, false);
    assert.equal(getPlanViewState(plan(), NOW, OWNER.toUpperCase().replace("0X", "0x")).canManage, true);
  });

  it("completed plan is finished whether Active or Paused", () => {
    for (const status of [PlanStatus.Active, PlanStatus.Paused]) {
      const s = getPlanViewState(plan({ status, runsCompleted: 4n, maxRuns: 4n }), NOW, OWNER);
      assert.equal(s.isCompleted, true, "status " + status);
      assert.equal(s.isFinished, true);
      assert.equal(s.canManage, false);
      assert.equal(s.showCountdown, false);
    }
  });

  it("expired plan is finished whether Active or Paused, boundary at expiresAt", () => {
    for (const status of [PlanStatus.Active, PlanStatus.Paused]) {
      const before = getPlanViewState(plan({ status, expiresAt: BigInt(NOW + 1) }), NOW, OWNER);
      assert.equal(before.isExpired, false);
      const at = getPlanViewState(plan({ status, expiresAt: BigInt(NOW) }), NOW, OWNER);
      assert.equal(at.isExpired, true, "status " + status);
      assert.equal(at.canManage, false);
    }
    // SSR (nowSec null) never marks expired, matching first client render
    assert.equal(getPlanViewState(plan({ expiresAt: 1n }), null, OWNER).isExpired, false);
    // expiresAt 0 never expires
    assert.equal(getPlanViewState(plan({ expiresAt: 0n }), NOW + 10 ** 9, OWNER).isExpired, false);
  });

  it("completed takes precedence over expired; cancelled keeps Cancelled", () => {
    const both = getPlanViewState(plan({ runsCompleted: 4n, expiresAt: BigInt(NOW - 5) }), NOW, OWNER);
    assert.equal(both.isCompleted, true);
    assert.equal(both.isExpired, false);
    const c = getPlanViewState(plan({ status: PlanStatus.Cancelled, runsCompleted: 4n }), NOW, OWNER);
    assert.equal(c.isCompleted, false);
    assert.equal(c.isFinished, false);
    assert.equal(c.canManage, false);
  });

  it("paused unfinished plan stays manageable (Resume)", () => {
    const s = getPlanViewState(plan({ status: PlanStatus.Paused }), NOW, OWNER);
    assert.equal(s.canManage, true);
    assert.equal(s.showCountdown, false);
  });

  it("maxRuns 0 is unlimited", () => {
    const s = getPlanViewState(plan({ maxRuns: 0n, runsCompleted: 999n }), NOW, OWNER);
    assert.equal(s.isCompleted, false);
  });

  it("daily cap window mirrors isPlanDue at 86399 / 86400", () => {
    const base = plan({ dailyCap: 20n, spentInDay: 20n, amountPerRun: 10n, dayWindowStart: BigInt(NOW) });
    assert.equal(getPlanViewState(base, NOW + 86399, OWNER).dailyCapReached, true);
    assert.equal(getPlanViewState(base, NOW + 86400, OWNER).dailyCapReached, false);
    assert.equal(getPlanViewState({ ...base, spentInDay: 10n }, NOW + 10, OWNER).dailyCapReached, false);
  });

  it("active counter excludes completed/expired but paused plans were never counted", () => {
    assert.equal(isCountingPlan(plan(), NOW), true);
    assert.equal(isCountingPlan(plan({ runsCompleted: 4n }), NOW), false);
    assert.equal(isCountingPlan(plan({ status: PlanStatus.Paused }), NOW), false);
  });

  it("countdown clamps negative deltas and formats", () => {
    assert.equal(formatCountdown(-5), "00:00");
    assert.equal(formatCountdown(65), "01:05");
    assert.equal(formatCountdown(90061), "1d 01h 01m");
  });
});

describe("regression: input validation", () => {
  const bad = (r: { ok: boolean }) => assert.equal(r.ok, false);
  it("token amounts reject negative, NaN, scientific notation, excess decimals", () => {
    for (const v of ["-1", "abc", "1e-5", "1e3", "NaN", "+2", "1,5", "0x10", "1.1234567", "1.0000001"]) {
      bad(parseTokenAmountStrict(v, 6, "Amount"));
    }
    const ok = parseTokenAmountStrict("1.123456", 6, "Amount");
    assert.ok(ok.ok && ok.value === 1_123_456n);
    const zero = parseTokenAmountStrict("0", 6, "Amount");
    assert.ok(zero.ok && zero.value === 0n);
    const tiny = parseTokenAmountStrict("0.00001", 6, "Amount");
    assert.ok(tiny.ok && tiny.value === 10n);
    const w = parseTokenAmountStrict("0.000000000000000001", 18, "Amount");
    assert.ok(w.ok && w.value === 1n);
  });

  it("max runs must be a whole non-negative number", () => {
    for (const v of ["-3", "1.5", "1e2", "abc"]) bad(parseMaxRuns(v));
    const z = parseMaxRuns("");
    assert.ok(z.ok && z.value === 0n);
    const t = parseMaxRuns("10");
    assert.ok(t.ok && t.value === 10n);
  });

  it("slippage out of bounds is rejected, not clamped", () => {
    for (const v of ["0", "1001", "5000", "-5", "1.5", ""]) bad(parseSlippageBps(v));
    const s = parseSlippageBps("1000");
    assert.ok(s.ok && s.value === 1000);
  });

  it("expiry days must be positive", () => {
    for (const v of ["-1", "0", "abc", "99999"]) bad(parseExpiryDays(v));
    const e = parseExpiryDays("");
    assert.ok(e.ok && e.value === null);
  });
});

describe("regression: tiny token amounts are not shown as 0", () => {
  it("shows significant digits for sub-0.0001 amounts", () => {
    assert.equal(formatTokenAmount(10n, 6), "0.00001");
    assert.equal(formatTokenAmount(1n, 6), "0.000001");
    assert.equal(formatTokenAmount(1n, 18), "0.000000000000000001");
    assert.equal(formatTokenAmount(0n, 6), "0");
    assert.equal(formatTokenAmount(1_500_000n, 6), "1.5");
    assert.equal(formatTokenAmount(123_456_789n, 6), "123.4567");
  });
});

describe("regression: chunked Activity feed respects RPC 100-block limit", () => {
  const VAULT = "0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf" as const;
  type Range = { fromBlock: bigint; toBlock: bigint };

  function mockClient(opts: {
    latest: bigint;
    logs?: { block: bigint; logIndex: number; eventName?: string; planId?: bigint }[];
    failRanges?: (r: Range) => boolean;
    failBlockNumber?: boolean;
  }) {
    const ranges: Range[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const client = {
      getBlockNumber: async () => {
        if (opts.failBlockNumber) throw new Error("rpc down");
        return opts.latest;
      },
      getContractEvents: async (args: Range & { eventName?: string }) => {
        ranges.push({ fromBlock: args.fromBlock, toBlock: args.toBlock });
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((res) => setTimeout(res, 2));
        inFlight -= 1;
        if (opts.failRanges?.({ fromBlock: args.fromBlock, toBlock: args.toBlock })) {
          throw new Error("ranges over 100 blocks are not supported on free plan");
        }
        return (opts.logs ?? [])
          .filter((l) => l.block >= args.fromBlock && l.block <= args.toBlock)
          .map((l) => ({
            eventName: l.eventName ?? "PlanExecuted",
            args: { planId: l.planId ?? 1n, keeper: OWNER },
            blockNumber: l.block,
            transactionHash: ("0x" + l.block.toString(16).padStart(4, "0") + l.logIndex.toString(16)).padEnd(66, "0"),
            logIndex: l.logIndex,
          }));
      },
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: blockNumber }),
    };
    return { client: client as unknown as PublicClient, ranges, max: () => maxInFlight };
  }

  it("buildLogChunks walks backwards in <=100-block inclusive ranges down to the floor", () => {
    const chunks = buildLogChunks(188_412n, VAULT_DEPLOY_BLOCK);
    assert.equal(chunks[0].toBlock, 188_412n);
    assert.equal(chunks[chunks.length - 1].fromBlock, VAULT_DEPLOY_BLOCK);
    for (const c of chunks) assert.ok(c.toBlock - c.fromBlock <= 99n);
    for (let i = 1; i < chunks.length; i += 1) assert.equal(chunks[i].toBlock, chunks[i - 1].fromBlock - 1n);
    assert.deepEqual(buildLogChunks(50n, 60n), []);
    assert.deepEqual(buildLogChunks(5n, 0n), [{ fromBlock: 0n, toBlock: 5n }]);
  });

  it("scan floor never goes below the deploy block and caps the lookback", () => {
    assert.equal(eventScanFloor(188_412n, 50_000n), VAULT_DEPLOY_BLOCK);
    assert.equal(eventScanFloor(1_000_000n, 50_000n), 1_000_000n - MAX_EVENT_LOOKBACK_BLOCKS + 1n);
  });

  it("every getContractEvents call spans <= 99 blocks and returns events newest-first", async () => {
    const logs = [
      { block: 187_668n, logIndex: 0, eventName: "PlanCreated", planId: 1n },
      { block: 187_668n, logIndex: 1, eventName: "PlanFunded", planId: 1n },
      { block: 188_046n, logIndex: 2, eventName: "PlanCreated", planId: 4n },
      { block: 188_185n, logIndex: 0, eventName: "PlanWithdrawn", planId: 5n },
      { block: 187_643n, logIndex: 0, eventName: "OwnershipTransferred" },
    ];
    const m = mockClient({ latest: 188_412n, logs });
    const events = await fetchVaultEvents(m.client, VAULT);
    assert.ok(m.ranges.length > 0);
    for (const r of m.ranges) {
      assert.ok(r.toBlock - r.fromBlock <= 99n, `range ${r.fromBlock}-${r.toBlock}`);
      assert.ok(r.fromBlock >= VAULT_DEPLOY_BLOCK);
    }
    assert.ok(m.max() <= EVENT_FETCH_CONCURRENCY);
    assert.deepEqual(
      events.map((e) => [e.kind, e.blockNumber, e.planId]),
      [
        ["PlanWithdrawn", 188_185n, 5n],
        ["PlanCreated", 188_046n, 4n],
        ["PlanFunded", 187_668n, 1n],
        ["PlanCreated", 187_668n, 1n],
      ]
    );
    assert.equal(events[0].timestamp, 188_185);
  });

  it("chunk RPC errors surface instead of silently dropping events", async () => {
    const logs = [
      { block: 188_100n, logIndex: 0, planId: 4n },
      { block: 187_700n, logIndex: 0, planId: 2n },
    ];
    let fail = true;
    const m = mockClient({ latest: 188_412n, logs, failRanges: (r) => fail && r.toBlock >= 188_050n && r.fromBlock <= 188_120n });
    await assert.rejects(fetchVaultEvents(m.client, VAULT), /ranges over 100 blocks/);
    fail = false;
    const events = await fetchVaultEvents(m.client, VAULT);
    assert.deepEqual(events.map((e) => e.blockNumber), [188_100n, 187_700n]);

    const all = mockClient({ latest: 188_412n, logs, failRanges: () => true });
    await assert.rejects(fetchVaultEvents(all.client, VAULT), /ranges over 100 blocks/);

    const down = mockClient({ latest: 0n, failBlockNumber: true });
    await assert.rejects(fetchVaultEvents(down.client, VAULT), /rpc down/);
  });

  it("stops scanning older chunks once enough recent events are collected and caps at 40", async () => {
    const logs = Array.from({ length: 60 }, (_, i) => ({ block: 199_950n - BigInt(i % 5), logIndex: i }));
    const m = mockClient({ latest: 200_000n, logs });
    const events = await fetchVaultEvents(m.client, VAULT);
    assert.equal(events.length, 40);
    assert.ok(m.ranges.length <= EVENT_FETCH_CONCURRENCY, `scanned ${m.ranges.length} chunks`);
    for (let i = 1; i < events.length; i += 1) assert.ok(events[i - 1].blockNumber >= events[i].blockNumber);
  });

  it("fills tokenIn on events from the plan's PlanCreated log or getPlan", async () => {
    const USDC = "0xDd4D61DF875cc613E1372c78827a5F4C2741bf11" as const;
    const logs = [
      { block: 188_132n, logIndex: 0, eventName: "PlanCreated", planId: 5n },
      { block: 188_135n, logIndex: 0, eventName: "PlanExecuted", planId: 5n },
      { block: 188_140n, logIndex: 0, eventName: "PlanExecuted", planId: 9n },
    ];
    const m = mockClient({ latest: 188_412n, logs });
    const base = m.client as any;
    const orig = base.getContractEvents;
    base.getContractEvents = async (a: any) =>
      (await orig(a)).map((l: any) => (l.eventName === "PlanCreated" ? { ...l, args: { ...l.args, tokenIn: USDC } } : l));
    const looked: bigint[] = [];
    base.readContract = async ({ args }: { args: bigint[] }) => {
      looked.push(args[0]);
      return { tokenIn: USDC };
    };
    const events = await fetchVaultEvents(m.client, VAULT);
    assert.deepEqual(events.map((e) => [e.planId, e.tokenIn]), [[9n, USDC], [5n, USDC], [5n, USDC]]);
    assert.deepEqual(looked, [9n]);
  });
});

describe("regression: dashboard CORS allowlist", () => {
  it("allows the public dashboard and site, plus local preview hosts", () => {
    assert.equal(originAllowed(null), true);
    assert.equal(originAllowed("https://qms-recurring-dashboard.vercel.app"), true);
    assert.equal(originAllowed("https://qms-recurring-agent.vercel.app"), true);
    assert.equal(originAllowed("http://localhost:3000"), true);
    assert.equal(originAllowed("http://127.0.0.1:4173"), true);
  });

  it("rejects unknown browser origins", () => {
    assert.equal(originAllowed("https://evil.example"), false);
    assert.equal(originAllowed("https://qms-recurring-dashboard.vercel.app.evil.example"), false);
    assert.equal(originAllowed("not-a-url"), false);
  });

  it("allows this deployment's Vercel preview URLs and explicit custom domains", () => {
    const env = {
      VERCEL_URL: "qms-recurring-dashboard-abc123.vercel.app",
      VERCEL_BRANCH_URL: "qms-recurring-dashboard-git-cursor-das-851702.vercel.app",
      VERCEL_PROJECT_PRODUCTION_URL: "qms-recurring-dashboard.vercel.app",
      DASHBOARD_ALLOWED_ORIGINS: "https://dashboard.example.com",
    };
    assert.equal(originAllowed("https://qms-recurring-dashboard-abc123.vercel.app", env), true);
    assert.equal(originAllowed("https://qms-recurring-dashboard-git-cursor-das-851702.vercel.app", env), true);
    assert.equal(originAllowed("https://dashboard.example.com", env), true);
  });

  it("rejects arbitrary vercel.app origins and does not trust request-derived hosts", () => {
    const env = {
      VERCEL_URL: "qms-recurring-dashboard-abc123.vercel.app",
      VERCEL_BRANCH_URL: "qms-recurring-dashboard-git-cursor-das-851702.vercel.app",
    };
    assert.equal(originAllowed("https://evil.vercel.app", env), false);
    assert.equal(originAllowed("https://other-project.vercel.app", env), false);
    assert.equal(originAllowed("https://qms-recurring-dashboard-git-cursor-das-851702.vercel.app", {}), false);
    assert.equal(originAllowed("https://dashboard.example.com", env), false);
  });
});

describe("regression: BH25 wallet, footer, and contrast", () => {
  const dashboardRoot = path.resolve(process.cwd(), process.cwd().endsWith(`${path.sep}apps${path.sep}worker`) ? "../dashboard" : "apps/dashboard");

  it("clears balances on wallet switch and keeps plan loading independent of balance RPC failures", () => {
    const src = readFileSync(path.join(dashboardRoot, "app/page.tsx"), "utf8");
    assert.match(src, /setNativeQms\(0n\)/);
    assert.match(src, /setTokenBalances\(\[\]\)/);
    assert.match(src, /fetchWalletBalances\(publicClient, address\)\.catch\(\(\) => null\)/);
    assert.match(src, /refreshSeqRef/);
    const switchBlock = src.slice(src.indexOf("if (plansOwner !== address)"), src.indexOf("const scopeRef"));
    assert.match(switchBlock, /setNativeQms\(0n\)/);
    assert.match(switchBlock, /setTokenBalances\(\[\]\)/);
  });

  it("loads only the connected wallet's plans and shows a retry banner on failure", () => {
    const src = readFileSync(path.join(dashboardRoot, "app/page.tsx"), "utf8");
    assert.match(src, /fetchOwnerPlans\(publicClient, vaultAddress, address/);
    assert.doesNotMatch(src, /fetchAllPlans/);
    assert.match(src, /p\.owner\.toLowerCase\(\) === scope/);
    assert.match(src, /PLAN_LOAD_ERROR_MESSAGE/);
    assert.match(src, /data-testid="plans-load-error"/);
    assert.match(src, /Retry/);
    assert.match(src, /Connect your wallet to view your plans/);
    assert.match(src, /refresh\('auto'\)/);
    assert.match(src, /loadInFlightRef/);
    assert.match(src, /Keep previously loaded plans for this wallet/);
    assert.equal(
      connectedPlansEmptyMessage({ plansLoaded: false, loading: false, loadError: true }),
      null
    );
    assert.equal(PLAN_LOAD_ERROR_MESSAGE, "Couldn't load your plans. Please retry.");
    assert.match(
      connectedPlansEmptyMessage({ plansLoaded: true, loading: false, loadError: false }) ?? "",
      /No plans yet for this wallet/
    );
  });

  it("footer vault link uses the configured vault address", () => {
    const src = readFileSync(path.join(dashboardRoot, "components/Footer.tsx"), "utf8");
    assert.match(src, /getConfiguredVaultAddress/);
    assert.match(src, /explorerAddressUrl/);
    assert.doesNotMatch(src, /0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf/);
  });

  it("footer metadata uses muted text with at least 4.5:1 contrast on paper", () => {
    const css = readFileSync(path.join(dashboardRoot, "app/globals.css"), "utf8");
    assert.match(css, /\.foot-meta[\s\S]*color:\s*var\(--muted\)/);
    assert.doesNotMatch(css, /\.foot-meta[\s\S]*#7a7060/);
    const lin = (c: number) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const lum = (hex: string) => {
      const n = hex.replace("#", "");
      const r = lin(parseInt(n.slice(0, 2), 16));
      const g = lin(parseInt(n.slice(2, 4), 16));
      const b = lin(parseInt(n.slice(4, 6), 16));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const L1 = lum(a);
      const L2 = lum(b);
      return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    };
    assert.ok(contrast("#6b6254", "#f6f1e7") >= 4.5);
  });
});

