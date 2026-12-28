# QMS Recurring DeFi Agent

A non-custodial recurring DeFi agent built for **QMS Testnet 2 (Chain ID 19480)** and designed around **post-quantum smart accounts (`PQAccountV2.2` / PQ Wallet v1.0.0)**.

Public site: [https://qms-recurring-agent.vercel.app](https://qms-recurring-agent.vercel.app)  
Dashboard: [https://qms-recurring-dashboard.vercel.app](https://qms-recurring-dashboard.vercel.app)

## Why It Fits QMS Natively

Post-quantum LMS signatures in `PQAccountV2.2` use one-time leaves. Signing every scheduled swap directly would burn leaves rapidly. With `RecurringVault`:

1. **Sign once:** Connect your **PQ Wallet (`v1.0.0`)** (or a standard EOA) in the dashboard to fund a plan and lock its schedule, spend caps, and slippage rules on-chain.
2. **Non-custodial execution:** An authorized keeper (for DCA swaps) or any caller (for recurring sends) triggers `execute(planId, minAmountOutHint)` using a low-balance gas wallet. Keepers never hold user funds and cannot alter tokens, amounts, or recipients.
3. **On-chain guardrails:** `RecurringVault` enforces due-time, advances `nextRunAt` atomically (no double-execution), validates Qwap quotes against `maxSlippageBps` and the keeper's nonzero pre-trade `minAmountOutHint`, enforces daily spend caps and max runs/expiry, and always allows the plan owner to `withdrawPlan()` or `cancelPlan()` even while paused.

The dashboard shows plans only for the connected wallet.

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
├── apps/worker/        # viem keeper worker: polls due plans, quotes Qwap, backoff + health endpoint
├── apps/dashboard/     # Next.js dashboard: PQ Wallet (EIP-6963) + EOA, plan builder, live event feed
├── website/            # Public Warm Paper Editorial site
├── config/             # Pinned QMS Testnet 2 addresses
└── scripts/            # Watchdog script for keeper supervision
```

## Verification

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
- **Browser isolation:** Dashboard and keeper health responses reject unknown cross-origin requests and send frame, MIME, and referrer protections.

## License

MIT — see [LICENSE](LICENSE).
