import {
  createPublicClient,
  createWalletClient,
  http,
  type Account,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ActionType,
  PlanStatus,
  QMS_TESTNET_2,
  QWAP_ROUTER_ABI,
  RECURRING_VAULT_ABI,
  qmsTestnet2Chain,
  type KeeperHealthResponse,
  type KeeperRunRecord,
  type OnChainPlan,
} from "@qms/core";
import type { WorkerConfig } from "./config.js";
import { bufferedExecuteGas, EXECUTE_GAS_CAP, isLikelyOutOfGas, retryExecuteGas } from "./gas.js";
import { FailureTracker, formatErrorMessage, processPlan } from "./logic.js";

const MAX_RECENT_RUNS = 50;

export class RecurringKeeper {
  private readonly publicClient: PublicClient;
  private readonly walletClient: WalletClient | null;
  private readonly account: Account | null;
  private readonly failureTracker: FailureTracker;
  private readonly recentRuns: KeeperRunRecord[] = [];
  private lastPollAt: string | null = null;
  private pollCount = 0;
  private polling = false;

  constructor(private readonly config: WorkerConfig) {
    this.publicClient = createPublicClient({
      chain: qmsTestnet2Chain,
      transport: http(config.rpcUrl),
    });

    if (config.keeperPrivateKey) {
      this.account = privateKeyToAccount(config.keeperPrivateKey);
      this.walletClient = createWalletClient({
        account: this.account,
        chain: qmsTestnet2Chain,
        transport: http(config.rpcUrl),
      });
    } else {
      this.account = null;
      this.walletClient = null;
    }

    this.failureTracker = new FailureTracker(
      config.maxConsecutiveFailures,
      config.baseBackoffMs,
      config.maxBackoffMs
    );
  }

  getKeeperAddress(): `0x${string}` | null {
    return this.account ? this.account.address : null;
  }

  getHealth(): KeeperHealthResponse {
    return {
      ok: true,
      network: QMS_TESTNET_2.network,
      chainId: QMS_TESTNET_2.chainId,
      vaultAddress: this.config.vaultAddress,
      dryRun: this.config.dryRun,
      keeperAddress: this.getKeeperAddress(),
      lastPollAt: this.lastPollAt,
      pollCount: this.pollCount,
      flaggedPlanIds: this.failureTracker.getFlaggedPlanIds(),
      recentRuns: [...this.recentRuns],
    };
  }

  private pushRun(record: KeeperRunRecord): void {
    this.recentRuns.unshift(record);
    if (this.recentRuns.length > MAX_RECENT_RUNS) {
      this.recentRuns.length = MAX_RECENT_RUNS;
    }
  }

