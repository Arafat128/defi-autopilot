import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const ROOT = process.env.TARGET_REPO ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const req = createRequire(path.join(ROOT, "package.json"));
const load = (p: string) => import(pathToFileURL(path.join(ROOT, p)).href);
const core = await load("packages/core/src/index.ts");
const { RecurringKeeper } = await load("apps/worker/src/keeper.ts");
const { fetchVaultEvents } = await load("apps/dashboard/lib/vaultEvents.ts");
const { loadWorkerConfig } = await load("apps/worker/src/config.ts");

const OWNER = "0x1111111111111111111111111111111111111111";
const VAULT = "0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf";
const USDC = core.QMS_TESTNET_2.tokens.USDC.address;
const WQMS = core.QMS_TESTNET_2.tokens.WQMS.address;
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0"));

let savedLog: any, savedWarn: any, savedError: any;
beforeEach(() => {
  savedLog = console.log; savedWarn = console.warn; savedError = console.error;
  console.log = () => {}; console.warn = () => {}; console.error = () => {};
});
afterEach(() => { console.log = savedLog; console.warn = savedWarn; console.error = savedError; });

function keeperSetup(mode: "normal" | "oog-once" | "oog-always" | "revert" | "timeout" = "normal") {
  const cfg = loadWorkerConfig({
    QMS_RPC_URL: "http://127.0.0.1:1",
    RECURRING_VAULT_ADDRESS: VAULT,
    DRY_RUN: "false",
    KEEPER_PRIVATE_KEY: "0x" + "11".repeat(32),
    ENABLE_HEALTH_SERVER: "false",
  });
  const keeper = new RecurringKeeper(cfg);
  const sends: { gas: bigint; explicit: boolean; from: string }[] = [];
  const estimates: any[] = [];
  const receipts = new Map<string, any>();
  let runs = 0;
  const raw = {
    owner: OWNER, actionType: 0, status: 0, tokenIn: WQMS, tokenOut: USDC, recipient: OWNER,
    amountPerRun: 10n ** 17n, intervalSeconds: 300n, nextRunAt: 0n, maxRuns: 10n,
    runsCompleted: 1n, expiresAt: 0n, maxSlippageBps: 100, dailyCap: 0n, dayWindowStart: 0n,
    spentInDay: 0n, balance: 10n ** 18n,
  };
  const readContract = async (a: any) => {
    switch (a.functionName) {
      case "nextPlanId": return 2n;
      case "getPlan": return raw;
      case "isPlanDue": return runs === 0;
      case "getPlanSwapPath": return [WQMS, USDC];
      case "getAmountsOut": return [a.args[0], 50_000_000n];
      default: throw new Error("unexpected read " + a.functionName);
    }
  };
  (keeper as any).publicClient = {
    readContract,
    simulateContract: async (a: any) => ({ result: 0n, request: a }),
    estimateContractGas: async (a: any) => { estimates.push(a.account?.address ?? a.account); return 185_160n; },
    estimateGas: async () => 185_160n,
    waitForTransactionReceipt: async ({ hash: h }: any) => {
      if (mode === "timeout") throw new Error("Timed out while waiting for transaction receipt");
      return receipts.get(h);
    },
  };
  (keeper as any).walletClient = {
    writeContract: async (a: any) => {
      // Stand-in for viem: omitted gas is filled with the unmodified estimate.
      const gas = a.gas ?? 185_160n;
      sends.push({ gas, explicit: a.gas !== undefined, from: a.account?.address ?? a.account });
      const h = hash(sends.length);
      let status = "success";
      let used = 168_099n;
      // A normal send fails unless the limit covers the next-block requirement.
      if (gas < 195_732n) { status = "reverted"; used = (gas * 99n) / 100n; }
      else if ((mode === "oog-once" && sends.length === 1) || mode === "oog-always") {
        status = "reverted"; used = (gas * 99n) / 100n;
      } else if (mode === "revert") { status = "reverted"; used = 80_000n; }
      if (status === "success") runs++;
      receipts.set(h, { status, gasUsed: used, transactionHash: h });
      return h;
    },
  };
  return { keeper, sends, estimates, runs: () => runs };
}

