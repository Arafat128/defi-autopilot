# QMS Recurring DeFi Agent — Operations Runbook

## Architecture

- **On-chain state:** `RecurringVault` on QMS Testnet 2 (Chain ID `19480`). There is no external database; both the keeper worker and the Next.js dashboard read directly from chain state.
- **Keeper worker (`apps/worker`):** Polls `RecurringVault` every `POLL_INTERVAL_MS` (default 30s), fetches live Qwap `getAmountsOut` quotes for due DCA plans, computes `minAmountOutHint`, and submits `execute(planId, minAmountOutHint)`.
- **Health endpoint:** `GET http://127.0.0.1:4010/health` returns keeper status, dry-run mode, vault address, recent execution counts, and per-plan failure/backoff state.

## Running Locally

```bash
# Dry-run mode (default; simulates due plans without sending txs)
DRY_RUN=true npm run worker

# Live mode (requires RECURRING_VAULT_ADDRESS, KEEPER_PRIVATE_KEY, and keeper authorization for DCA)
DRY_RUN=false npm run worker
```

## Authorizing a Keeper for DCA Swaps

DCA plans require `msg.sender` to be the plan owner or an address in `RecurringVault.authorizedKeepers`:

```bash
cast send "$RECURRING_VAULT_ADDRESS" \
  "setKeeperAuthorization(address,bool)" "$KEEPER_ADDRESS" true \
  --rpc-url https://rpc.testnet.qms.finance \
  --private-key "$VAULT_OWNER_PRIVATE_KEY"
```

Verify authorization:
```bash
cast call "$RECURRING_VAULT_ADDRESS" "authorizedKeepers(address)(bool)" "$KEEPER_ADDRESS" \
  --rpc-url https://rpc.testnet.qms.finance
```

## Watchdog (24/7 Supervision)

The worker writes its PID to `<repo>/agent.pid` on startup and removes it on exit. To supervise via cron every 5 minutes:

```cron
*/5 * * * * /path/to/qms-recurring-agent/scripts/watchdog.sh >> /path/to/qms-recurring-agent/watchdog.log 2>&1
```

## Docker

```bash
docker compose up -d --build
curl -s http://127.0.0.1:4010/health
```

## Troubleshooting

- **Worker logs `vault=pending`:** Confirm `RECURRING_VAULT_ADDRESS` is set to a valid `0x` address in the repo-root `.env` (or `apps/worker/.env`).
- **DCA `execute()` reverts with `DcaExecutorNotAuthorized`:** Authorize the keeper EOA via `setKeeperAuthorization(keeper, true)` from the vault owner.
- **DCA `execute()` reverts with `SlippageExceeded`:** Market moved past `plan.maxSlippageBps`. The keeper backs off exponentially and retries on the next eligible window.
- **Health port busy (`EADDRINUSE`):** The worker logs the error and keeps polling; set `HEALTH_PORT` to a free port or `ENABLE_HEALTH_SERVER=false`.
- **Emergency pause:** Vault owner can call `pause()` to halt new executions; plan owners can still call `withdrawPlan()` and `cancelPlan()` unconditionally.
