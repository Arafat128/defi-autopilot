'use client'

import { useState } from 'react'
import { ShieldCheck, Wallet, LogOut, AlertTriangle, ChevronDown } from 'lucide-react'
import { QMS_TESTNET_2, explorerAddressUrl, type KeeperHealthResponse } from '@qms/core'
import { useWallet } from '@/lib/wallet'

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`
}

export default function Nav({ keeperHealth }: { keeperHealth: KeeperHealthResponse | null }) {
  const {
    providers,
    address,
    isConnected,
    isCorrectChain,
    isPqWallet,
    providerName,
    connecting,
    connect,
    disconnect,
    switchToQms,
  } = useWallet()

  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <nav className="rule-nav sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 bg-[color:var(--paper)] py-5">
      <div className="flex items-center gap-3">
        <img
          src="/logo-mark.svg"
          alt="QMS Recurring Agent logo"
          width={36}
          height={36}
          className="h-9 w-9 shrink-0 rounded-[10px]"
        />
        <span className="font-serif-display text-2xl tracking-tight text-[color:var(--ink)]">
          QMS Recurring Agent
        </span>
        <span className="glass-pill hidden items-center gap-1.5 px-2.5 py-0.5 font-mono-detail text-[11px] text-[color:var(--muted)] sm:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--olive)]" />
          {QMS_TESTNET_2.network}
        </span>
        <span
          className="glass-pill hidden items-center gap-1.5 px-2.5 py-0.5 font-mono-detail text-[11px] text-[color:var(--muted)] md:inline-flex"
          title={keeperHealth ? 'Local keeper is online' : 'Keeper is offline or standby'}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${keeperHealth?.ok ? 'bg-[color:var(--olive)]' : 'bg-[color:var(--sand)]'}`}
          />
          {keeperHealth?.ok
            ? `Keeper ${keeperHealth.dryRun ? '(Dry-Run)' : '(Live)'}`
            : 'Keeper Standby'}
        </span>
      </div>

      <div className="flex items-center gap-2">
        {isConnected && !isCorrectChain && (
          <button
            type="button"
            onClick={() => void switchToQms()}
            className="btn-danger flex items-center gap-1.5"
          >
            <AlertTriangle size={13} />
            Switch to QMS Testnet 2
          </button>
        )}

        {isConnected && address ? (
          <div className="flex items-center gap-2">
            {isPqWallet ? (
              <span
                className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-[color:var(--olive)]"
                title="Smart contract account detected — sign once to fund and lock plan rules, preserving LMS leaves"
              >
                <ShieldCheck size={14} className="text-[color:var(--olive)]" />
                Post-Quantum Smart Account
              </span>
            ) : (
              <span className="glass-pill hidden px-2.5 py-1 text-[11px] text-[color:var(--muted)] sm:inline-flex">
                EOA Wallet
              </span>
            )}

            <a
              href={explorerAddressUrl(address)}
              target="_blank"
              rel="noreferrer"
              className="glass-pill px-3 py-1 font-mono text-xs text-[color:var(--ink)] transition hover:text-[color:var(--olive-deep)]"
              title={providerName ? `Connected via ${providerName}` : address}
            >
              {shortAddr(address)}
            </a>

            <button
              type="button"
              onClick={disconnect}
              className="btn-secondary flex items-center gap-1 px-2.5 py-1 text-xs"
              title="Disconnect wallet"
            >
              <LogOut size={13} />
            </button>
          </div>
        ) : (
          <div className="relative">
            {providers.length > 1 ? (
              <>
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => setMenuOpen((o) => !o)}
                  className="btn text-xs"
                >
                  <Wallet size={14} />
                  {connecting ? 'Connecting…' : 'Connect Wallet'}
                  <ChevronDown size={13} />
                </button>
                {menuOpen && (
                  <div className="absolute right-0 top-full z-40 mt-2 w-64">
                    <div className="paper-card rounded-2xl bg-[color:var(--paper-2)] p-2">
                      <div className="px-2.5 py-1 font-mono-detail text-[10px] uppercase tracking-widest text-[color:var(--muted)]">
                        Select Wallet
                      </div>
                      {providers.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setMenuOpen(false)
                            void connect(p.id)
                          }}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm text-[color:var(--ink)] transition hover:bg-[#efe7d7]"
                        >
                          <span className="truncate">{p.name}</span>
                          {p.isPqHint && (
                            <span className="rounded-full bg-[#efe7d7] px-2 py-0.5 text-[10px] text-[color:var(--olive)]">
                              PQ
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <button
                type="button"
                disabled={connecting}
                onClick={() => void connect()}
                className="btn text-xs"
              >
                <Wallet size={14} />
                {connecting ? 'Connecting…' : 'Connect PQ Wallet / EOA'}
              </button>
            )}
          </div>
        )}
      </div>
    </nav>
  )
}
