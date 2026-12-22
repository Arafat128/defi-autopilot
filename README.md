# QMS Recurring DeFi Agent

A non-custodial recurring DeFi agent built for **QMS Testnet 2 (Chain ID 19480)** and designed around **post-quantum smart accounts (`PQAccountV2.2` / PQ Wallet v1.0.0)**.

## Why It Fits QMS Natively

Post-quantum LMS signatures in `PQAccountV2.2` use one-time leaves. Signing every scheduled swap directly would burn leaves rapidly. With `RecurringVault`:

1. **Sign once:** Connect your **PQ Wallet (`v1.0.0`)** (or a standard EOA) in the dashboard to fund a plan and lock its schedule, spend caps, and slippage rules on-chain.
2. **Non-custodial execution:** An authorized keeper (for DCA swaps) or any caller (for recurring sends) triggers `execute(planId, minAmountOutHint)` using a low-balance gas wallet. Keepers never hold user funds and cannot alter tokens, amounts, or recipients.
3. **On-chain guardrails:** `RecurringVault` enforces due-time, advances `nextRunAt` atomically (no double-execution), validates Qwap quotes against `maxSlippageBps` and the keeper's nonzero pre-trade `minAmountOutHint`, enforces daily spend caps and max runs/expiry, and always allows the plan owner to `withdrawPlan()` or `cancelPlan()` even while paused.

## Verified QMS Testnet 2 Contracts

Pinned in [`config/qms-testnet2.json`](config/qms-testnet2.json):

| Component | Address |
| --- | --- |
| **Qwap Router** | `0x59Ca63b6C1e0B42377edB27d93AA9c1a211f1cb1` |
| **Qwap Factory** | `0x2654735749D263ae355565a448d75c7D4184646b` |
| **WQMS** | `0x9AA510295aC664A3d5A3182a3eFe959DE2B12c34` |
| **USDC** | `0xDd4D61DF875cc613E1372c78827a5F4C2741bf11` |
| **USDT** | `0x5D1386fC130143F92511bC2D18124D3E414ed429` |
| **WETH** | `0x43D7c8434A5290a32C8725224870ad6f85132a31` |
| **WBTC** | `0x5eBfE302200a5b22E182a5C0D10444Fe44b2A678` |
| **PQAccountV2Factory** | `0xc0e3F6e65979466694C74e10A09019a3279ded21` |
| **RecurringVault** | `0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf` |
| **EntryPoint v0.7** | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` |

- **RPC:** `https://rpc.testnet.qms.finance`
- **Explorer:** `https://testnet.qmsscan.io`

## Repository Layout

```
qms-recurring-agent/
├── contracts/          # Foundry project: RecurringVault.sol, deploy script, unit + MEV regression tests
├── packages/core/      # Shared compiled ABIs (RECURRING_VAULT_ABI, ERC20_ABI, QWAP_ROUTER_ABI) & Testnet 2 config
├── apps/worker/        # viem keeper worker: polls due plans, quotes Qwap, backoff + /health endpoint
├── apps/dashboard/     # Next.js liquid-glass UI: PQ Wallet (EIP-6963) + EOA, plan builder, live event feed
├── config/             # Pinned QMS Testnet 2 addresses
└── scripts/            # Watchdog script for 24/7 keeper supervision
```

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Smart Contract Tests (Foundry)
```bash
cd contracts
forge build
forge test -vv
```

### 3. Deploy `RecurringVault` to QMS Testnet 2
Dry-run first (no broadcast):
```bash
cd contracts
forge script script/DeployRecurringVault.s.sol --rpc-url https://rpc.testnet.qms.finance
```

Broadcast with your deployer key (optionally set `INITIAL_KEEPER` to authorize your keeper EOA for DCA swaps):
```bash
cd contracts
INITIAL_KEEPER=0xYourKeeperAddress \
forge script script/DeployRecurringVault.s.sol \
  --rpc-url https://rpc.testnet.qms.finance \
  --broadcast \
  --private-key "$DEPLOYER_PRIVATE_KEY"
```

### 4. Configure Environment
```bash
cp .env.example .env
# Set RECURRING_VAULT_ADDRESS and NEXT_PUBLIC_RECURRING_VAULT_ADDRESS
# Keep DRY_RUN=true for initial verification; set DRY_RUN=false + KEEPER_PRIVATE_KEY for live runs
```

### 5. Run Keeper Worker & Dashboard
```bash
# Terminal 1: Keeper worker (health endpoint at http://127.0.0.1:4010/health)
npm run worker

# Terminal 2: Next.js dashboard (http://localhost:3000)
npm run dev
```

### 6. Verification Commands
```bash
npm run typecheck
npm run test:worker
npm run build
npm run test:contracts
```

## Security Model

- **DCA sandwich defense:** DCA `execute()` requires `msg.sender` to be either the plan owner or an owner-authorized keeper (`authorizedKeepers`), and keepers must supply a nonzero pre-trade `minAmountOutHint` computed from an off-chain Qwap quote. Recurring sends remain permissionless.
- **Unconditional user exit:** `withdrawPlan()` and `cancelPlan()` are callable only by `plan.owner` and succeed even if the plan or vault is paused.
- **Reentrancy & token safety:** Uses OpenZeppelin `ReentrancyGuard`, `Ownable2Step`, `Pausable`, and `SafeERC20` (`forceApprove` with post-swap reset to 0), plus balance-delta accounting for fee-on-transfer tokens.

## License

MIT — see [LICENSE](LICENSE).
