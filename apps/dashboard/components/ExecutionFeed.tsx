'use client'

import { ExternalLink, Activity } from 'lucide-react'
import { explorerTxUrl, formatTokenAmount, getTokenByAddress, type VaultEventItem } from '@qms/core'

const PILL_STYLES: Record<string, string> = {
  PlanExecuted: 'bg-emerald-400/15 text-emerald-200',
  PlanCreated: 'bg-purple-400/20 text-purple-200',
  PlanFunded: 'bg-sky-400/15 text-sky-200',
  PlanPaused: 'bg-amber-400/15 text-amber-200',
  PlanResumed: 'bg-emerald-400/15 text-emerald-200',
  PlanWithdrawn: 'bg-white/10 text-white/75',
  PlanCancelled: 'bg-rose-400/15 text-rose-200',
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
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity size={17} className="text-purple-200/80" />
          <h2 className="font-serif-display text-2xl text-white">Live On-Chain Activity</h2>
        </div>
        <span className="text-xs text-white/45">Direct from QMS Testnet 2</span>
      </div>

      {loading ? (
        <p className="py-6 text-center text-sm text-white/45">Reading vault events from QMS Testnet 2…</p>
      ) : events.length === 0 ? (
        <p className="py-6 text-center text-sm text-white/45">
          {emptyMessage}
        </p>
      ) : (
        <div className="divide-y divide-white/[0.06]">
          {events.map((ev) => {
            const tokIn = getTokenByAddress(ev.tokenIn)
            return (
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className={`badge ${PILL_STYLES[ev.kind] ?? 'bg-white/10 text-white/70'}`}>
                    {ev.kind.replace('Plan', '')}
                  </span>
                  <span className="font-mono text-white/85">Plan #{ev.planId.toString()}</span>
                  {ev.kind === 'PlanExecuted' && ev.amountIn !== undefined && (
                    <span className="text-white/60">
                      Run #{ev.runsCompleted?.toString() ?? '—'} · in {formatTokenAmount(ev.amountIn, tokIn?.decimals ?? 18)}
                    </span>
                  )}
                  {ev.amount !== undefined && ev.kind !== 'PlanExecuted' && (
                    <span className="text-white/60">
                      amount {formatTokenAmount(ev.amount, tokIn?.decimals ?? 18)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3 text-white/45">
                  {ev.timestamp && <span>{new Date(ev.timestamp * 1000).toLocaleTimeString()}</span>}
                  <a
                    href={explorerTxUrl(ev.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-purple-200/80 transition hover:text-purple-100"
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
