# Autopilot Runbook — how to operate everything yourself

All commands run in **PowerShell**, from the project folder:

```powershell
cd path\to\this\repo
```

## Daily operation: starting everything

Open **two** PowerShell windows (keep both open while you use the system):

```powershell
# Window 1 — the dashboard (web UI)
npm run dev          # then open http://localhost:3000 in your browser

# Window 2 — the agent worker (this is what executes transactions)
npm run worker
```

The worker prints its status as it runs. A healthy start looks like:

```
[worker] starting (pid 12345) — DRY_RUN=false
[worker] agent wallet EVM=0x6B15...
[worker] startup cooldown 60s before tx logic...
[worker] cooldown complete — entering main loop (every 30s)
```

## Stopping / restarting

- **Stop**: click into the window and press **Ctrl-C**.
- **Restart the worker** (needed after ANY `.env` change): Ctrl-C, then `npm run worker` again.
- The 60-second pause at startup is intentional (prevents duplicate transactions after a restart) — don't worry about it.
- If a worker is stuck or you lost its window: the file `agent.pid` contains its process ID.
  ```powershell
  Stop-Process -Id (Get-Content agent.pid) -Force
  npm run worker
  ```

## Switching between DRY RUN (safe) and LIVE

1. Open `.env` in Notepad.
2. Set `DRY_RUN=true` (log only, nothing on-chain) or `DRY_RUN=false` (real transactions).
3. Restart the worker. The dashboard's Worker card shows which mode is active.

**Rule of thumb: test every new rule in DRY RUN first, check the logged command in the activity feed, then go live.**

## Using the dashboard (http://localhost:3000)

- **Overview** — agent addresses, balances, worker status, and the activity feed. Every action shows a status:
  - `dry_run` — logged only (dry-run mode)
  - `executed` — sent on-chain; the tx hash is shown (look it up on sepolia.etherscan.io)
  - `awaiting_approval` — waiting for YOUR approve/deny (email or Telegram) — you have 5 minutes
  - `denied` / `timeout` — you rejected it / didn't respond in 5 min
  - `skipped` — blocked by the app's own safety limits
  - `error` — something failed; the message is shown underneath
- **Rules** — create limit orders, schedules, or instant actions. Instant/limit rules fire **once** then become `completed`; create a new one to run again. Scheduled rules repeat on their cron.
- **Privileges** — pre-approve a budget (e.g. "$25, 24h, only these addresses") so routine agent transactions skip the approval prompt. Revoke any time.
- **Settings** — see your WaaP policy; queue a daily-limit change (the worker applies it).

## The agent's wallet (waap-cli) — useful commands

```powershell
waap-cli whoami --json                          # agent's wallet addresses
waap-cli policy get --json                      # daily limit, 2FA method, risk threshold
waap-cli policy set --daily-spend-limit 50      # change daily USD cap (0–10000)
waap-cli 2fa status --json                      # current approval method
waap-cli 2fa enable --telegram <your-id>        # approvals via t.me/waap_xyz_bot (get id there)
waap-cli login --email "..." --password "..."   # re-login if the session ever expires
```

The worker auto-logs-in using `AGENT_EMAIL`/`AGENT_PASSWORD` from `.env` if the session dies, so normally you never need `login` manually.

## Safety limits — where they live

1. **App limits** (your first line of defense): `packages/core/src/config.ts` → `APP_LIMITS`
   - `maxTxUsd: 25` — worker refuses any single tx above this
   - `maxDailyTxCount: 50` — max executed txs per 24h (reserved atomically so concurrent rules cannot overshoot)
   - recipient whitelist: empty **rejects** sends unless `ALLOW_ANY_RECIPIENT=true`; or set `RECIPIENT_WHITELIST`
   - contract whitelist + ERC-20 approve spender allowlist (LI.FI diamond / Uniswap router per chain)
   Edit the file and restart the worker to apply.
2. **WaaP policy** (wallet-level, enforced by WaaP servers): daily spend limit + 2FA. Even a hacked worker can't bypass this.
3. **Approvals**: anything risky (over daily limit, unknown recipient) requires your approve within 5 min, or it's cancelled.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Dashboard shows worker "offline" | The worker window is closed or crashed — restart it (`npm run worker`) |
| Action stuck `awaiting_approval` | Check your email (or Telegram if enabled) — approve/deny within 5 min |
| `No session found` errors | `waap-cli login --email ... --password ...` or just restart the worker |
| Balances show 0 / not updating | Check RPC URLs in `.env`; worker refreshes balances every ~5 min |
| Rule never fires | Is it `active`? Is the worker running? Limit orders need the price to actually cross the target |
| Changed `.env` but nothing changed | You must restart the worker after every `.env` edit |
| `'waap-cli' is not recognized` | Open a FRESH PowerShell window (old windows have stale PATH). The worker itself auto-finds `waap-cli.cmd`; you can also pin it with `WAAP_CLI_PATH` to the full path of `waap-cli.cmd` in `.env` |
| Want to wipe everything and start fresh | Stop worker, delete `data/autopilot.db`, run `npm run db:push` |
| Send rule skipped: recipient not in whitelist | Add the address to `RECIPIENT_WHITELIST` or `APP_LIMITS.recipientWhitelist`. Only set `ALLOW_ANY_RECIPIENT=true` if you intentionally want any recipient |
| Dashboard returns 403 with `DASHBOARD_ALLOW_REMOTE` | Set a long random `DASHBOARD_API_TOKEN`, restart the dashboard, then log in at `/login` or send `Authorization: Bearer <token>` |

## Keep it running when you close the windows (optional, later)

The worker only runs while its window is open. For 24/7 operation see README.md → "24/7 deployment" (Docker or a small VPS with the `scripts/watchdog.sh` cron job).