describe("VA-01 keeper gas", () => {
  it("sends more gas than the same-block estimate and covers the next-block need", async () => {
    const k = keeperSetup();
    const out = await k.keeper.pollOnce();
    process.stderr.write("VA-01 sent gas: " + k.sends.map((s: any) => s.gas).join(",") + " outcome=" + out[0]?.outcome + "\n");
    assert.equal(k.sends[0].explicit, true, "keeper must pass an explicit buffered gas limit");
    assert.ok(k.sends[0].gas >= 195_732n);
    assert.equal(k.sends[0].gas, 185_160n * 130n / 100n + 50_000n);
    assert.ok(k.sends[0].gas <= 1_000_000n);
    assert.equal(out[0].outcome, "executed");
    assert.equal(k.sends.length, 1);
    assert.equal(k.estimates[0]?.toLowerCase(), k.sends[0].from.toLowerCase());
  });
  it("retries one out-of-gas receipt with twice the gas", async () => {
    const k = keeperSetup("oog-once");
    const out = await k.keeper.pollOnce();
    assert.equal(k.sends.length, 2);
    assert.equal(k.sends[1].gas, k.sends[0].gas * 2n);
    assert.equal(out[0].outcome, "executed");
  });
  it("stops after a single out-of-gas retry", async () => {
    const k = keeperSetup("oog-always");
    const out = await k.keeper.pollOnce();
    // On the original code the first send already fails; require the bounded retry sequence.
    assert.equal(k.sends.length, 2);
    assert.equal(out[0].outcome, "failed");
  });
  it("does not retry ordinary reverts or receipt timeouts", async () => {
    for (const mode of ["revert", "timeout"] as const) {
      const k = keeperSetup(mode);
      const out = await k.keeper.pollOnce();
      assert.equal(out[0].outcome, "failed");
      assert.equal(k.sends.length, 1);
    }
  });
});

function eventSetup() {
  const st = {
    latest: 250_000n,
    calls: [] as { fromBlock: bigint; toBlock: bigint; address: string }[],
    logs: [{ block: 249_050n, id: 1n, plan: 1n }],
    fail: null as null | ((from: bigint, to: bigint) => Error | null),
    fork: 0,
    active: 0,
    max: 0,
  };
  const client: any = {
    getBlockNumber: async () => st.latest,
    getContractEvents: async (a: any) => {
      st.calls.push({ fromBlock: a.fromBlock, toBlock: a.toBlock, address: a.address });
      st.active++; st.max = Math.max(st.max, st.active);
      try {
        await new Promise((r) => setTimeout(r, 0));
        const e = st.fail?.(a.fromBlock, a.toBlock);
        if (e) throw e;
        assert.ok((a.toBlock as bigint) - (a.fromBlock as bigint) + 1n <= 100n);
        return st.logs.filter((l) => l.block >= a.fromBlock && l.block <= a.toBlock).map((l) => ({
          eventName: "PlanExecuted",
          args: { planId: l.plan, keeper: OWNER, tokenIn: USDC },
          blockNumber: l.block,
          transactionHash: hash(Number(l.id)),
          logIndex: 0,
        }));
      } finally { st.active--; }
    },
    getBlock: async ({ blockNumber }: any) => ({ hash: hash(Number(blockNumber) + st.fork * 1_000_000), timestamp: blockNumber ?? st.latest }),
    readContract: async () => ({ tokenIn: USDC }),
  };
  return { st, client };
}

