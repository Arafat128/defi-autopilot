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
    <nav className="sticky top-4 z-30 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-full px-5 py-2.5 liquid-glass">
      <div className="flex items-center gap-3">
        <img
          src="/logo-mark.svg"
          alt="QMS Recurring Agent logo"
          width={28}
          height={28}
          className="h-7 w-7 shrink-0 rounded-[7px] shadow-[0_0_0_1px_rgba(220,232,198,0.25)]"
        />
        <span className="font-serif-display text-xl tracking-tight text-white">
          QMS <span className="italic text-purple-200/85">Recurring Agent</span>
        </span>
        <span className="glass-pill hidden items-center gap-1.5 px-2.5 py-0.5 text-[11px] text-white/65 sm:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          {QMS_TESTNET_2.network}
        </span>
        <span
          className="glass-pill hidden items-center gap-1.5 px-2.5 py-0.5 text-[11px] text-white/60 md:inline-flex"
          title={keeperHealth ? 'Local keeper is online' : 'Keeper is offline or standby'}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${keeperHealth?.ok ? 'bg-purple-300' : 'bg-white/25'}`}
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
                className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-purple-200"
                title="Smart contract account detected — sign once to fund and lock plan rules, preserving LMS leaves"
              >
                <ShieldCheck size={14} className="text-purple-300" />
                Post-Quantum Smart Account
              </span>
            ) : (
              <span className="glass-pill hidden px-2.5 py-1 text-[11px] text-white/60 sm:inline-flex">
                EOA Wallet
              </span>
            )}

            <a
              href={explorerAddressUrl(address)}
              target="_blank"
              rel="noreferrer"
              className="glass-pill px-3 py-1 font-mono text-xs text-white/80 transition hover:text-white"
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
                    <div
                      className="liquid-glass rounded-2xl p-2"
                      style={{ background: 'rgba(22, 18, 31, 0.97)' }}
                    >
                      <div className="px-2.5 py-1 text-[10px] uppercase tracking-widest text-white/40">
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
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm text-white/85 transition hover:bg-white/10"
                        >
                          <span className="truncate">{p.name}</span>
                          {p.isPqHint && (
                            <span className="rounded-full bg-purple-400/20 px-2 py-0.5 text-[10px] text-purple-200">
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
