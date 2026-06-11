'use client'

import { useEffect, useState } from 'react'
import { useWaaP } from '@/waap.context'
import Reveal from '@/components/Reveal'
import GlassSelect from '@/components/GlassSelect'

interface ChainInfo { chainId: number; name: string; testnet: boolean; family: string }

export default function PrivilegesPage() {
  const { isConnected, isInitialized, initError, login, requestPermissionToken } = useWaaP()
  const [chains, setChains] = useState<ChainInfo[]>([])
  const [privileges, setPrivileges] = useState<any[]>([])
  const [form, setForm] = useState({
    chainId: 11155111,
    allowedAddresses: '',
    amountUsd: '25.00',
    expiryHours: '24',
  })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = () => fetch('/api/privileges').then((r) => r.json()).then(setPrivileges).catch(() => {})
  useEffect(() => {
    fetch('/api/config').then((r) => r.json()).then((c) => setChains(c.chains)).catch(() => {})
    load()
  }, [])

  const chainName = (id: number) => {
    const c = chains.find((x) => x.chainId === id)
    return c ? `${c.name} ${c.testnet ? '(testnet)' : '(MAINNET)'}` : `chain ${id}`
  }

  const mint = async () => {
    setBusy(true)
    setMsg('')
    try {
      const allowedAddresses = form.allowedAddresses
        .split(/[\s,]+/)
        .map((a) => a.trim())
        .filter(Boolean)
      const expirySeconds = Math.floor(Number(form.expiryHours) * 3600)
      // user approves the exact scope ONCE in the WaaP modal
      const result = await requestPermissionToken({
        allowedAddresses,
        chainId: Number(form.chainId),
        requestedAmountUsd: Number(form.amountUsd).toFixed(2),
        requestedExpirySeconds: expirySeconds,
      })
      if (!result?.success && !result?.token && !result?.permissionToken) {
        throw new Error(result?.error ?? 'Privilege request was not approved')
      }
      const token = result.token ?? result.permissionToken ?? result.encodedToken ?? result
      const res = await fetch('/api/privileges', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, chainId: form.chainId, allowedAddresses, amountUsd: form.amountUsd, expirySeconds }),
      })
      if (!res.ok) throw new Error((await res.json()).error)
      setMsg('Privilege created — the worker will use it for in-scope transactions (no Telegram prompt).')
      load()
    } catch (e: any) {
      setMsg(`Failed: ${e?.message ?? e}`)
    } finally {
      setBusy(false)
    }
  }

  const connect = async () => {
    setBusy(true)
    setMsg('Opening WaaP login…')
    try {
      const addr = await login()
      setMsg(addr ? `Wallet connected: ${addr.slice(0, 6)}…${addr.slice(-4)} ✓` : 'No account returned')
    } catch (e: any) {
      setMsg(`Connect failed: ${e?.message ?? e}`)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: string) => {
    await fetch(`/api/privileges/${id}`, { method: 'DELETE' })
    load()
  }

  return (
    <div className="space-y-6">
      <Reveal className="card">
        <h2 className="mb-1 font-serif-display text-2xl tracking-tight text-white">
          Mint a <span className="italic text-white/50">Privilege</span>
        </h2>
        <p className="mb-4 text-xs text-white/40">
          A scoped, time-bounded grant: in-scope agent transactions execute instantly with no 2FA prompt.
          It never overrides your wallet&apos;s daily spend cap. EVM only.
        </p>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div>
            <label className="label">Chain</label>
            <GlassSelect
              value={String(form.chainId)}
              onChange={(v) => setForm((f) => ({ ...f, chainId: Number(v) }))}
              options={chains.filter((c) => c.family === 'evm').map((c) => ({
                value: String(c.chainId),
                label: c.testnet ? `🧪 ${c.name} · testnet` : `🔴 ${c.name} · MAINNET`,
              }))}
            />
          </div>
          <div>
            <label className="label">Max total (USD)</label>
            <input className="input" value={form.amountUsd} onChange={(e) => setForm((f) => ({ ...f, amountUsd: e.target.value }))} />
          </div>
          <div>
            <label className="label">Expiry (hours)</label>
            <input className="input" value={form.expiryHours} onChange={(e) => setForm((f) => ({ ...f, expiryHours: e.target.value }))} />
          </div>
          <div className="col-span-2 md:col-span-4">
            <label className="label">Allowed addresses (comma/space separated; empty = ANY address — riskier)</label>
            <textarea className="input" rows={2} placeholder="0x… 0x…" value={form.allowedAddresses} onChange={(e) => setForm((f) => ({ ...f, allowedAddresses: e.target.value }))} />
          </div>
        </div>
        {msg && <p className="mt-3 text-sm text-purple-200/70">{msg}</p>}
        <button className="btn mt-4" onClick={isConnected ? mint : connect} disabled={busy || (!isConnected && !isInitialized)}>
          {!isInitialized && !isConnected
            ? initError ? 'Wallet SDK failed to load' : 'Loading wallet SDK…'
            : !isConnected
              ? busy ? 'Opening WaaP…' : 'Connect WaaP wallet to mint'
              : busy ? 'Waiting for approval…' : 'Request Privilege (WaaP modal)'}
        </button>
        {initError && (
          <p className="mt-2 text-xs text-rose-300/80">SDK init error: {initError} — try a hard refresh (Ctrl+Shift+R).</p>
        )}
        {!isConnected && !initError && (
          <p className="mt-2 text-xs text-white/40">
            Minting needs a one-time wallet approval in your browser — everything else on the dashboard works without it.
          </p>
        )}
      </Reveal>

      <Reveal delay={0.15} className="card">
        <h2 className="mb-3 font-serif-display text-2xl tracking-tight text-white">
          Active <span className="italic text-white/50">privileges</span>
        </h2>
        {privileges.length === 0 && <p className="text-sm text-white/40">None yet.</p>}
        <div className="space-y-2">
          {privileges.map((p) => {
            const expired = new Date(p.expiresAt) < new Date()
            const remaining = Math.max(0, parseFloat(p.amountUsd) - p.spentUsd)
            const dead = p.revoked || p.exhausted || expired
            return (
              <div key={p.id} className="flex items-center justify-between gap-3 border-b border-white/10 pb-2 text-sm">
                <div>
                  <span className={`badge mr-2 ${dead ? 'bg-white/10 text-white/40' : 'bg-emerald-400/10 text-emerald-300/80'}`}>
                    {p.revoked ? 'revoked' : p.exhausted ? 'exhausted' : expired ? 'expired' : 'active'}
                  </span>
                  {chainName(p.chainId)} · cap ${p.amountUsd} · remaining ~${remaining.toFixed(2)} · expires {new Date(p.expiresAt).toLocaleString()}
                  <p className="mt-1 font-mono text-xs text-white/40">
                    {JSON.parse(p.allowedAddresses).length === 0 ? 'any address' : JSON.parse(p.allowedAddresses).join(', ')}
                  </p>
                </div>
                {!p.revoked && <button className="btn-danger shrink-0" onClick={() => revoke(p.id)}>Revoke</button>}
              </div>
            )
          })}
        </div>
      </Reveal>
    </div>
  )
}
