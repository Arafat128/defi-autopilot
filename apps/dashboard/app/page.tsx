'use client'

import { useEffect, useMemo, useState } from 'react'
import { useWaaP } from '@/waap.context'

interface ChainInfo { chainId: number; name: string; testnet: boolean; family: string; nativeSymbol: string; explorerTx: string | null }

const STATUS_COLORS: Record<string, string> = {
  executed: 'bg-emerald-900 text-emerald-300',
  dry_run: 'bg-sky-900 text-sky-300',
  awaiting_approval: 'bg-amber-900 text-amber-300',
  executing: 'bg-amber-900 text-amber-300',
  pending: 'bg-zinc-800 text-zinc-300',
  denied: 'bg-red-900 text-red-300',
  timeout: 'bg-red-900 text-red-300',
  error: 'bg-red-900 text-red-300',
  skipped: 'bg-zinc-800 text-zinc-400',
}

const PIE_COLORS = ['#34d399', '#38bdf8', '#fbbf24', '#a78bfa', '#fb7185', '#a3e635', '#f472b6', '#22d3ee']

function chainTag(c?: ChainInfo): string {
  if (!c) return ''
  return c.testnet ? `🧪 ${c.name} (testnet)` : `🔴 ${c.name} (MAINNET)`
}

// ---- SVG donut chart (stroke-dash technique: robust for any slice size, incl. 100%) ----
function Donut({ slices }: { slices: { label: string; value: number; color: string }[] }) {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1
  const r = 55
  const C = 2 * Math.PI * r
  let offset = 0
  return (
    <svg viewBox="0 0 160 160" className="h-40 w-40 shrink-0 -rotate-90">
      {slices.map((s) => {
        const frac = s.value / total
        const seg = (
          <circle
            key={s.label}
            cx="80"
            cy="80"
            r={r}
            fill="none"
            stroke={s.color}
            strokeWidth="30"
            strokeDasharray={`${frac * C} ${C}`}
            strokeDashoffset={-offset * C}
            className="transition-opacity hover:opacity-75"
          >
            <title>{`${s.label}: ${(frac * 100).toFixed(1)}%`}</title>
          </circle>
        )
        offset += frac
        return seg
      })}
    </svg>
  )
}

