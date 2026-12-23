# DeFi Autopilot

npm-workspaces monorepo: `apps/dashboard` (Next.js + WaaP SDK), `apps/worker` (waap-cli wrapper loop), `packages/core` (Prisma SQLite + executeAction). See README.md for setup.

- Every transaction goes through `packages/core/src/executeAction.ts` — never call `waap-cli send-tx` from anywhere else.
- The dashboard must never execute transactions; it only writes rules/requests to the DB.
- `DRY_RUN=true` (default) logs would-be commands instead of executing.
- Empty recipient whitelist rejects sends unless `ALLOW_ANY_RECIPIENT=true`. ERC-20 approve spenders must be allowlisted. `DASHBOARD_ALLOW_REMOTE=true` requires `DASHBOARD_API_TOKEN`.

## WaaP Wallet
This project has a WaaP wallet available via `waap-cli`. The agent can:
- Check wallet address: `waap-cli whoami --json`
- Sign messages: `waap-cli sign-message --message 0x<hex> --json`
- Send transactions: `waap-cli send-tx --to <addr> --value <amt> --chain <chain> --json`
- Check policy: `waap-cli policy get --json`
Always pass `--json` for machine-readable output. Never read `~/.waap-cli/session.json` directly. If a tx requires approval, the CLI blocks up to 5 min waiting for the user's Telegram approval.