describe("VA-02 event feed", () => {
  it("refreshes incrementally and retains earlier events", async () => {
    const { st, client } = eventSetup();
    const scope = new Set(["1"]);
    const first = await fetchVaultEvents(client, VAULT, undefined, scope);
    const initial = st.calls.length;
    assert.equal(initial, 200);
    st.calls.length = 0;
    st.latest += 12n;
    st.logs.unshift({ block: st.latest, id: 2n, plan: 1n });
    const second = await fetchVaultEvents(client, VAULT, undefined, scope);
    process.stderr.write("VA-02 getLogs: first=" + initial + " refresh=" + st.calls.length + " firstEvents=" + first.length + "\n");
    assert.deepEqual(second.map((e: any) => e.blockNumber), [250_012n, 249_050n]);
    assert.ok(st.calls.length <= 2, "refresh made " + st.calls.length + " log requests");
    assert.equal(st.calls[0].fromBlock, 250_001n);
    st.calls.length = 0;
    await fetchVaultEvents(client, VAULT, undefined, scope);
    assert.equal(st.calls.length, 0);
    assert.ok(st.max <= 4);
    st.calls.length = 0;
    // Force a new call to inspect address filters via the original assertions below.
    assert.ok(first.length === 1);
  });

  it("retries a transient rate-limit error", async () => {
    const { st, client } = eventSetup();
    let failures = 1;
    st.fail = (from, to) => {
      if (failures > 0 && from <= 249_050n && to >= 249_050n) {
        failures--;
        return Object.assign(new Error("Too Many Requests"), { status: 429 });
      }
      return null;
    };
    const ev = await fetchVaultEvents(client, VAULT, 2000n, new Set(["1"]));
    assert.equal(ev.length, 1, "rate-limited range was dropped");
    assert.ok(st.max <= 4);
    assert.ok(st.calls.every((c) => c.address === VAULT));
  });

  it("reports a failed range and retries it on the next refresh", async () => {
    const { st, client } = eventSetup();
    const scope = new Set(["1"]);
    await fetchVaultEvents(client, VAULT, 2000n, scope);
    st.latest += 5n;
    st.logs.unshift({ block: st.latest, id: 3n, plan: 1n });
    // Also target the historical range so the same test works for a full rescan.
    st.fail = (from, to) => (from <= 249_050n && to >= 249_050n) || (from <= st.latest && to >= st.latest)
      ? new Error("upstream log query failed") : null;
    let result: any[] | undefined;
    let error: unknown;
    try { result = await fetchVaultEvents(client, VAULT, 2000n, scope); } catch (e) { error = e; }
    process.stderr.write("VA-02 failed refresh: " + (error ? "threw" : "returned " + result?.length + " events") + "\n");
    assert.ok(error, "failed range must not be returned as an empty or partial feed");
    st.fail = null;
    const again = await fetchVaultEvents(client, VAULT, 2000n, scope);
    assert.deepEqual(again.map((e: any) => e.blockNumber), [st.latest, 249_050n]);
  });

  it("discards cached events after a reorg", async () => {
    const { st, client } = eventSetup();
    const scope = new Set(["1"]);
    await fetchVaultEvents(client, VAULT, 2000n, scope);
    st.fork++;
    st.logs = [{ block: 249_100n, id: 9n, plan: 1n }];
    const ev = await fetchVaultEvents(client, VAULT, 2000n, scope);
    assert.deepEqual(ev.map((e: any) => e.blockNumber), [249_100n]);
  });
});

