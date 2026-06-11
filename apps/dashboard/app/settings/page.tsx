'use client'

import { useEffect, useState } from 'react'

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
      <div className="card">
        <h2 className="mb-3 text-sm font-semibold">WaaP policy (synced by worker)</h2>
        {data?.policy ? (
          <pre className="overflow-auto rounded bg-zinc-950 p-3 text-xs text-zinc-300">{JSON.stringify(data.policy, null, 2)}</pre>
        ) : (
          <p className="text-sm text-zinc-500">Not synced yet — start the worker (`npm run worker`).</p>
        )}
        <h2 className="mb-3 mt-4 text-sm font-semibold">2FA status</h2>
        {data?.tfa ? (
          <pre className="overflow-auto rounded bg-zinc-950 p-3 text-xs text-zinc-300">{JSON.stringify(data.tfa, null, 2)}</pre>
        ) : (
          <p className="text-sm text-zinc-500">Not synced yet.</p>
        )}
      </div>

      <div className="card">
        <h2 className="mb-3 text-sm font-semibold">Daily spend limit</h2>
        <div className="flex max-w-sm gap-3">
          <input className="input" type="number" min={0} max={10000} placeholder="USD (0–10000)" value={limit} onChange={(e) => setLimit(e.target.value)} />
          <button className="btn shrink-0" onClick={submitLimit}>Queue change</button>
        </div>
        {data?.pendingDailyLimit && (
          <p className="mt-2 text-xs text-amber-300">Pending: ${data.pendingDailyLimit} (worker will apply on next sync)</p>
        )}
        {msg && <p className="mt-2 text-sm text-zinc-400">{msg}</p>}
      </div>

      <div className="card">
        <h2 className="mb-2 text-sm font-semibold">Dry run</h2>
        <p className="text-sm">
          Currently: <span className={`badge ${data?.dryRun ? 'bg-sky-900 text-sky-300' : 'bg-amber-900 text-amber-300'}`}>{data?.dryRun ? 'DRY RUN' : 'LIVE'}</span>
        </p>
        <p className="mt-2 text-xs text-zinc-500">
          Dry run is controlled by <code className="text-zinc-300">DRY_RUN</code> in the root <code className="text-zinc-300">.env</code> (deliberately not toggleable
          from the browser). Set <code className="text-zinc-300">DRY_RUN=false</code> and restart the worker to go live.
        </p>
      </div>
    </div>
  )
}
