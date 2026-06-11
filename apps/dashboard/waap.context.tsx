'use client'

// WaaPProvider / useWaaP — pattern from holonym-foundation/waap-examples
// (waap-plain-nextjs). initWaaP() sets window.waap (EIP-1193 provider).
import { createContext, useContext, useEffect, useState, useCallback } from 'react'

export interface PermissionTokenParams {
  allowedAddresses: string[]
  chainId: number
  requestedAmountUsd: string
  requestedExpirySeconds: number
}

interface WaaPContextValue {
  address: string | null
  isConnected: boolean
  isInitialized: boolean
  login: () => Promise<void>
  logout: () => Promise<void>
  requestPermissionToken: (params: PermissionTokenParams) => Promise<any>
}

const WaaPContext = createContext<WaaPContextValue>({
  address: null,
  isConnected: false,
  isInitialized: false,
  login: async () => {},
  logout: async () => {},
  requestPermissionToken: async () => null,
})

declare global {
  interface Window {
    waap?: any
  }
}

export function WaaPProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<string | null>(null)
  const [isInitialized, setIsInitialized] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { initWaaP } = await import('@human.tech/waap-sdk')
      const { waapConfig } = await import('./waap.config')
      if (!window.waap) initWaaP(waapConfig as any)
      if (cancelled) return
      setIsInitialized(true)
      // auto-reconnect: eth_requestAccounts before login() reuses the last method
      try {
        const accounts: string[] = await window.waap.request({ method: 'eth_requestAccounts' })
        if (!cancelled && accounts?.length > 0) setAddress(accounts[0])
      } catch {
        // not connected yet — user will click Login
      }
      window.waap?.on?.('accountsChanged', (accounts: string[]) => {
        setAddress(accounts?.[0] ?? null)
      })
      // some sessions only surface accounts after the provider's own handshake
      window.waap?.on?.('connect', async () => {
        try {
          const accounts: string[] = await window.waap.request({ method: 'eth_accounts' })
          if (accounts?.length > 0) setAddress(accounts[0])
        } catch {}
      })
      // retry once: auto-reconnect can resolve a beat after init
      setTimeout(async () => {
        try {
          if (window.waap?.getLoginMethod?.()) {
            const accounts: string[] = await window.waap.request({ method: 'eth_accounts' })
            if (!cancelled && accounts?.length > 0) setAddress(accounts[0])
          }
        } catch {}
      }, 2000)
    })()
    return () => { cancelled = true }
  }, [])

  const login = useCallback(async () => {
    if (!window.waap) return
    try {
      let accounts: string[] = await window.waap.request({ method: 'eth_requestAccounts' })
      if (!accounts || accounts.length === 0) {
        await window.waap.login()
        accounts = await window.waap.request({ method: 'eth_requestAccounts' })
      }
      setAddress(accounts?.[0] ?? null)
    } catch (e) {
      console.error('WaaP login failed:', e)
    }
  }, [])

  const logout = useCallback(async () => {
    try { await window.waap?.logout() } finally { setAddress(null) }
  }, [])

  const requestPermissionToken = useCallback(async (params: PermissionTokenParams) => {
    if (!window.waap?.requestPermissionToken) {
      throw new Error('requestPermissionToken not available — is the WaaP SDK up to date?')
    }
    return window.waap.requestPermissionToken(params)
  }, [])

  return (
    <WaaPContext.Provider value={{ address, isConnected: !!address, isInitialized, login, logout, requestPermissionToken }}>
      {children}
    </WaaPContext.Provider>
  )
}

export function useWaaP() {
  return useContext(WaaPContext)
}
