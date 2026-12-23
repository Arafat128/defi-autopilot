'use client'

import { FormEvent, useState } from 'react'
import { useRouter } from 'next/navigation'

export default function LoginPage() {
  const router = useRouter()
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    setBusy(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setError(body.error ?? 'login failed')
      return
    }
    router.replace('/')
  }

  return (
    <div className="mx-auto mt-16 max-w-md">
      <div className="card rounded-3xl p-6">
        <h1 className="font-serif-display text-3xl text-white">Dashboard login</h1>
        <p className="mt-2 text-sm text-white/60">
          Remote access is enabled. Enter the dashboard API token to continue.
        </p>
        <form className="mt-6 space-y-4" onSubmit={submit}>
          <input
            className="input w-full rounded-xl px-3 py-2 text-sm"
            type="password"
            autoComplete="current-password"
            placeholder="Dashboard API token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          {error && <p className="text-sm text-rose-300">{error}</p>}
          <button className="btn-secondary w-full rounded-xl px-4 py-2 text-sm" disabled={busy || !token}>
            {busy ? 'Checking…' : 'Unlock dashboard'}
          </button>
        </form>
      </div>
    </div>
  )
}
