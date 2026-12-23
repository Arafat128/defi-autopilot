# DeFi Autopilot

Local-first DeFi agent on **human.tech WaaP (Wallet as a Protocol)**:

- **`apps/dashboard`** — Next.js dashboard with WaaP browser login. Creates rules, mints Privileges, edits policy. **Never executes transactions** — it only writes to the DB.
- **`apps/worker`** — long-running Node loop that wraps `waap-cli`. Watches prices, evaluates rules, and executes via `waap-cli send-tx` (native Telegram approvals or Privilege tokens).
- **`packages/core`** — Prisma (SQLite), shared config/types, the single `executeAction` pipeline, Uniswap v3 + LI.FI routing.

## How execution is secured (layers)

1. **App-level limits** (`packages/core/src/config.ts` → `APP_LIMITS`): per-tx USD max, daily tx count, contract/recipient whitelists. An empty recipient whitelist **rejects** every `send` unless `ALLOW_ANY_RECIPIENT=true`. ERC-20 `approve` spenders must be on the per-chain LI.FI diamond / Uniswap router allowlist.
2. **Privileges**: scoped grants minted in the browser (`window.waap.requestPermissionToken`) — in-scope txs run instantly, no 2FA. Stored AES-256-GCM encrypted.
3. **WaaP native approvals**: anything risky (e.g. over the daily limit) makes `waap-cli` block up to **5 minutes** waiting for your Approve/Deny in the official **t.me/waap_xyz_bot**. We never built a custom approval bot.
4. **Dry run** (default ON): worker logs the full would-be `waap-cli` command instead of running it.

## One-time setup

```bash
# 1. Install the agent CLI
npm i -g @human.tech/waap-cli@latest

# 2. Create the agent account (new accounts start with 2FA disabled)
waap-cli signup --email "you+autopilot@gmail.com" --password "..." --name "Autopilot"

# 3. Native approvals: open t.me/waap_xyz_bot → Start → note your Telegram user ID
waap-cli 2fa enable --telegram YOUR_TELEGRAM_USER_ID

# 4. Baseline policy
waap-cli policy set --daily-spend-limit 50

# 5. Default chain (Sepolia)
waap-cli chain set --chain evm:11155111 --rpc YOUR_SEPOLIA_RPC_URL
```

Also get:
- **Sepolia ETH** from a faucet (e.g. sepoliafaucet.com, Alchemy/Infura faucets) sent to the agent's EVM address (`waap-cli whoami`). Base Sepolia faucet for chain 84532.
- **RPC URLs**: free Alchemy or Infura keys for Sepolia + Base Sepolia. Always set them — auto-resolved public RPCs are unreliable.
- **LI.FI API key** (free, li.fi) for mainnet-ready swap/bridge routing.

## Install & run

```bash
npm install                 # installs all workspaces + generates Prisma client
copy .env.example .env      # then fill in values (PRIVILEGE_ENC_KEY: any long random string)
npm run db:push             # creates data/autopilot.db

# Terminal 1 — dashboard at http://localhost:3000
npm run dev

# Terminal 2 — agent worker
npm run worker
```

Worker startup sequence: writes `agent.pid` → `waap-cli whoami` (auto-`login` with `AGENT_EMAIL`/`AGENT_PASSWORD` on failure) → syncs policy/balances → **60s cooldown** → loop every 30s.

## Testing each rule type (in dry-run, the default)

Log into the dashboard with WaaP, then on the **Rules** page:

1. **Instant**: `Instant + Send + 0.001 ETH` to a whitelisted recipient (or set `ALLOW_ANY_RECIPIENT=true` for local dry-run) → within ~30s the Overview feed shows a `dry_run` action with the full `waap-cli send-tx ...` command it *would* run.
2. **Limit order**: `Limit order + Swap ETH→USDC` with a target the price has already crossed (e.g. "ETH above $1") → fires on the next loop, logs `WOULD EXECUTE`.
3. **Scheduled**: cron `*/2 * * * *` (every 2 min) + Send → fires every 2 minutes as `dry_run`; the form shows a human-readable preview.
4. **Bridge**: stays stubbed as `dry_run` on testnets (LI.FI testnet coverage is limited); the mainnet-ready module is `packages/core/src/routing/lifi.ts`.

## Going live (after you've verified the dry-run logs)

1. Set `DRY_RUN=false` in `.env`, restart the worker.
2. Start small: an Instant **Send** of 0.001 ETH on Sepolia. If it's within policy, it executes and the tx hash appears in the feed.
3. **Verify native approvals**: queue a send that exceeds your daily spend limit → within seconds you get an Approve/Deny in t.me/waap_xyz_bot. Deny it → action shows `denied`. Ignore it for 5 min → `timeout`.
4. **Swaps**: Uniswap v3 on Sepolia (router/token addresses in `packages/core/src/config.ts`; `amountOutMinimum=0` is testnet-only). ERC-20 inputs get an automatic `approve` first.
5. **Privileges**: on the Privileges page, mint a grant (e.g. $25 / 24h / router+recipient addresses) → approve the WaaP modal once → in-scope worker txs now run instantly with `--permission-token`, no Telegram prompt. On expiry/cap-exceeded the worker falls back to the normal approval path and notifies you.

App-level ceilings live in `APP_LIMITS` (`packages/core/src/config.ts`) — default $25/tx, 20 tx/day.

## Optional: Telegram notifications (separate from approvals)

Create a bot with @BotFather, set `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` in `.env`. The worker messages you on rule triggers, executions, denials, and errors.

## 24/7 deployment (later)

- **Watchdog**: `scripts/watchdog.sh` (PID-file pattern) + crontab:
  `*/5 * * * * /path/to/repo/scripts/watchdog.sh >> /path/to/repo/watchdog.log 2>&1`
- **Docker**: `docker compose up -d` — persists the waap-cli session in the `waap-session` volume (`/root/.waap-cli`) and the SQLite DB in `./data`. Run `docker compose exec agent waap-cli login ...` once if the session volume is fresh.
- Dashboard → Vercel (point `DATABASE_URL` at Postgres; the Prisma schema is portable), worker → any $5 VPS.
- Remote dashboard access requires **both** `DASHBOARD_ALLOW_REMOTE=true` **and** a configured `DASHBOARD_API_TOKEN`. If the token is missing, every `/api` request is refused.

## Repo map

```
apps/dashboard           Next.js + Tailwind + @human.tech/waap-sdk (login, rules, privileges, settings)
apps/worker              loop: prices (CoinGecko) → rules → executeAction; PID file + cooldown
packages/core/prisma     schema: User, Rule, Privilege, Action, Setting (SQLite)
packages/core/src        config (chains/tokens/APP_LIMITS), waapCli wrapper, executeAction,
                         routing/uniswap.ts (Sepolia demo), routing/lifi.ts (mainnet-ready)
scripts/watchdog.sh      cron watchdog
Dockerfile, docker-compose.yml
```
