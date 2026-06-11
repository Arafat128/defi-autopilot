'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import Reveal from '@/components/Reveal'
import Toast from '@/components/Toast'
import GlassSelect from '@/components/GlassSelect'

interface ChainInfo { chainId: number; name: string; testnet: boolean; family: string; nativeSymbol: string; explorerTx: string | null }

const WEEKDAYS = [
  { v: '1', label: 'Monday' }, { v: '2', label: 'Tuesday' }, { v: '3', label: 'Wednesday' },
  { v: '4', label: 'Thursday' }, { v: '5', label: 'Friday' }, { v: '6', label: 'Saturday' }, { v: '0', label: 'Sunday' },
]

function chainLabel(c: ChainInfo): string {
  const suffix = c.family === 'sui' ? ' · send only' : ''
  return c.testnet ? `🧪 ${c.name} · testnet${suffix}` : `🔴 ${c.name} · MAINNET${suffix}`
}

// ----- friendly schedule builder: dropdowns in, cron out -----
interface Sched { freq: string; time: string; everyMin: string; everyHr: string; weekday: string; dom: string; custom: string }
const defaultSched: Sched = { freq: 'daily', time: '09:00', everyMin: '30', everyHr: '6', weekday: '1', dom: '1', custom: '0 9 * * *' }

function buildCron(s: Sched): string {
  const [h, m] = (s.time || '09:00').split(':').map((x) => String(parseInt(x, 10)))
  switch (s.freq) {
    case 'minutes': return `*/${parseInt(s.everyMin, 10) || 30} * * * *`
    case 'hours': {
      // anchor to NOW: "every 6 hours" means 6h from creation, not at
      // clock-hours divisible by 6 (which is what cron's */6 would do)
      const step = Math.min(Math.max(parseInt(s.everyHr, 10) || 6, 1), 23)
      const start = new Date()
      const hours: number[] = []
      for (let hr = start.getHours(); !hours.includes(hr); hr = (hr + step) % 24) hours.push(hr)
      return `${start.getMinutes()} ${hours.sort((a, b) => a - b).join(',')} * * *`
    }
    case 'daily': return `${m} ${h} * * *`
    case 'weekly': return `${m} ${h} * * ${s.weekday}`
    case 'monthly': return `${m} ${h} ${parseInt(s.dom, 10) || 1} * *`
    default: return s.custom
  }
}

function describeCron(cron: string): string {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return 'invalid schedule'
  const [min, hour, dom, , dow] = parts
  const t = (h: string, mn: string) => `${h.padStart(2, '0')}:${mn.padStart(2, '0')}`
  if (min.startsWith('*/') && hour === '*') return `every ${min.slice(2)} minutes`
  if (hour.startsWith('*/')) return `every ${hour.slice(2)} hours (at clock hours: 00, ${hour.slice(2)}, …)`
  if (hour.includes(',')) {
    const hrs = hour.split(',').map(Number).sort((a, b) => a - b)
    const gap = hrs.length > 1 ? hrs[1] - hrs[0] : 24
    return `every ${gap} hours (at ${hrs.map((hh) => t(String(hh), min)).join(', ')})`
  }
  if (dom === '*' && dow === '*') return `every day at ${t(hour, min)}`
  if (dow !== '*') return `every ${WEEKDAYS.find((w) => w.v === dow)?.label ?? `weekday ${dow}`} at ${t(hour, min)}`
  if (dom !== '*') return `on day ${dom} of every month at ${t(hour, min)}`
  return `cron: ${cron}`
}

const emptyForm = {
  type: 'limit_order',
  action: 'swap',
  chainId: 11155111,
  toChainId: 8453,
  tokenIn: 'ETH',
  tokenOut: 'USDC',
  tokenOutCustom: '',
  amount: '0.001',
  toAddress: '',
  priceTokenId: 'ethereum',
  targetPrice: '',
  direction: 'above',
}

interface TokenInfo { symbol: string; coingeckoId: string }

