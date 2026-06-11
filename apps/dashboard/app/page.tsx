'use client'

import { useEffect, useMemo, useState } from 'react'
import { useWaaP } from '@/waap.context'
import Reveal from '@/components/Reveal'
import CountUp from '@/components/CountUp'
import GlassSelect from '@/components/GlassSelect'

interface ChainInfo { chainId: number; name: string; testnet: boolean; family: string; nativeSymbol: string; explorerTx: string | null }

const STATUS_COLORS: Record<string, string> = {
  executed: 'bg-emerald-400/10 text-emerald-300/80',
  dry_run: 'bg-purple-400/10 text-purple-200/70',
  awaiting_approval: 'bg-purple-400/10 text-purple-200/70',
  executing: 'bg-purple-400/10 text-purple-200/70',
  pending: 'bg-white/10 text-white/70',
  denied: 'bg-rose-400/10 text-rose-300/80',
  timeout: 'bg-rose-400/10 text-rose-300/80',
  error: 'bg-rose-400/10 text-rose-300/80',
  skipped: 'bg-white/10 text-white/60',
}

const PIE_COLORS = ['#34d399', '#38bdf8', '#fbbf24', '#a78bfa', '#fb7185', '#a3e635', '#f472b6', '#22d3ee']

// coingecko id → display symbol (for limit-order "watching" pills)
const ID_SYMBOLS: Record<string, string> = {
  ethereum: 'ETH', 'usd-coin': 'USDC', weth: 'WETH', tether: 'USDT',
  sui: 'SUI', binancecoin: 'BNB', 'polygon-ecosystem-token': 'POL',
}

