'use client'

import { ExternalLink, Activity } from 'lucide-react'
import { explorerTxUrl, formatTokenAmount, getTokenByAddress, type VaultEventItem } from '@qms/core'
import TokenIcon from '@/components/TokenIcon'

const PILL_STYLES: Record<string, string> = {
  PlanExecuted: 'bg-[#e5edd6] text-[color:var(--olive-deep)]',
  PlanCreated: 'bg-[#efe7d7] text-[color:var(--olive)]',
  PlanFunded: 'bg-[#efe7d7] text-[color:var(--ink)]',
  PlanPaused: 'bg-[#f3e6c8] text-[#6a4b16]',
  PlanResumed: 'bg-[#e5edd6] text-[color:var(--olive-deep)]',
  PlanWithdrawn: 'bg-[#efe7d7] text-[color:var(--muted)]',
  PlanCancelled: 'bg-[#f3ddd6] text-[#8a3b2a]',
}

export default function ExecutionFeed({
  events,
  loading,
  emptyMessage = 'No on-chain vault events yet. Create and fund a plan to see live executions here.',
}: {
  events: VaultEventItem[]
  loading: boolean
  emptyMessage?: string
}) {
  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity size={17} className="text-[color:var(--olive)]" />
          <h2 className="font-serif-display text-2xl text-[color:var(--ink)]">Live On-Chain Activity</h2>
        </div>
        <span className="text-xs text-[color:var(--muted)]">Direct from QMS Testnet 2</span>
      </div>

      {loading ? (
        <p className="py-6 text-center text-sm text-[color:var(--muted)]">Reading vault events from QMS Testnet 2…</p>
      ) : events.length === 0 ? (
        <p className="py-6 text-center text-sm text-[color:var(--muted)]">
          {emptyMessage}
        </p>
      ) : (
        <div className="divide-y divide-[color:var(--rule)]">
          {events.map((ev) => {
            const tokIn = getTokenByAddress(ev.tokenIn)
            return (
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className={`badge ${PILL_STYLES[ev.kind] ?? 'bg-[#efe7d7] text-[color:var(--muted)]'}`}>
                    {ev.kind.replace('Plan', '')}
                  </span>
                  <span className="font-mono text-[color:var(--ink)]">Plan #{ev.planId.toString()}</span>
                  {ev.kind === 'PlanExecuted' && ev.amountIn !== undefined && (
                    <span className="inline-flex items-center gap-1.5 text-[color:var(--muted)]">
                      <TokenIcon symbol={tokIn?.symbol} size={14} />
                      Run #{ev.runsCompleted?.toString() ?? '—'} · in {formatTokenAmount(ev.amountIn, tokIn?.decimals ?? 18)}
                    </span>
                  )}
                  {ev.amount !== undefined && ev.kind !== 'PlanExecuted' && (
                    <span className="inline-flex items-center gap-1.5 text-[color:var(--muted)]">
                      <TokenIcon symbol={tokIn?.symbol} size={14} />
                      amount {formatTokenAmount(ev.amount, tokIn?.decimals ?? 18)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3 text-[color:var(--muted)]">
                  {ev.timestamp && <span>{new Date(ev.timestamp * 1000).toLocaleTimeString()}</span>}
                  <a
                    href={explorerTxUrl(ev.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[color:var(--olive)] transition hover:text-[color:var(--olive-deep)]"
                  >
                    {ev.txHash.slice(0, 8)}…
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