  private async fetchPlan(vaultAddress: `0x${string}`, planId: bigint): Promise<OnChainPlan> {
    const [rawPlan, isDue] = await Promise.all([
      this.publicClient.readContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: "getPlan",
        args: [planId],
      }),
      this.publicClient.readContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: "isPlanDue",
        args: [planId],
      }),
    ]);

    const actionType = Number(rawPlan.actionType) as ActionType;
    let swapPath: `0x${string}`[] = [];
    if (actionType === ActionType.DcaSwap) {
      const path = await this.publicClient.readContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: "getPlanSwapPath",
        args: [planId],
      });
      swapPath = [...path];
    }

    return {
      planId,
      owner: rawPlan.owner,
      actionType,
      status: Number(rawPlan.status) as PlanStatus,
      tokenIn: rawPlan.tokenIn,
      tokenOut: rawPlan.tokenOut,
      recipient: rawPlan.recipient,
      amountPerRun: rawPlan.amountPerRun,
      intervalSeconds: rawPlan.intervalSeconds,
      nextRunAt: rawPlan.nextRunAt,
      maxRuns: rawPlan.maxRuns,
      runsCompleted: rawPlan.runsCompleted,
      expiresAt: rawPlan.expiresAt,
      maxSlippageBps: Number(rawPlan.maxSlippageBps),
      dailyCap: rawPlan.dailyCap,
      dayWindowStart: rawPlan.dayWindowStart,
      spentInDay: rawPlan.spentInDay,
      balance: rawPlan.balance,
      swapPath,
      isDue,
    };
  }

  async pollOnce(): Promise<KeeperRunRecord[]> {
    if (this.polling) return [];
    this.polling = true;
    const records: KeeperRunRecord[] = [];

    try {
      this.lastPollAt = new Date().toISOString();
      this.pollCount += 1;

      const vaultAddress = this.config.vaultAddress;
      if (!vaultAddress) {
        console.log("[keeper] RECURRING_VAULT_ADDRESS not set; waiting for vault deployment.");
        return records;
      }

      if (!this.config.dryRun && (!this.walletClient || !this.account)) {
        console.warn("[keeper] DRY_RUN=false but KEEPER_PRIVATE_KEY is missing; skipping live execution.");
        return records;
      }

      const nextPlanId = await this.publicClient.readContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: "nextPlanId",
      });

      if (nextPlanId <= 1n) {
        return records;
      }

      for (let planId = 1n; planId < nextPlanId; planId += 1n) {
        try {
          const plan = await this.fetchPlan(vaultAddress, planId);
          const record = await processPlan(plan, {
            dryRun: this.config.dryRun,
            failureTracker: this.failureTracker,
            getQuoteOut: async (amountIn, swapPath) => {
              const amounts = await this.publicClient.readContract({
                address: QMS_TESTNET_2.contracts.qwapRouter,
                abi: QWAP_ROUTER_ABI,
                functionName: "getAmountsOut",
                args: [amountIn, swapPath],
              });
              return amounts[amounts.length - 1] ?? 0n;
            },
            simulateExecute: async (id, minAmountOutHint) => {
              const sim = await this.publicClient.simulateContract({
                address: vaultAddress,
                abi: RECURRING_VAULT_ABI,
                functionName: "execute",
                args: [id, minAmountOutHint],
                // Dry-run without a keeper key: simulate as the plan owner, who may always run
                // their own DCA plan. Otherwise eth_call uses from=0x0 and the DCA keeper guard
                // reverts with DcaExecutorNotAuthorized.
                account: this.account ?? (this.config.dryRun ? plan.owner : undefined),
              });
              return sim.result;
            },
            writeExecute: async (id, minAmountOutHint) => {
              if (!this.walletClient || !this.account) {
                throw new Error("Keeper wallet not configured");
              }
              const walletClient = this.walletClient;
              const account = this.account;
              const request = {
                address: vaultAddress,
                abi: RECURRING_VAULT_ABI,
                functionName: "execute" as const,
                args: [id, minAmountOutHint] as const,
                account,
              };
              const estimate = await this.publicClient.estimateContractGas(request);
              let gas = bufferedExecuteGas(estimate);
              let hash = await walletClient.writeContract({ ...request, chain: qmsTestnet2Chain, gas });
              let receipt = await this.publicClient.waitForTransactionReceipt({ hash });
              // Retry once only after a mined out-of-gas receipt. A timeout is not retried here.
              if (isLikelyOutOfGas(receipt, gas) && gas < EXECUTE_GAS_CAP) {
                const due = await this.publicClient.readContract({
                  address: vaultAddress,
                  abi: RECURRING_VAULT_ABI,
                  functionName: "isPlanDue",
                  args: [id],
                });
                if (!due) throw new Error(`execute ran out of gas and plan is no longer due: ${hash}`);
                await this.publicClient.simulateContract(request);
                const fresh = await this.publicClient.estimateContractGas(request);
                const doubled = retryExecuteGas(gas);
                const freshBuffered = bufferedExecuteGas(fresh);
                gas = doubled > freshBuffered ? doubled : freshBuffered;
                console.warn(`[keeper] plan=#${id} likely out of gas tx=${hash}; retrying once with gas=${gas}`);
                hash = await walletClient.writeContract({ ...request, chain: qmsTestnet2Chain, gas });
                receipt = await this.publicClient.waitForTransactionReceipt({ hash });
              }
              if (receipt.status !== "success") {
                throw new Error(`execute transaction reverted on-chain: ${hash}`);
              }
              return hash;
            },
          });

          if (record) {
            records.push(record);
            this.pushRun(record);
            console.log(
              `[keeper] plan=#${record.planId} type=${record.actionType} outcome=${record.outcome}` +
                (record.txHash ? ` tx=${record.txHash}` : "") +
                (record.error ? ` err="${record.error}"` : "")
            );
          }
        } catch (err) {
          console.error(`[keeper] failed reading plan #${planId}: ${formatErrorMessage(err)}`);
        }
      }
    } catch (err) {
      console.error(`[keeper] poll cycle error: ${formatErrorMessage(err)}`);
    } finally {
      this.polling = false;
    }

    return records;
  }
}