export default function Overview() {
  const { isConnected } = useWaaP()
  const [status, setStatus] = useState<any>(null)
  const [chains, setChains] = useState<ChainInfo[]>([])
  const [pieChain, setPieChain] = useState<number | null>(null)
  const [privacy, setPrivacy] = useState(false)
  const [copied, setCopied] = useState('')

  useEffect(() => {
    setPrivacy(localStorage.getItem('autopilot.privacy') === '1')
  }, [])
  const togglePrivacy = () => {
    setPrivacy((p) => {
      localStorage.setItem('autopilot.privacy', p ? '0' : '1')
      return !p
    })
  }
  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(label)
      setTimeout(() => setCopied(''), 1500)
    } catch {}
  }
  const maskAddr = (a?: string | null) => (!a ? a : privacy ? `${a.slice(0, 4)}••••••••${a.slice(-2)}` : a)
  const maskNum = (s: string) => (privacy ? '•••••' : s)

  const load = () => fetch('/api/status').then((r) => r.json()).then(setStatus).catch(() => {})
  useEffect(() => {
    fetch('/api/config').then((r) => r.json()).then((c) => setChains(c.chains)).catch(() => {})
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [])

  const DISMISSABLE = ['error', 'denied', 'timeout', 'skipped', 'dry_run']
  const dismiss = async (id: string) => {
    await fetch(`/api/actions/${id}`, { method: 'DELETE' })
    load()
  }

  const chainOf = (id: number | string) => chains.find((c) => c.chainId === Number(id))

  // default the pie to the first chain that has any non-zero balance
  const portfolio: Record<string, Record<string, { amount: string; usd: number }>> = status?.portfolio ?? {}
  useEffect(() => {
    if (pieChain != null || chains.length === 0) return
    const withFunds = Object.entries(portfolio).find(([, toks]) =>
      Object.values(toks).some((t) => parseFloat(t.amount) > 0)
    )
    setPieChain(withFunds ? Number(withFunds[0]) : chains[0].chainId)
  }, [portfolio, chains, pieChain])

  const pieData = useMemo(() => {
    const toks = portfolio[String(pieChain)] ?? {}
    const nonZero = Object.entries(toks).filter(([, t]) => parseFloat(t.amount) > 0)
    const allUsdZero = nonZero.every(([, t]) => t.usd === 0)
    return nonZero.map(([sym, t], i) => ({
      label: sym,
      amount: parseFloat(t.amount),
      usd: t.usd,
      value: allUsdZero ? parseFloat(t.amount) : t.usd,
      color: PIE_COLORS[i % PIE_COLORS.length],
    }))
  }, [portfolio, pieChain])
  const pieTotalUsd = pieData.reduce((s, x) => s + x.usd, 0)

  if (!isConnected) {
    return (
      <div className="card text-center py-16">
        <h1 className="text-2xl font-bold mb-2">DeFi Autopilot</h1>
        <p className="text-zinc-400">Log in with WaaP (top right) to manage your agent.</p>
      </div>
    )
  }

  const workerAlive = status?.lastTickAt && Date.now() - new Date(status.lastTickAt).getTime() < 120_000

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="card">
          <div className="flex items-center justify-between">
            <h2 className="label">Agent wallet (EVM)</h2>
            <button
              className="text-base leading-none text-zinc-400 hover:text-zinc-200"
              onClick={togglePrivacy}
              title={privacy ? 'Show addresses & balances' : 'Hide addresses & balances'}
            >
              {privacy ? '🙈' : '👁'}
            </button>
          </div>
          <p className="break-all font-mono text-sm">
            {maskAddr(status?.addresses?.evm) ?? 'worker not synced yet'}
            {status?.addresses?.evm && (
              <button
                className="ml-2 rounded border border-zinc-700 px-1.5 py-0.5 text-xs text-zinc-300 hover:bg-zinc-800"
                onClick={() => copy('evm', status.addresses.evm)}
                title="Copy full address"
              >
                {copied === 'evm' ? '✓ copied' : '⧉ copy'}
              </button>
            )}
          </p>
          {status?.addresses?.sui && (
            <>
              <h2 className="label mt-3">Sui</h2>
              <p className="break-all font-mono text-xs text-zinc-400">
                {maskAddr(status.addresses.sui)}
                <button
                  className="ml-2 rounded border border-zinc-700 px-1.5 py-0.5 text-xs text-zinc-300 hover:bg-zinc-800"
                  onClick={() => copy('sui', status.addresses.sui)}
                  title="Copy full address"
                >
                  {copied === 'sui' ? '✓ copied' : '⧉ copy'}
                </button>
              </p>
            </>
          )}
        </div>
        <div className="card">
          <h2 className="label">Native balances</h2>
          <div className="max-h-36 overflow-y-auto pr-1">
            {Object.entries(status?.balances ?? {}).length === 0 && <p className="text-sm text-zinc-500">—</p>}
            {Object.entries(status?.balances ?? {}).map(([chainId, bal]) => (
              <p key={chainId} className="text-sm">
                <span className="text-zinc-400">{chainTag(chainOf(chainId)) || chainId}:</span>{' '}
                <span className="font-mono">{maskNum(Number(bal as string).toFixed(5))} {chainOf(chainId)?.nativeSymbol ?? 'ETH'}</span>
              </p>
            ))}
          </div>
        </div>
        <div className="card">
          <h2 className="label">Worker</h2>
          <p className="text-sm">
            <span className={`badge ${workerAlive ? 'bg-emerald-900 text-emerald-300' : 'bg-red-900 text-red-300'}`}>
              {workerAlive ? 'running' : 'offline'}
            </span>{' '}
            <span className={`badge ml-1 ${status?.dryRun ? 'bg-sky-900 text-sky-300' : 'bg-amber-900 text-amber-300'}`}>
              {status?.dryRun ? 'DRY RUN' : 'LIVE'}
            </span>
          </p>
          {status?.lastTickAt && (
            <p className="mt-2 text-xs text-zinc-500">last tick {new Date(status.lastTickAt).toLocaleTimeString()}</p>
          )}
        </div>
      </div>

      <div className="card">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Portfolio</h2>
          <select className="input max-w-xs" value={pieChain ?? ''} onChange={(e) => setPieChain(Number(e.target.value))}>
            {chains.map((c) => <option key={c.chainId} value={c.chainId}>{chainTag(c)}</option>)}
          </select>
        </div>
        {pieData.length === 0 ? (
          <p className="text-sm text-zinc-500">
            No balances on {chainOf(pieChain ?? 0)?.name ?? 'this network'} (or the worker hasn&apos;t synced yet — it refreshes every ~5 min).
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-6">
            <Donut slices={pieData} />
            <div className="space-y-1">
              {pieData.map((s) => (
                <p key={s.label} className="flex items-center gap-2 text-sm">
                  <span className="inline-block h-3 w-3 rounded-sm" style={{ background: s.color }} />
                  <span className="w-14 font-semibold">{s.label}</span>
                  <span className="font-mono text-zinc-300">{maskNum(s.amount.toLocaleString(undefined, { maximumFractionDigits: 6 }))}</span>
                  {s.usd > 0 && <span className="text-xs text-zinc-500">({maskNum(`$${s.usd.toFixed(2)}`)})</span>}
                </p>
              ))}
              {pieTotalUsd > 0 && (
                <p className="pt-1 text-xs text-zinc-400">Total: <span className="font-semibold text-zinc-200">{maskNum(`$${pieTotalUsd.toFixed(2)}`)}</span></p>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="mb-3 text-sm font-semibold">Recent activity <span className="font-normal text-zinc-500">({status?.actions?.length ?? 0} shown, scroll for older)</span></h2>
        {(!status?.actions || status.actions.length === 0) && (
          <p className="text-sm text-zinc-500">No actions yet. Create a rule to get started.</p>
        )}
        <div className="max-h-96 space-y-2 overflow-y-auto pr-2">
          {status?.actions?.map((a: any) => {
            const explorer = chainOf(a.chainId)?.explorerTx
            return (
              <div key={a.id} className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-2 text-sm">
                <div className="min-w-0 flex-1">
                  <span className={`badge mr-2 ${STATUS_COLORS[a.status] ?? 'bg-zinc-800 text-zinc-300'}`}>{a.status}</span>
                  {a.summary}
                  {a.txHash && (
                    explorer ? (
                      <a
                        href={`${explorer}${a.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 font-mono text-xs text-emerald-400 underline decoration-dotted hover:text-emerald-300"
                        title="Open in block explorer"
                      >
                        {a.txHash.slice(0, 14)}… ↗
                      </a>
                    ) : (
                      <span className="ml-2 font-mono text-xs text-emerald-400">{a.txHash.slice(0, 14)}…</span>
                    )
                  )}
                  {a.error && (
                    <p className="mt-1 break-all text-xs text-red-400" title={a.error}>
                      {a.error.length > 220 ? a.error.slice(0, 220) + ' …' : a.error}
                    </p>
                  )}
                </div>
                <span className="flex shrink-0 items-center gap-2 text-xs text-zinc-500">
                  {new Date(a.createdAt).toLocaleString()}
                  {DISMISSABLE.includes(a.status) && (
                    <button
                      className="rounded border border-zinc-700 px-1.5 py-0.5 text-zinc-400 hover:border-red-800 hover:text-red-400"
                      title="Dismiss this entry"
                      onClick={() => dismiss(a.id)}
                    >
                      ✕
                    </button>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
