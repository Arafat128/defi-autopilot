'use client'

import Link from 'next/link'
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
  const { address, isConnected, login, logout, isInitialized } = useWaaP()

  return (
    <nav className="flex items-center justify-between border-b border-zinc-800 py-4">
      <div className="flex items-center gap-6">
        <span className="text-lg font-bold text-emerald-400">⚡ Autopilot</span>
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className={`text-sm ${pathname === l.href ? 'text-white font-semibold' : 'text-zinc-400 hover:text-zinc-200'}`}
          >
            {l.label}
          </Link>
        ))}
      </div>
      <div>
        {isConnected ? (
          <div className="flex items-center gap-3">
            <span
              className="font-mono text-xs text-zinc-400"
              title="This is YOUR browser wallet (used to log into the dashboard and approve Privileges). The agent's own wallet is shown on the Overview page."
            >
              <span className="mr-1 rounded bg-zinc-800 px-1.5 py-0.5 font-sans text-[10px] uppercase tracking-wide text-zinc-400">you</span>
              {address?.slice(0, 6)}…{address?.slice(-4)}
            </span>
            <button className="btn-secondary" onClick={logout}>Logout</button>
          </div>
        ) : (
          <button className="btn" onClick={login} disabled={!isInitialized}>
            {isInitialized ? 'Login with WaaP' : 'Loading…'}
          </button>
        )}
      </div>
    </nav>
  )
}
