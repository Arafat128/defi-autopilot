import "dotenv/config";
import { QMS_TESTNET_2 } from "@qms/core";
import { loadWorkerConfig } from "./config.js";
import { startHealthServer } from "./healthServer.js";
import { RecurringKeeper } from "./keeper.js";

async function main() {
  const config = loadWorkerConfig();
  const keeper = new RecurringKeeper(config);

  console.log(
    `[keeper] starting on ${QMS_TESTNET_2.network} (chainId=${QMS_TESTNET_2.chainId}) | dryRun=${config.dryRun} | poll=${config.pollIntervalMs}ms | vault=${config.vaultAddress ?? "pending"}`
  );
  if (keeper.getKeeperAddress()) {
    console.log(`[keeper] signer address: ${keeper.getKeeperAddress()}`);
  }

  const healthServer = config.enableHealthServer
    ? startHealthServer(config.healthHost, config.healthPort, () => keeper.getHealth())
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
