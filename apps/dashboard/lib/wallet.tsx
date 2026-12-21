'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  type EIP1193Provider,
  type PublicClient,
  type WalletClient,
} from 'viem'
import { QMS_TESTNET_2, qmsTestnet2Chain } from '@qms/core'

export interface DiscoveredProvider {
  id: string
  name: string
  rdns: string
  icon?: string
  provider: EIP1193Provider
  isPqHint: boolean
}

interface Eip6963AnnounceEvent extends Event {
  detail: {
    info: {
      uuid: string
      name: string
      icon: string
      rdns: string
    }
    provider: EIP1193Provider
  }
}

interface WalletContextValue {
  publicClient: PublicClient
  providers: DiscoveredProvider[]
  address: `0x${string}` | null
  chainId: number | null
  isConnected: boolean
  isCorrectChain: boolean
  isSmartAccount: boolean
  isPqWallet: boolean
  providerName: string | null
  connecting: boolean
  error: string | null
  connect: (providerId?: string) => Promise<void>
  disconnect: () => void
  switchToQms: () => Promise<boolean>
  getWalletClient: () => WalletClient | null
}

const WalletContext = createContext<WalletContextValue | null>(null)

function looksLikePqProvider(name: string, rdns: string): boolean {
  const hay = `${name} ${rdns}`.toLowerCase()
  return hay.includes('pq') || hay.includes('qms') || hay.includes('quantum')
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const publicClient = useMemo(
    () =>
      createPublicClient({
        chain: qmsTestnet2Chain,
        transport: http(QMS_TESTNET_2.rpcUrl),
      }),
    []
  )

  const [providers, setProviders] = useState<DiscoveredProvider[]>([])
  const activeProviderRef = useRef<EIP1193Provider | null>(null)
  const detachListenersRef = useRef<(() => void) | null>(null)
  const [providerName, setProviderName] = useState<string | null>(null)
  const [providerIsPq, setProviderIsPq] = useState(false)
  const [address, setAddress] = useState<`0x${string}` | null>(null)
  const [chainId, setChainId] = useState<number | null>(null)
  const [isSmartAccount, setIsSmartAccount] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Discover EIP-6963 injected wallets + window.ethereum fallback
  useEffect(() => {
    const found = new Map<string, DiscoveredProvider>()

    const upsert = (item: DiscoveredProvider) => {
      found.set(item.id, item)
      const list = Array.from(found.values()).sort((a, b) => Number(b.isPqHint) - Number(a.isPqHint))
      setProviders(list)
    }

    const onAnnounce = (ev: Event) => {
      const detail = (ev as Eip6963AnnounceEvent).detail
      if (!detail?.provider || !detail?.info) return
      upsert({
        id: detail.info.uuid || detail.info.rdns || detail.info.name,
        name: detail.info.name || 'Browser Wallet',
        rdns: detail.info.rdns || '',
        icon: detail.info.icon,
        provider: detail.provider,
        isPqHint: looksLikePqProvider(detail.info.name || '', detail.info.rdns || ''),
      })
    }

    window.addEventListener('eip6963:announceProvider', onAnnounce)
    window.dispatchEvent(new Event('eip6963:requestProvider'))

    const timer = window.setTimeout(() => {
      const eth = (window as unknown as { ethereum?: EIP1193Provider & { isPQWallet?: boolean; isMetaMask?: boolean } })
        .ethereum
      if (eth && found.size === 0) {
        const name = eth.isPQWallet ? 'PQ Wallet' : eth.isMetaMask ? 'MetaMask / Injected' : 'Browser Wallet'
        upsert({
          id: 'window-ethereum',
          name,
          rdns: eth.isPQWallet ? 'finance.qms.pqwallet' : 'injected',
          provider: eth,
          isPqHint: Boolean(eth.isPQWallet),
        })
      }
    }, 150)

    return () => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce)
      window.clearTimeout(timer)
    }
  }, [])

  // Detect smart contract bytecode for connected address
  useEffect(() => {
    let cancelled = false
    if (!address) {
      setIsSmartAccount(false)
      return
    }
    void publicClient
      .getBytecode({ address })
      .then((code) => {
        if (!cancelled) {
          setIsSmartAccount(Boolean(code && code !== '0x'))
        }
      })
      .catch(() => {
        if (!cancelled) setIsSmartAccount(false)
      })
    return () => {
      cancelled = true
    }
  }, [address, publicClient])

  const switchToQms = useCallback(async (): Promise<boolean> => {
    const provider = activeProviderRef.current
    if (!provider) return false

    try {
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: QMS_TESTNET_2.chainIdHex }],
      })
      setChainId(QMS_TESTNET_2.chainId)
      return true
    } catch (err) {
      const code = (err as { code?: number })?.code
      if (code === 4902 || code === -32603) {
        try {
          await provider.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: QMS_TESTNET_2.chainIdHex,
                chainName: QMS_TESTNET_2.network,
                nativeCurrency: QMS_TESTNET_2.nativeCurrency,
                rpcUrls: [QMS_TESTNET_2.rpcUrl],
                blockExplorerUrls: [QMS_TESTNET_2.explorerUrl],
              },
            ],
          })
          setChainId(QMS_TESTNET_2.chainId)
          return true
        } catch {
          return false
        }
      }
      return false
    }
  }, [])

  const connect = useCallback(
    async (providerId?: string) => {
      setError(null)
      setConnecting(true)
      try {
        const chosen =
          (providerId ? providers.find((p) => p.id === providerId) : providers[0]) ?? null

        const fallbackEth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum
        const provider = chosen?.provider ?? fallbackEth ?? null

        if (!provider) {
          setError('No browser wallet detected. Install PQ Wallet or an EVM wallet extension to connect.')
          return
        }

        activeProviderRef.current = provider
        setProviderName(chosen?.name ?? 'Browser Wallet')
        setProviderIsPq(chosen?.isPqHint ?? false)

        const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[]
        const first = accounts?.[0]
        if (!first) {
          setError('Wallet returned no accounts.')
          return
        }
        setAddress(first as `0x${string}`)

        const hexChain = (await provider.request({ method: 'eth_chainId' })) as string
        const parsedChain = Number.parseInt(hexChain, 16)
        setChainId(Number.isFinite(parsedChain) ? parsedChain : null)

        if (parsedChain !== QMS_TESTNET_2.chainId) {
          await switchToQms()
        }

        const emitter = provider as EIP1193Provider & {
          on?: (event: string, listener: (...args: unknown[]) => void) => void
        }
        detachListenersRef.current?.()
        const onAccountsChanged = (accs: unknown) => {
          if (activeProviderRef.current !== provider) return
          const list = Array.isArray(accs) ? (accs as string[]) : []
          setAddress(list[0] ? (list[0] as `0x${string}`) : null)
        }
        const onChainChanged = (nextHex: unknown) => {
          if (activeProviderRef.current !== provider) return
          if (typeof nextHex === 'string') {
            const n = Number.parseInt(nextHex, 16)
            setChainId(Number.isFinite(n) ? n : null)
          }
        }
        emitter.on?.('accountsChanged', onAccountsChanged)
        emitter.on?.('chainChanged', onChainChanged)
        detachListenersRef.current = () => {
          const removable = provider as EIP1193Provider & {
            removeListener?: (event: string, listener: (...args: unknown[]) => void) => void
          }
          removable.removeListener?.('accountsChanged', onAccountsChanged)
          removable.removeListener?.('chainChanged', onChainChanged)
          detachListenersRef.current = null
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Wallet connection rejected'
        setError(msg)
      } finally {
        setConnecting(false)
      }
    },
    [providers, switchToQms]
  )

  const disconnect = useCallback(() => {
    activeProviderRef.current = null
    detachListenersRef.current?.()
    setAddress(null)
    setChainId(null)
    setIsSmartAccount(false)
    setProviderName(null)
    setProviderIsPq(false)
    setError(null)
  }, [])

  const getWalletClient = useCallback((): WalletClient | null => {
    const provider = activeProviderRef.current
    if (!provider || !address) return null
    return createWalletClient({
      account: address,
      chain: qmsTestnet2Chain,
      transport: custom(provider),
    })
  }, [address])

  const value: WalletContextValue = {
    publicClient,
    providers,
    address,
    chainId,
    isConnected: Boolean(address),
    isCorrectChain: chainId === QMS_TESTNET_2.chainId,
    isSmartAccount,
    isPqWallet: providerIsPq || isSmartAccount,
    providerName,
    connecting,
    error,
    connect,
    disconnect,
    switchToQms,
    getWalletClient,
  }

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext)
  if (!ctx) throw new Error('useWallet must be used inside WalletProvider')
  return ctx
}
