'use client'

import { useEffect, useState } from 'react'
import Reveal from '@/components/Reveal'

export default function SettingsPage() {
  const [data, setData] = useState<any>(null)
  const [limit, setLimit] = useState('')
  const [msg, setMsg] = useState('')

  const load = () => fetch('/api/settings').then((r) => r.json()).then(setData).catch(() => {})
  useEffect(() => {
    load()
    const t = setInterval(load, 15_000)
    return () => clearInterval(t)
  }, [])

  const submitLimit = async () => {
    setMsg('')
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dailyLimit: limit }),
    })
    if (res.ok) {
      setMsg('Queued — the worker will apply it via `waap-cli policy set` (may require a Telegram approval).')
      load()
    } else {
      setMsg((await res.json()).error ?? 'failed')
    }
  }

  return (
    <div className="space-y-6">
      <Reveal className="card">
        <h2 className="mb-3 font-serif-display text-2xl tracking-tight text-white">
          WaaP <span className="italic text-white/50">policy</span> <span className="text-sm text-white/40">(synced by worker)</span>
        </h2>
        {data?.policy ? (
          <pre className="overflow-auto rounded bg-white/5 p-3 text-xs text-white/70">{JSON.stringify(data.policy, null, 2)}</pre>
        ) : (
          <p className="text-sm text-white/40">Not synced yet — start the worker (`npm run worker`).</p>
        )}
        <h2 className="mb-3 mt-4 font-serif-display text-xl tracking-tight text-white">2FA status</h2>
        {data?.tfa ? (
          <pre className="overflow-auto rounded bg-white/5 p-3 text-xs text-white/70">{JSON.stringify(data.tfa, null, 2)}</pre>
        ) : (
          <p className="text-sm text-white/40">Not synced yet.</p>
        )}
      </Reveal>

      <Reveal delay={0.15} className="card">
        <h2 className="mb-3 font-serif-display text-2xl tracking-tight text-white">
          Daily <span className="italic text-white/50">spend limit</span>
        </h2>
        <div className="flex max-w-sm gap-3">
          <input className="input" type="number" min={0} max={10000} placeholder="USD (0–10000)" value={limit} onChange={(e) => setLimit(e.target.value)} />
          <button className="btn shrink-0" onClick={submitLimit}>Queue change</button>
        </div>
        {data?.pendingDailyLimit && (
          <p className="mt-2 text-xs text-purple-200/70">Pending: ${data.pendingDailyLimit} (worker will apply on next sync)</p>
        )}
        {msg && <p className="mt-2 text-sm text-white/60">{msg}</p>}
      </Reveal>

      <Reveal delay={0.3} className="card">
        <h2 className="mb-2 font-serif-display text-2xl tracking-tight text-white">
          Dry <span className="italic text-white/50">run</span>
        </h2>
        <p className="text-sm">
          Currently: <span className={`badge ${data?.dryRun ? 'bg-purple-400/10 text-purple-200/70' : 'bg-purple-400/10 text-purple-200/70'}`}>{data?.dryRun ? 'DRY RUN' : 'LIVE'}</span>
        </p>
        <p className="mt-2 text-xs text-white/40">
          Dry run is controlled by <code className="text-white/70">DRY_RUN</code> in the root <code className="text-white/70">.env</code> (deliberately not toggleable
          from the browser). Set <code className="text-white/70">DRY_RUN=false</code> and restart the worker to go live.
        </p>
      </Reveal>
    </div>
  )
}
