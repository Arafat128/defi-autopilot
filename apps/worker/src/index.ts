import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

// npm workspace scripts run with cwd = apps/worker, so also load the repo-root .env.
// dotenv never overrides variables already set (real env or apps/worker/.env win).
dotenv.config();
dotenv.config({ path: path.resolve(path.dirname(process.argv[1] ?? process.cwd()), "../../../.env") });

import { QMS_TESTNET_2 } from "@qms/core";
import { loadWorkerConfig } from "./config.js";
import { startHealthServer } from "./healthServer.js";
import { RecurringKeeper } from "./keeper.js";

async function main() {
  // scripts/watchdog.sh checks <repo>/agent.pid to decide whether the worker is alive.
  const pidFile = path.resolve(
    process.cwd(),
    process.cwd().endsWith(`${path.sep}apps${path.sep}worker`) ? "../.." : ".",
    "agent.pid"
  );
  fs.writeFileSync(pidFile, String(process.pid));
  const removePidFile = () => {
    try {
      if (fs.readFileSync(pidFile, "utf8").trim() === String(process.pid)) {
        fs.unlinkSync(pidFile);
      }
    } catch {}
  };
  process.on("exit", removePidFile);

  const config = loadWorkerConfig();
  const keeper = new RecurringKeeper(config);

  console.log(
    `[keeper] starting on ${QMS_TESTNET_2.network} (chainId=${QMS_TESTNET_2.chainId}) | dryRun=${config.dryRun} | poll=${config.pollIntervalMs}ms | vault=${config.vaultAddress ?? "pending"}`
  );
  if (keeper.getKeeperAddress()) {
    console.log(`[keeper] signer address: ${keeper.getKeeperAddress()}`);
  }

  const healthServer = config.enableHealthServer
    ? startHealthServer(config.healthHost, config.healthPort, () => keeper.getHealth(), {
        triggerSecret: config.triggerSecret,
        onTrigger: () => keeper.pollOnce(),
      })
    : null;

  await keeper.pollOnce();

  const timer = setInterval(() => {
    void keeper.pollOnce();
  }, config.pollIntervalMs);

  const shutdown = (signal: string) => {
    console.log(`[keeper] received ${signal}, shutting down...`);
    clearInterval(timer);
    if (healthServer) {
      healthServer.close(() => process.exit(0));
    } else {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void main();
