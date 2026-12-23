'use client'

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'

/** When remote mode is on, send unauthenticated browsers to /login. */
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    if (pathname === '/login') return
    fetch('/api/auth')
      .then(async (r) => {
        const body = await r.json().catch(() => ({}))
        if (body.required && !body.authenticated) router.replace('/login')
      })
      .catch(() => {})
  }, [pathname, router])

  return <>{children}</>
}