// Execute the actual component handlers with mocked hooks/clients.
function componentHandler(file: string, name: string, env: Record<string, any>) {
  const ts = req("typescript");
  const full = path.join(ROOT, file);
  const text = fs.readFileSync(full, "utf8");
  const sf = ts.createSourceFile(full, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expr: any;
  const visit = (n: any) => {
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === name && n.initializer) expr = n.initializer;
    ts.forEachChild(n, visit);
  };
  visit(sf);
  assert.ok(expr, name + " not found");
  const js = ts.transpileModule("(" + expr.getText(sf) + ")", {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.Preserve },
  }).outputText.replace(/^\s*["']use strict["'];?/, "").trim().replace(/;$/, "");
  const names = Object.keys(env);
  const fn = new Function(...names, "return " + js);
  return fn(...names.map((n) => env[n]));
}

async function fundingSetup(component: "PlanBuilder" | "PlanCard", balance: bigint, opts: { allowance?: bigint; paused?: boolean } = {}) {
  const calls: string[] = [];
  const toasts: string[] = [];
  let allowance = opts.allowance ?? 0n;
  const publicClient: any = {
    readContract: async (a: any) => {
      calls.push("read:" + a.functionName);
      if (a.functionName === "balanceOf") return balance;
      if (a.functionName === "allowance") return allowance;
      if (a.functionName === "paused") return Boolean(opts.paused);
      if (a.functionName === "allowlistedTokens") return true;
      if (a.functionName === "getPlan") return { owner: OWNER, status: 0 };
      throw new Error("unexpected " + a.functionName);
    },
    getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }),
    simulateContract: async (a: any) => {
      calls.push("simulate:" + a.functionName);
      if (opts.paused) throw new Error("The vault is paused");
      if (a.functionName === "createPlan" || a.functionName === "fundPlan") {
        if (allowance < 50_000_000n) throw new Error("insufficient allowance");
        if (balance < 50_000_000n) throw new Error("insufficient balance");
      }
      return { result: 1n };
    },
    waitForTransactionReceipt: async () => ({ status: "success" }),
  };
  const walletClient: any = {
    writeContract: async (a: any) => {
      calls.push("write:" + a.functionName);
      if (a.functionName === "approve") allowance = a.args[1];
      else if (balance < 50_000_000n) throw new Error("Transfer amount exceeds balance");
      return hash(calls.length);
    },
  };
  const helperPath = path.join(ROOT, "apps/dashboard/lib/fundingPreflight.ts");
  const helper = fs.existsSync(helperPath) ? await load("apps/dashboard/lib/fundingPreflight.ts") : {};
  const viem = req("viem");
  const common = {
    ...core, ...helper,
    publicClient, address: OWNER, vaultAddress: VAULT,
    onToast: (m: string) => toasts.push(m),
    setSubmitting: () => {}, setStepLabel: () => {},
  };
  let run: () => Promise<void>;
  if (component === "PlanBuilder") {
    const h = componentHandler("apps/dashboard/components/PlanBuilder.tsx", "handleSubmit", {
      ...common,
      isConnected: true, isCorrectChain: true, switchToQms: async () => true,
      getWalletClient: () => walletClient,
      parsedAmountPerRun: 10_000_000n,
      actionType: core.ActionType.DcaSwap,
      tokenIn: USDC, tokenOut: WQMS, recipient: "",
      initialFunding: "50", dailyCap: "", maxRuns: "10", expiryDays: "",
      parseTokenAmountStrict: (await load("apps/dashboard/lib/planInput.ts")).parseTokenAmountStrict,
      parseMaxRuns: (await load("apps/dashboard/lib/planInput.ts")).parseMaxRuns,
      parseExpiryDays: (await load("apps/dashboard/lib/planInput.ts")).parseExpiryDays,
      tokenInInfo: core.getTokenByAddress(USDC),
      slippageParsed: { ok: true, value: 100 }, slippageNum: 100,
      intervalSec: "300", swapPath: [USDC, WQMS], zeroAddress: viem.zeroAddress,
      wakeKeeper: () => {}, onCreated: async () => {},
      isAddress: viem.isAddress,
    });
    run = () => h({ preventDefault() {} });
  } else {
    const h = componentHandler("apps/dashboard/components/PlanCard.tsx", "handleFund", {
      ...common,
      runAction: async (_: string, fn: () => Promise<void>) => {
        try { await fn(); } catch (e: any) { toasts.push(e.message); }
      },
      ensureReady: async () => walletClient,
      fundInput: "50", tokenIn: core.getTokenByAddress(USDC),
      plan: { planId: 1n, tokenIn: USDC },
      parseTokenAmountStrict: (await load("apps/dashboard/lib/planInput.ts")).parseTokenAmountStrict,
      setFundInput: () => {}, setShowFund: () => {},
    });
    run = h;
  }
  return { calls, toasts, run };
}

describe("VA-03 funding preflight", () => {
  for (const component of ["PlanBuilder", "PlanCard"] as const) {
    const target = component === "PlanBuilder" ? "createPlan" : "fundPlan";
    it(component + " does not approve when the balance is below the funding amount", async () => {
      const f = await fundingSetup(component, 20_000_000n);
      await f.run();
      process.stderr.write("VA-03 " + component + " insufficient: " + f.calls.join(" ") + " | " + f.toasts.join(" ") + "\n");
      assert.equal(f.calls.includes("write:approve"), false);
      assert.equal(f.calls.includes("write:" + target), false);
      assert.ok(f.toasts.some((t) => /insufficient/i.test(t)));
    });
    it(component + " simulates before creating or funding", async () => {
      const f = await fundingSetup(component, 100_000_000n);
      await f.run();
      process.stderr.write("VA-03 " + component + " sufficient: " + f.calls.join(" ") + " | " + f.toasts.join(" ") + "\n");
      const approve = f.calls.indexOf("write:approve");
      const write = f.calls.indexOf("write:" + target);
      const sim = f.calls.indexOf("simulate:" + target);
      assert.ok(approve >= 0 && write > approve);
      assert.ok(sim > approve && sim < write, "actual vault call must be simulated before writing");
      assert.ok(f.calls.indexOf("simulate:approve") >= 0 && f.calls.indexOf("simulate:approve") < approve);
    });
    it(component + " sends no approval when the vault is paused", async () => {
      const f = await fundingSetup(component, 100_000_000n, { paused: true });
      await f.run();
      assert.equal(f.calls.some((c) => c.startsWith("write:")), false);
    });
  }
});
void vm;
