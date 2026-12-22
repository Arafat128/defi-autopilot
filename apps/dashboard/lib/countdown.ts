'use client'

import { useEffect, useState } from 'react'

/** Shared 1-second clock. Returns null until mounted so SSR markup matches the first client render. */
export function useNowSec(): number | null {
  const [nowSec, setNowSec] = useState<number | null>(null)

  useEffect(() => {
    setNowSec(Math.floor(Date.now() / 1000))
    const id = globalThis.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000)
    return () => globalThis.clearInterval(id)
  }, [])

  return nowSec
}

export function formatCountdown(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec))
  const pad = (n: number) => n.toString().padStart(2, '0')
  const days = Math.floor(s / 86400)
  const hours = Math.floor((s % 86400) / 3600)
  const mins = Math.floor((s % 3600) / 60)
  const secs = s % 60
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(mins)}m`
  if (hours > 0) return `${hours}h ${pad(mins)}m ${pad(secs)}s`
  return `${pad(mins)}:${pad(secs)}`
}
