'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useWaaP } from '@/waap.context'

const links = [
  { href: '/', label: 'Overview' },
  { href: '/rules', label: 'Rules' },
  { href: '/privileges', label: 'Privileges' },
  { href: '/settings', label: 'Settings' },
]

export default function Nav() {
  const pathname = usePathname()
  const { address, isConnected, logout } = useWaaP()
  const [agent, setAgent] = useState<{ alive: boolean; dryRun: boolean; chains: number; evm: string | null } | null>(null)

  useEffect(() => {
    const load = async () => {
      try {
        const [s, c] = await Promise.all([
          fetch('/api/status').then((r) => r.json()),
          fetch('/api/config').then((r) => r.json()),
        ])
        const alive = !!s.lastTickAt && Date.now() - new Date(s.lastTickAt).getTime() < 120_000
        setAgent({ alive, dryRun: s.dryRun, chains: c.chains?.length ?? 0, evm: s.addresses?.evm ?? null })
      } catch {}
    }
    load()
    const t = setInterval(load, 15_000)
    return () => clearInterval(t)
  }, [])

  return (
    <nav className="liquid-glass mt-4 flex items-center justify-between rounded-full px-5 py-2.5">
      <div className="flex items-center gap-5">
        <Link href="/" className="font-serif-display text-xl tracking-tight text-white">
          Recurring <span className="italic text-white/50">Agent</span>
        </Link>
        {agent && (
          <span className="glass-pill hidden px-2.5 py-0.5 text-xs text-purple-200/70 md:inline">
            {agent.chains} chains
          </span>
        )}
        <div className="hidden items-center gap-4 md:flex">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={`text-sm transition ${
                pathname === l.href ? 'text-purple-200/90 link-glow' : 'text-white/50 hover:text-white/80'
              }`}
            >
              {l.label}
            </Link>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {agent && (
          <span
            className={`badge ${
              agent.alive ? 'bg-emerald-400/10 text-emerald-300/80' : 'bg-white/5 text-white/40'
            }`}
            title={agent.alive ? (agent.dryRun ? 'Worker running (dry run)' : 'Worker running (live)') : 'Worker offline'}
          >
            {agent.alive ? (agent.dryRun ? 'RUNNING · DRY' : 'RUNNING') : 'IDLE'}
          </span>
        )}
        {agent?.evm ? (
          <span
            className="glass-pill px-3 py-1 font-mono text-xs text-white/70"
            title={`Agent wallet (waap-cli session): ${agent.evm}`}
          >
            <span className="mr-1.5 font-sans text-[10px] uppercase tracking-widest text-purple-200/70">agent</span>
            {agent.evm.slice(0, 6)}…{agent.evm.slice(-4)}
          </span>
        ) : (
          <span className="glass-pill px-3 py-1 text-xs text-white/40" title="Start the worker to sync the agent wallet">
            agent not synced
          </span>
        )}
        {isConnected && (
          <span
            className="hidden font-mono text-xs text-white/50 lg:inline"
            title="Your browser wallet (used for Privilege approvals)"
          >
            <span className="mr-1 rounded-full bg-white/10 px-1.5 py-0.5 font-sans text-[10px] uppercase tracking-widest text-white/40">you</span>
            {address?.slice(0, 6)}…{address?.slice(-4)}
            <button className="ml-2 text-white/40 underline decoration-dotted hover:text-white/70" onClick={logout}>
              logout
            </button>
          </span>
        )}
      </div>
    </nav>
  )
}