function formatEta(ms: number): string {
  if (ms <= 0) return 'any moment'
  const d = Math.floor(ms / 86_400_000)
  const h = Math.floor((ms % 86_400_000) / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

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

  const [rules, setRules] = useState<any[]>([])
  const [now, setNow] = useState(Date.now())

  const load = () => {
    fetch('/api/status').then((r) => r.json()).then(setStatus).catch(() => {})
    fetch('/api/rules').then((r) => r.json()).then((d) => Array.isArray(d) && setRules(d)).catch(() => {})
  }
  useEffect(() => {
    fetch('/api/config').then((r) => r.json()).then((c) => setChains(c.chains)).catch(() => {})
    load()
    const t = setInterval(load, 10_000)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => { clearInterval(t); clearInterval(tick) }
  }, [])

  // soonest upcoming scheduled rule → hero countdown
  const nextRule = useMemo(() => {
    const upcoming = rules
      .filter((r) => r.status === 'active' && r.type === 'scheduled' && r.nextRunAt)
      .sort((a, b) => new Date(a.nextRunAt).getTime() - new Date(b.nextRunAt).getTime())
    return upcoming[0] ?? null
  }, [rules])
  // anything the agent is actively working on (limit orders watching prices,
  // scheduled rules awaiting their first tick, instants queued, executing now)
  const liveRules = useMemo(
    () => rules.filter((r) => r.status === 'active' || r.status === 'executing').length,
    [rules]
  )
  const countdown = useMemo(
    () => (nextRule ? formatEta(new Date(nextRule.nextRunAt).getTime() - now) : null),
    [nextRule, now]
  )

  // queue strip: every other live rule as a quiet glass pill under the hero
  const queue = useMemo(() => {
    const items: { key: string; text: string; sort: number }[] = []
    for (const r of rules) {
      if (!(r.status === 'active' || r.status === 'executing')) continue
      if (nextRule && r.id === nextRule.id) continue
      const token = r.tokenIn ?? chains.find((c) => c.chainId === r.chainId)?.nativeSymbol ?? ''
      const base = `${r.action} ${r.amount} ${token}${r.tokenOut ? ` → ${r.tokenOut}` : ''}`
      if (r.type === 'limit_order') {
        items.push({ key: r.id, sort: 2, text: `watching: ${ID_SYMBOLS[r.priceTokenId] ?? r.priceTokenId} ${r.direction} $${r.targetPrice} → ${base}` })
      } else if (r.type === 'instant' || r.status === 'executing') {
        items.push({ key: r.id, sort: 0, text: `executing momentarily: ${base}` })
      } else if (r.nextRunAt) {
        const ms = new Date(r.nextRunAt).getTime() - now
        items.push({ key: r.id, sort: 1 + ms / 1e12, text: `then: ${base} · ${formatEta(ms)}` })
      } else {
        items.push({ key: r.id, sort: 3, text: `scheduled: ${base} · awaiting first tick` })
      }
    }
    return items.sort((a, b) => a.sort - b.sort)
  }, [rules, nextRule, now, chains])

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

  const workerAlive = status?.lastTickAt && Date.now() - new Date(status.lastTickAt).getTime() < 120_000

  return (
    <div className="space-y-6">
      {!isConnected && (
        <Reveal>
          <p className="glass-pill px-5 py-2.5 text-center text-xs uppercase tracking-widest text-white/50">
            browser wallet not connected — only needed on the <a href="/privileges" className="text-purple-200/70 link-glow underline decoration-dotted">privileges</a> page
          </p>
        </Reveal>
      )}
      <Reveal y={50}>
        <section className="px-2 py-10 text-center md:py-14">
          {nextRule && countdown ? (
            <>
              <h1 className="font-serif-display text-5xl tracking-tight md:text-6xl">
                Next {nextRule.action === 'send' ? 'payment' : nextRule.action}{' '}
                <span className="italic text-white/50">in</span>{' '}
                <span className="text-purple-200/90 link-glow tabular-nums">{countdown}</span>
              </h1>
              <p className="mt-4 text-sm uppercase tracking-widest text-white/50">
                {nextRule.action} {nextRule.amount} {nextRule.tokenIn ?? chainOf(nextRule.chainId)?.nativeSymbol ?? ''}
                {nextRule.tokenOut ? ` → ${nextRule.tokenOut}` : ''}
                {nextRule.toAddress ? ` → ${nextRule.toAddress.slice(0, 8)}…` : ''}
                <span className="text-white/30"> · {chainOf(nextRule.chainId)?.name}</span>
              </p>
            </>
          ) : liveRules > 0 ? (
            <>
              <h1 className="font-serif-display text-5xl tracking-tight md:text-6xl">
                {liveRules} rule{liveRules > 1 ? 's' : ''} <span className="italic text-purple-200/80 link-glow">live</span>
              </h1>
              <p className="mt-4 text-sm uppercase tracking-widest text-white/50">
                the agent checks every 30 seconds — details in the <a href="/rules" className="text-purple-200/80 link-glow underline decoration-dotted">rules tab</a>
              </p>
            </>
          ) : (
            <>
              <h1 className="font-serif-display text-5xl tracking-tight md:text-6xl">
                Nothing <span className="italic text-white/50">scheduled</span>
              </h1>
              <p className="mt-4 text-sm uppercase tracking-widest text-white/50">
                create a recurring rule and the agent takes it from there
              </p>
            </>
          )}
          {queue.length > 0 && (
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
              {queue.slice(0, 3).map((q) => (
                <span key={q.key} className="glass-pill px-3.5 py-1.5 text-xs text-white/60">
                  {q.text}
                </span>
              ))}
              {queue.length > 3 && (
                <a href="/rules" className="glass-pill px-3.5 py-1.5 text-xs text-purple-200/80 link-glow hover:bg-white/5">
                  +{queue.length - 3} more
                </a>
              )}
            </div>
          )}
        </section>
      </Reveal>

      <Reveal delay={0.15} className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="card">
          <div className="flex items-center justify-between">
            <h2 className="label">Agent wallet (EVM)</h2>
            <button
              className="text-base leading-none text-white/60 hover:text-white/80"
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
                className="ml-2 rounded border border-white/15 px-1.5 py-0.5 text-xs text-white/70 hover:bg-white/10"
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
              <p className="break-all font-mono text-xs text-white/60">
                {maskAddr(status.addresses.sui)}
                <button
                  className="ml-2 rounded border border-white/15 px-1.5 py-0.5 text-xs text-white/70 hover:bg-white/10"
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
            {Object.entries(status?.balances ?? {}).length === 0 && <p className="text-sm text-white/40">—</p>}
            {Object.entries(status?.balances ?? {}).map(([chainId, bal]) => (
              <p key={chainId} className="text-sm">
                <span className="text-white/60">{chainTag(chainOf(chainId)) || chainId}:</span>{' '}
                <span className="font-mono">{maskNum(Number(bal as string).toFixed(5))} {chainOf(chainId)?.nativeSymbol ?? 'ETH'}</span>
              </p>
            ))}
          </div>
        </div>
        <div className="card">
          <h2 className="label">Worker</h2>
          <p className="text-sm">
            <span className={`badge ${workerAlive ? 'bg-emerald-400/10 text-emerald-300/80' : 'bg-rose-400/10 text-rose-300/80'}`}>
              {workerAlive ? 'running' : 'offline'}
            </span>{' '}
            <span className={`badge ml-1 ${status?.dryRun ? 'bg-purple-400/10 text-purple-200/70' : 'bg-purple-400/10 text-purple-200/70'}`}>
              {status?.dryRun ? 'DRY RUN' : 'LIVE'}
            </span>
          </p>
          {status?.lastTickAt && (
            <p className="mt-2 text-xs text-white/40">last tick {new Date(status.lastTickAt).toLocaleTimeString()}</p>
          )}
        </div>
      </Reveal>

      <Reveal delay={0.3} className="card">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-serif-display text-xl tracking-tight text-white">Portfolio</h2>
          <GlassSelect
            className="w-64"
            menuAlign="right"
            value={String(pieChain ?? '')}
            onChange={(v) => setPieChain(Number(v))}
            options={chains.map((c) => ({ value: String(c.chainId), label: chainTag(c) }))}
          />
        </div>
        <div className="flex flex-wrap items-center gap-6">
          {/* always show the donut — an empty ring when the network has no funds,
              so the card never changes size while switching networks */}
          <Donut
            slices={
              pieData.length > 0
                ? pieData
                : [{ label: 'no funds', value: 1, color: 'rgba(255,255,255,0.08)' }]
            }
          />
          {pieData.length > 0 ? (
            <div className="space-y-1">
              {pieData.map((s) => (
                <p key={s.label} className="flex items-center gap-2 text-sm">
                  <span className="inline-block h-3 w-3 rounded-sm" style={{ background: s.color }} />
                  <span className="w-14 font-semibold">{s.label}</span>
                  <span className="font-mono text-white/70">{maskNum(s.amount.toLocaleString(undefined, { maximumFractionDigits: 6 }))}</span>
                  {s.usd > 0 && <span className="text-xs text-white/40">({maskNum(`$${s.usd.toFixed(2)}`)})</span>}
                </p>
              ))}
              {pieTotalUsd > 0 && (
                <p className="pt-1 text-xs text-white/60">
                  Total:{' '}
                  <span className="font-semibold text-white/80">
                    {privacy ? '•••••' : <CountUp value={pieTotalUsd} prefix="$" />}
                  </span>
                </p>
              )}
            </div>
          ) : (
            <div>
              <p className="text-sm text-white/60">No funds on {chainOf(pieChain ?? 0)?.name ?? 'this network'}.</p>
              <p className="mt-1 text-xs text-white/40">
                Send assets to the agent wallet, or wait for the next sync (~5 min).
              </p>
            </div>
          )}
        </div>
      </Reveal>

      <Reveal delay={0.45} className="card">
        <h2 className="mb-3 font-serif-display text-xl tracking-tight text-white">Recent activity <span className="font-normal text-white/40">({status?.actions?.length ?? 0} shown, scroll for older)</span></h2>
        {(!status?.actions || status.actions.length === 0) && (
          <p className="text-sm text-white/40">No actions yet. Create a rule to get started.</p>
        )}
        <div className="max-h-96 space-y-2 overflow-y-auto pr-2">
          {status?.actions?.map((a: any) => {
            const explorer = chainOf(a.chainId)?.explorerTx
            return (
              <div key={a.id} className="flex items-start justify-between gap-3 border-b border-white/10 pb-2 text-sm">
                <div className="min-w-0 flex-1">
                  <span className={`badge mr-2 ${STATUS_COLORS[a.status] ?? 'bg-white/10 text-white/70'}`}>{a.status}</span>
                  {a.summary}
                  {a.txHash && (
                    explorer ? (
                      <a
                        href={`${explorer}${a.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 font-mono text-xs text-purple-200/80 link-glow underline decoration-dotted hover:text-purple-100"
                        title="Open in block explorer"
                      >
                        {a.txHash.slice(0, 14)}… ↗
                      </a>
                    ) : (
                      <span className="ml-2 font-mono text-xs text-purple-200/80 link-glow">{a.txHash.slice(0, 14)}…</span>
                    )
                  )}
                  {a.error && (
                    <p className="mt-1 break-all text-xs text-rose-300/80" title={a.error}>
                      {a.error.length > 220 ? a.error.slice(0, 220) + ' …' : a.error}
                    </p>
                  )}
                </div>
                <span className="flex shrink-0 items-center gap-2 text-xs text-white/40">
                  {new Date(a.createdAt).toLocaleString()}
                  {DISMISSABLE.includes(a.status) && (
                    <button
                      className="rounded border border-white/15 px-1.5 py-0.5 text-white/60 hover:border-red-800 hover:text-rose-300/80"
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
      </Reveal>
    </div>
  )
}
