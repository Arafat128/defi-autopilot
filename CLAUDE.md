# CLAUDE.md — QMS Recurring DeFi Agent

## Overview

Non-custodial recurring DeFi agent (DCA swaps via Qwap + recurring ERC-20 sends) on **QMS Testnet 2 (Chain ID 19480)** with native **PQ Wallet (`PQAccountV2.2` / EIP-6963)** and EOA support.

## Workspaces & Key Paths

- `contracts/` — Foundry project (`RecurringVault.sol`, `DeployRecurringVault.s.sol`, `RecurringVault.t.sol`, `RecurringVaultSandwich.t.sol`).
- `packages/core/` — Shared TypeScript package (`@qms/core`) exporting `RECURRING_VAULT_ABI`, `ERC20_ABI`, `QWAP_ROUTER_ABI`, `QMS_TESTNET_2`, and Qwap route helpers.
- `apps/worker/` — `viem` keeper worker (`@qms/worker`), exponential backoff, dry-run mode, PID file (`agent.pid`), and `/health` HTTP server.
- `apps/dashboard/` — Next.js App Router dashboard (`@qms/dashboard`) with PQ Wallet + EOA wallet provider, plan builder, plan cards, and live `testnet.qmsscan.io` activity feed.
- `config/qms-testnet2.json` — Pinned QMS Testnet 2 contract and token addresses.

## Common Commands

```bash
npm run test:contracts   # cd contracts && forge test
npm run typecheck        # Type-check @qms/core, @qms/worker, @qms/dashboard
npm run test:worker      # Run worker unit tests
npm run build            # Build Next.js dashboard
npm run worker           # Start keeper worker (loads root .env; DRY_RUN=true by default)
npm run dev              # Start Next.js dashboard in dev mode
```

## Conventions

- Whenever `contracts/src/RecurringVault.sol` changes, run `forge build --force` and re-export `RECURRING_VAULT_ABI` into `packages/core/src/abi.ts`.
- Always check `receipt.status === "success"` after `waitForTransactionReceipt` in both the worker and the dashboard.
- Keep DCA execution guarded by `authorizedKeepers` (or `plan.owner`) with a nonzero `minAmountOutHint`; keep recurring sends permissionless.
- Never commit secrets, `.env`, or local machine paths.
