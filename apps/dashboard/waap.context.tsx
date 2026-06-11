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
  initError: string | null
  login: () => Promise<string | null>
  logout: () => Promise<void>
  requestPermissionToken: (params: PermissionTokenParams) => Promise<any>
}

const WaaPContext = createContext<WaaPContextValue>({
  address: null,
  isConnected: false,
  isInitialized: false,
  initError: null,
  login: async () => null,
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
  const [initError, setInitError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { initWaaP } = await import('@human.tech/waap-sdk')
        const { waapConfig } = await import('./waap.config')
        if (!window.waap) initWaaP(waapConfig as any)
      } catch (e: any) {
        console.error('[waap] SDK init failed:', e)
        if (!cancelled) setInitError(String(e?.message ?? e))
        return
      }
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

  const login = useCallback(async (): Promise<string | null> => {
    if (!window.waap) {
      throw new Error('WaaP SDK is not loaded yet — wait a moment and try again (check the browser console for init errors)')
    }
    // 1) silent auto-reconnect if a previous session exists
    try {
      const accounts: string[] = await window.waap.request({ method: 'eth_requestAccounts' })
      if (accounts?.length > 0) {
        setAddress(accounts[0])
        return accounts[0]
      }
    } catch (e) {
      console.warn('[waap] auto-reconnect failed, opening login modal:', e)
    }
    // 2) explicit login modal
    await window.waap.login()
    const accounts: string[] = await window.waap.request({ method: 'eth_requestAccounts' })
    const addr = accounts?.[0] ?? null
    setAddress(addr)
    if (!addr) throw new Error('Login finished but no account was returned')
    return addr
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
    <WaaPContext.Provider value={{ address, isConnected: !!address, isInitialized, initError, login, logout, requestPermissionToken }}>
      {children}
    </WaaPContext.Provider>
  )
}

export function useWaaP() {
  return useContext(WaaPContext)
}
