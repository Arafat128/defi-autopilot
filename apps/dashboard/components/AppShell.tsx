'use client'

import { usePathname } from 'next/navigation'
import { WaaPProvider } from '@/waap.context'
import Nav from '@/components/Nav'
import AuthGate from '@/components/AuthGate'

/** Login is a token gate only — skip WaaP auto-connect and the app nav there. */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  if (pathname === '/login') {
    return <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
  }
  return (
    <WaaPProvider>
      <AuthGate>
        <div className="mx-auto max-w-5xl px-4">
          <Nav />
          <main className="py-8">{children}</main>
        </div>
      </AuthGate>
    </WaaPProvider>
  )
}
