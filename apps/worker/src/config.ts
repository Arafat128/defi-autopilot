import { isAddress } from "viem";
import { QMS_TESTNET_2 } from "@qms/core";

export interface WorkerConfig {
  rpcUrl: string;
  vaultAddress: `0x${string}` | null;
  pollIntervalMs: number;
  dryRun: boolean;
  keeperPrivateKey: `0x${string}` | null;
  maxConsecutiveFailures: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  enableHealthServer: boolean;
  healthPort: number;
  healthHost: string;
  triggerSecret: string | null;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === "") return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  return fallback;
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const rawVault = env.RECURRING_VAULT_ADDRESS?.trim() || "";
  const vaultAddress = rawVault
    ? isAddress(rawVault)
      ? (rawVault as `0x${string}`)
      : null
    : QMS_TESTNET_2.contracts.recurringVault;

  const dryRun = parseBool(env.DRY_RUN, true);
  const rawKey = env.KEEPER_PRIVATE_KEY?.trim() || "";
  const keeperPrivateKey =
    rawKey && /^0x[0-9a-fA-F]{64}$/.test(rawKey) ? (rawKey as `0x${string}`) : null;

  return {
    rpcUrl: env.QMS_RPC_URL?.trim() || QMS_TESTNET_2.rpcUrl,
    vaultAddress,
    pollIntervalMs: parsePositiveInt(env.POLL_INTERVAL_MS, 30_000),
    dryRun,
    keeperPrivateKey,
    maxConsecutiveFailures: parsePositiveInt(env.MAX_CONSECUTIVE_FAILURES, 3),
    baseBackoffMs: parsePositiveInt(env.BASE_BACKOFF_MS, 15_000),
    maxBackoffMs: parsePositiveInt(env.MAX_BACKOFF_MS, 300_000),
    enableHealthServer: parseBool(env.ENABLE_HEALTH_SERVER, true),
    healthPort: parsePositiveInt(env.PORT || env.HEALTH_PORT, 4010),
    healthHost:
      env.HEALTH_HOST?.trim() || (env.RENDER || env.PORT ? "0.0.0.0" : "127.0.0.1"),
    triggerSecret: env.KEEPER_TRIGGER_SECRET?.trim() || null,
  };
}