export default function RulesPage() {
  const [chains, setChains] = useState<ChainInfo[]>([])
  const [tokensCfg, setTokensCfg] = useState<Record<string, TokenInfo[]>>({})
  // symbol-only view of the same config, used by the dropdowns/effects
  const tokens = useMemo(
    () => Object.fromEntries(Object.entries(tokensCfg).map(([k, v]) => [k, v.map((t) => t.symbol)])) as Record<string, string[]>,
    [tokensCfg]
  )
  const [rules, setRules] = useState<any[]>([])
  const [form, setForm] = useState<any>(emptyForm)
  const [sched, setSched] = useState<Sched>(defaultSched)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const [glow, setGlow] = useState(false)

  const load = () => fetch('/api/rules').then((r) => r.json()).then(setRules).catch(() => {})
  useEffect(() => {
    fetch('/api/config').then((r) => r.json()).then((c) => { setChains(c.chains); setTokensCfg(c.tokens) }).catch(() => {})
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [])

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }))
  const setS = (k: keyof Sched, v: string) => setSched((s) => ({ ...s, [k]: v }))

  const cron = useMemo(() => buildCron(sched), [sched])
  const chainTokens = tokens[String(form.chainId)] ?? ['ETH', 'WETH', 'USDC']
  // token OUT comes from the DESTINATION network when bridging
  const outChainId = form.action === 'bridge' ? form.toChainId : form.chainId
  const outTokens = tokens[String(outChainId)] ?? chainTokens
  const selectedChain = chains.find((c) => c.chainId === form.chainId)
  const isMainnet = selectedChain ? !selectedChain.testnet : false
  const isSui = selectedChain?.family === 'sui'
  const nativeSymbol = selectedChain?.nativeSymbol ?? 'ETH'

  // Limit orders watch the price of one of the tokens in the pair being traded
  // (token in / token out) — not an unrelated static list.
  const watchOptions = useMemo(() => {
    const opts: { symbol: string; id: string }[] = []
    const add = (sym: string | undefined, chainKey: string) => {
      if (!sym || sym === '__custom' || sym.startsWith('0x')) return
      const t = tokensCfg[chainKey]?.find((x) => x.symbol === sym)
      if (t && !opts.some((o) => o.id === t.coingeckoId)) opts.push({ symbol: t.symbol, id: t.coingeckoId })
    }
    if (form.action === 'send') add(nativeSymbol, String(form.chainId))
    else {
      add(form.tokenIn, String(form.chainId))
      add(form.tokenOut, String(outChainId))
    }
    return opts.length > 0 ? opts : [{ symbol: 'ETH', id: 'ethereum' }]
  }, [tokensCfg, form.action, form.tokenIn, form.tokenOut, form.chainId, outChainId, nativeSymbol])

  // keep the watched token in sync with the pair
  useEffect(() => {
    if (form.type !== 'limit_order') return
    if (!watchOptions.some((o) => o.id === form.priceTokenId)) {
      set('priceTokenId', watchOptions[0].id)
    }
  }, [watchOptions, form.type, form.priceTokenId])

  // Sui supports send only — force the action when a Sui chain is picked
  useEffect(() => {
    if (isSui && form.action !== 'send') set('action', 'send')
  }, [isSui, form.action])

  // When networks change, snap token selections to tokens that actually exist
  // there (otherwise the form silently keeps stale values). Token OUT follows
  // the destination network for bridges; "__custom" (pasted address) is kept.
  useEffect(() => {
    const inList = tokens[String(form.chainId)]
    const outList = tokens[String(form.action === 'bridge' ? form.toChainId : form.chainId)]
    if (!inList || inList.length === 0) return
    setForm((f: any) => {
      const next = { ...f }
      if (!inList.includes(f.tokenIn)) next.tokenIn = inList[0]
      const sameChain = f.action !== 'bridge'
      if (outList && f.tokenOut !== '__custom') {
        const conflict = sameChain && next.tokenIn === f.tokenOut
        if (!outList.includes(f.tokenOut) || conflict) {
          next.tokenOut =
            outList.find((t: string) => (!sameChain || t !== next.tokenIn) && (t === 'USDC' || t === 'USDT')) ??
            outList.find((t: string) => !sameChain || t !== next.tokenIn) ?? outList[0]
        }
      }
      return next
    })
  }, [form.chainId, form.toChainId, form.action, tokens])

  const submit = async () => {
    setBusy(true)
    setError('')
    const res = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...form,
        // send rules don't need swap tokens; keep the audit data clean
        tokenIn: form.action === 'send' ? nativeSymbol : form.tokenIn,
        tokenOut: form.action === 'send' ? null : form.tokenOut === '__custom' ? form.tokenOutCustom : form.tokenOut,
        targetPrice: form.targetPrice ? Number(form.targetPrice) : null,
        cron: form.type === 'scheduled' ? cron : null,
      }),
    })
    setBusy(false)
    if (!res.ok) {
      setError((await res.json()).error ?? 'failed')
      return
    }
    setForm(emptyForm)
    setSched(defaultSched)
    load()
    setToast(form.type === 'instant' ? 'Queued — the agent picks it up within 30s' : 'Schedule created')
    setGlow(true)
    setTimeout(() => setToast(''), 3500)
    setTimeout(() => setGlow(false), 3500)
  }

  const patch = async (id: string, status: string) => {
    await fetch(`/api/rules/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) })
    load()
  }
  const remove = async (id: string) => {
    await fetch(`/api/rules/${id}`, { method: 'DELETE' })
    load()
  }

  const chainName = (id: number) => {
    const c = chains.find((x) => x.chainId === id)
    return c ? `${c.name}${c.testnet ? '' : ' ⚠MAINNET'}` : `chain ${id}`
  }

  return (
    <div className="space-y-6">
      <Reveal className="card">
        <h2 className="mb-4 font-serif-display text-2xl tracking-tight text-white">
          Create <span className="italic text-white/50">rule</span>
        </h2>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div>
            <label className="label">Type</label>
            <GlassSelect
              value={form.type}
              onChange={(v) => set('type', v)}
              options={[
                { value: 'limit_order', label: 'Limit order (when price hits target)' },
                { value: 'scheduled', label: 'Scheduled (repeating)' },
                { value: 'instant', label: 'Instant (run once, now)' },
              ]}
            />
          </div>
          <div>
            <label className="label">Action</label>
            <GlassSelect
              value={form.action}
              onChange={(v) => set('action', v)}
              disabled={isSui}
              options={[
                ...(!isSui ? [{ value: 'swap', label: 'Swap' }, { value: 'bridge', label: 'Bridge' }] : []),
                { value: 'send', label: 'Send' },
              ]}
            />
            {isSui && <p className="mt-1 text-xs text-white/40">Sui supports send only</p>}
          </div>
          <div>
            <label className="label">Network</label>
            <GlassSelect
              value={String(form.chainId)}
              onChange={(v) => set('chainId', Number(v))}
              options={chains.map((c) => ({ value: String(c.chainId), label: chainLabel(c) }))}
            />
          </div>
          <div>
            <label className="label">Amount ({form.action === 'send' ? nativeSymbol : form.tokenIn})</label>
            <input className="input" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </div>

          {form.action !== 'send' && (
            <>
              <div>
                <label className="label">Token in</label>
                <GlassSelect
                  value={form.tokenIn}
                  onChange={(v) => set('tokenIn', v)}
                  options={chainTokens.map((t) => ({ value: t, label: t }))}
                />
              </div>
              <div>
                <label className="label">Token out {form.action === 'bridge' ? '(on destination)' : ''}</label>
                <GlassSelect
                  value={form.tokenOut}
                  onChange={(v) => set('tokenOut', v)}
                  options={[
                    ...outTokens.map((t) => ({ value: t, label: t })),
                    { value: '__custom', label: 'Custom contract address…' },
                  ]}
                />
              </div>
              {form.tokenOut === '__custom' && (
                <div className="col-span-2">
                  <label className="label">Token contract address {form.action === 'bridge' ? `(on ${chains.find((c) => c.chainId === outChainId)?.name ?? 'destination'})` : ''}</label>
                  <input className="input font-mono" placeholder="0x…" value={form.tokenOutCustom} onChange={(e) => set('tokenOutCustom', e.target.value.trim())} />
                  <p className="mt-1 text-xs text-purple-200/70">⚠ Double-check the address — anyone can deploy a token with any name. Routing goes through LI.FI.</p>
                </div>
              )}
            </>
          )}
          {form.action === 'bridge' && (
            <div>
              <label className="label">To network</label>
              <GlassSelect
                value={String(form.toChainId)}
                onChange={(v) => set('toChainId', Number(v))}
                options={chains
                  .filter((c) => c.chainId !== form.chainId && c.testnet === selectedChain?.testnet && c.family === 'evm')
                  .map((c) => ({ value: String(c.chainId), label: chainLabel(c) }))}
              />
            </div>
          )}
          {form.action === 'send' && (
            <div className="col-span-2">
              <label className="label">Recipient address</label>
              <input className="input" placeholder="0x…" value={form.toAddress} onChange={(e) => set('toAddress', e.target.value)} />
            </div>
          )}

          {form.type === 'limit_order' && (
            <>
              <div>
                <label className="label">Watch price of</label>
                <GlassSelect
                  value={form.priceTokenId}
                  onChange={(v) => set('priceTokenId', v)}
                  options={watchOptions.map((o) => ({ value: o.id, label: o.symbol }))}
                />
              </div>
              <div>
                <label className="label">Direction</label>
                <GlassSelect
                  value={form.direction}
                  onChange={(v) => set('direction', v)}
                  options={[
                    { value: 'above', label: 'crosses above' },
                    { value: 'below', label: 'crosses below' },
                  ]}
                />
              </div>
              <div>
                <label className="label">Target price (USD)</label>
                <input className="input" type="number" value={form.targetPrice} onChange={(e) => set('targetPrice', e.target.value)} />
              </div>
            </>
          )}

          {form.type === 'scheduled' && (
            <>
              <div>
                <label className="label">Repeat</label>
                <GlassSelect
                  value={sched.freq}
                  onChange={(v) => setS('freq', v)}
                  options={[
                    { value: 'minutes', label: 'Every X minutes' },
                    { value: 'hours', label: 'Every X hours' },
                    { value: 'daily', label: 'Daily at a time' },
                    { value: 'weekly', label: 'Weekly on a day' },
                    { value: 'monthly', label: 'Monthly on a date' },
                    { value: 'custom', label: 'Custom (cron)' },
                  ]}
                />
              </div>
              {sched.freq === 'minutes' && (
                <div>
                  <label className="label">Every how many minutes</label>
                  <input className="input" type="number" min={1} max={59} value={sched.everyMin} onChange={(e) => setS('everyMin', e.target.value)} />
                </div>
              )}
              {sched.freq === 'hours' && (
                <div>
                  <label className="label">Every how many hours</label>
                  <input className="input" type="number" min={1} max={23} value={sched.everyHr} onChange={(e) => setS('everyHr', e.target.value)} />
                </div>
              )}
              {['daily', 'weekly', 'monthly'].includes(sched.freq) && (
                <div>
                  <label className="label">At time</label>
                  <input className="input" type="time" value={sched.time} onChange={(e) => setS('time', e.target.value)} />
                </div>
              )}
              {sched.freq === 'weekly' && (
                <div>
                  <label className="label">On day</label>
                  <GlassSelect
                    value={sched.weekday}
                    onChange={(v) => setS('weekday', v)}
                    options={WEEKDAYS.map((w) => ({ value: w.v, label: w.label }))}
                  />
                </div>
              )}
              {sched.freq === 'monthly' && (
                <div>
                  <label className="label">Day of month (1–28)</label>
                  <input className="input" type="number" min={1} max={28} value={sched.dom} onChange={(e) => setS('dom', e.target.value)} />
                </div>
              )}
              {sched.freq === 'custom' && (
                <div className="col-span-2">
                  <label className="label">Cron expression (advanced)</label>
                  <input className="input" value={sched.custom} onChange={(e) => setS('custom', e.target.value)} />
                </div>
              )}
              <div className="col-span-2 md:col-span-4">
                <p className="text-xs text-purple-200/80 link-glow">⏰ Runs {describeCron(cron)} <span className="text-white/40">(cron: {cron}, your PC&apos;s local time)</span></p>
              </div>
            </>
          )}
        </div>

        {isMainnet && (
          <p className="mt-3 rounded-lg border border-rose-300/20 bg-rose-500/10 px-3 py-2 text-sm text-rose-300/80">
            ⚠ MAINNET selected — this will use REAL funds when DRY RUN is off.
          </p>
        )}
        {error && <p className="mt-3 text-sm text-rose-300/80">{error}</p>}
        <div className="mt-5 flex items-center gap-3">
          <button className="btn-circle" onClick={submit} disabled={busy} aria-label="Submit rule">
            <ArrowRight size={18} />
          </button>
          <span className="text-xs uppercase tracking-widest text-white/50">
            {busy ? 'Saving…' : form.type === 'instant' ? 'Queue now' : 'Create rule'}
          </span>
        </div>
      </Reveal>

      <Reveal delay={0.15} className={`card ${glow ? 'glow-pulse' : ''}`}>
        <h2 className="mb-3 font-serif-display text-2xl tracking-tight text-white">
          Active <span className="italic text-white/50">schedules</span>
        </h2>
        {rules.length === 0 && <p className="text-sm text-white/40">No rules yet.</p>}
        <div className="space-y-2">
          {rules.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 border-b border-white/10 pb-2 text-sm">
              <div className="min-w-0 flex-1">
                <span className="badge mr-2 bg-white/10 text-white/70">{r.type.replace('_', ' ')}</span>
                <span className={`badge mr-2 ${r.status === 'active' ? 'bg-emerald-400/10 text-emerald-300/80' : r.status === 'error' ? 'bg-rose-400/10 text-rose-300/80' : 'bg-white/10 text-white/60'}`}>{r.status}</span>
                <span className={`badge mr-2 ${chains.find((c) => c.chainId === r.chainId)?.testnet === false ? 'bg-rose-400/10 text-rose-300/80' : 'bg-purple-400/10 text-purple-200/70'}`}>{chainName(r.chainId)}</span>
                {r.action} {r.amount} {r.action === 'send' ? (r.tokenIn ?? chains.find((c) => c.chainId === r.chainId)?.nativeSymbol ?? 'ETH') : r.tokenIn}
                {r.action !== 'send' && r.tokenOut ? ` → ${r.tokenOut}` : ''}
                {r.action === 'bridge' && r.toChainId ? ` → ${chainName(r.toChainId)}` : ''}
                {r.toAddress ? ` → ${r.toAddress.slice(0, 8)}…` : ''}
                {r.type === 'limit_order' && ` when ${r.priceTokenId} ${r.direction} $${r.targetPrice}`}
                {r.type === 'scheduled' && r.cron && ` — ${describeCron(r.cron)}`}
                {r.lastError && (
                  <p className="mt-1 break-all text-xs text-rose-300/80" title={r.lastError}>
                    {r.lastError.length > 220 ? r.lastError.slice(0, 220) + ' …' : r.lastError}
                  </p>
                )}
                {r.failCount > 0 && r.status === 'active' && (
                  <p className="mt-0.5 text-xs text-purple-200/70">⚠ {r.failCount} consecutive failure{r.failCount > 1 ? 's' : ''} — auto-pauses at 5</p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                {r.status === 'active' && <button className="btn-secondary" onClick={() => patch(r.id, 'paused')}>Pause</button>}
                {r.status === 'paused' && <button className="btn-secondary" onClick={() => patch(r.id, 'active')}>Resume</button>}
                <button className="btn-danger" onClick={() => remove(r.id)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      </Reveal>
      <Toast message={toast} />
    </div>
  )
}
