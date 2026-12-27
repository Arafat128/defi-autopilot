'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, Shield, Clock, Coins, Server, Wallet } from 'lucide-react'
import {

  QMS_TESTNET_2,
  RECURRING_VAULT_ABI,
  explorerAddressUrl,
  formatTokenAmount,
  type KeeperHealthResponse,
  type OnChainPlan,
  type VaultEventItem,
} from '@qms/core'
import Nav from '@/components/Nav'
import PlanBuilder from '@/components/PlanBuilder'
import PlanCard from '@/components/PlanCard'
import ExecutionFeed from '@/components/ExecutionFeed'
import Toast from '@/components/Toast'
import Reveal from '@/components/Reveal'
import { useWallet } from '@/lib/wallet'
import { formatCountdown, useNowSec } from '@/lib/countdown'
import { isCountingPlan } from '@/lib/planState'
import {
  fetchAllPlans,
  fetchKeeperHealth,
  fetchVaultEvents,
  fetchWalletBalances,
  getConfiguredVaultAddress,
  type TokenBalanceEntry,
  wakeKeeper,
} from '@/lib/vault'

export default function DashboardPage() {
  const { publicClient, address, error: walletError } = useWallet()
  const vaultAddress = getConfiguredVaultAddress()

  const [plans, setPlans] = useState<OnChainPlan[]>([])
  const [vaultPaused, setVaultPaused] = useState(false)
  const [events, setEvents] = useState<VaultEventItem[]>([])
  const [keeperHealth, setKeeperHealth] = useState<KeeperHealthResponse | null>(null)
  const [nativeQms, setNativeQms] = useState<bigint>(0n)
  const [tokenBalances, setTokenBalances] = useState<TokenBalanceEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [plansLoaded, setPlansLoaded] = useState(false)
  // Plans and activity belong to one wallet; drop them the moment the account changes or disconnects.
  const [plansOwner, setPlansOwner] = useState(address)
  if (plansOwner !== address) {
    setPlansOwner(address)
    setPlans([])
    setEvents([])
    setPlansLoaded(false)
  }
  const scopeRef = useRef<string | null>(address ? address.toLowerCase() : null)
  scopeRef.current = address ? address.toLowerCase() : null
  const [toast, setToast] = useState('')
  const nowSec = useNowSec()

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((curr) => (curr === msg ? '' : curr)), 4500)
  }, [])

  useEffect(() => {
    if (walletError) showToast(walletError)
  }, [walletError, showToast])

  const refresh = useCallback(async () => {
    const scope = address ? address.toLowerCase() : null
    const stale = () => scopeRef.current !== scope
    setLoading(true)
    try {
      const [health, balances] = await Promise.all([
        fetchKeeperHealth(),
        address ? fetchWalletBalances(publicClient, address) : Promise.resolve(null),
      ])
      if (stale()) return
      setKeeperHealth(health)
      if (balances) {
        setNativeQms(balances.nativeQms)
        setTokenBalances(balances.tokens)
      }

      if (!vaultAddress) return
      if (!scope) {
        // Logged out: never load or show any wallet's plans or activity.
        setPlans([])
        setEvents([])
        setPlansLoaded(false)
        try {
          const paused = await publicClient.readContract({
            address: vaultAddress,
            abi: RECURRING_VAULT_ABI,
            functionName: 'paused',
          })
          if (!stale()) setVaultPaused(Boolean(paused))
        } catch {
          // Keep last known pause state on transient RPC issues
        }
        return
      }

      const snap = await fetchAllPlans(publicClient, vaultAddress)
      if (stale()) return
      const mine = snap.plans.filter((p) => p.owner.toLowerCase() === scope)
      setPlans(mine)
      setVaultPaused(snap.vaultPaused)
      setPlansLoaded(true)

      const myPlanIds = new Set(mine.map((p) => p.planId.toString()))
      const evs = await fetchVaultEvents(publicClient, vaultAddress, undefined, myPlanIds)
      if (stale()) return
      setEvents(evs.filter((e) => myPlanIds.has(e.planId.toString())))
    } catch {
      // Keep UI responsive on transient RPC issues
    } finally {
      if (!stale()) setLoading(false)
    }
  }, [address, publicClient, vaultAddress])

  useEffect(() => {
    wakeKeeper()
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 25_000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const counting = (p: OnChainPlan) => isCountingPlan(p, nowSec)

  // Render-time guard: only the connected wallet's own plans are ever counted or shown.
  const account = address ? address.toLowerCase() : null
  const myPlans = account ? plans.filter((p) => p.owner.toLowerCase() === account) : []
  const myPlanIdSet = new Set(myPlans.map((p) => p.planId.toString()))
  const myEvents = account ? events.filter((e) => myPlanIdSet.has(e.planId.toString())) : []

  const countingPlans = myPlans.filter(counting)
  const activeCount = countingPlans.length
  const soonestNextRun =
    countingPlans.length > 0 ? Math.min(...countingPlans.map((p) => Number(p.nextRunAt))) : null
  const soonestRemaining = soonestNextRun !== null && nowSec !== null ? soonestNextRun - nowSec : null
  const soonestUrgent = soonestRemaining !== null && soonestRemaining <= 60

  // Refresh once when an active plan's countdown crosses zero, then every ~12s while it
  // stays overdue waiting for the keeper, so run counts update without a manual refresh.
  const refreshInFlight = useRef(false)
  const lastAutoRefreshAt = useRef(0)
  const prevSoonestRemaining = useRef<number | null>(null)
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  useEffect(() => {
    if (soonestRemaining === null || nowSec === null) {
      prevSoonestRemaining.current = soonestRemaining
      return
    }
    const prev = prevSoonestRemaining.current
    prevSoonestRemaining.current = soonestRemaining
    const crossedZero = prev !== null && prev > 0 && soonestRemaining <= 0
    const overdueTick = soonestRemaining <= 0 && nowSec - lastAutoRefreshAt.current >= 12
    if ((!crossedZero && !overdueTick) || refreshInFlight.current) return
    refreshInFlight.current = true
    lastAutoRefreshAt.current = nowSec
    void refreshRef.current().finally(() => {
      refreshInFlight.current = false
    })
  }, [nowSec, soonestRemaining])

  const dueCount = myPlans.filter((p) => p.isDue).length
  const visiblePlans = myPlans
  const visibleCounting = countingPlans
  const visibleSoonestNextRun =
    visibleCounting.length > 0 ? Math.min(...visibleCounting.map((p) => Number(p.nextRunAt))) : null
  const visibleSoonestRemaining =
    visibleSoonestNextRun !== null && nowSec !== null ? visibleSoonestNextRun - nowSec : null
  const visibleSoonestUrgent = visibleSoonestRemaining !== null && visibleSoonestRemaining <= 60

  return (
    <>
      <Nav keeperHealth={keeperHealth} />

      <main className="space-y-8 py-8">
        {/* Hero */}
        <Reveal>
          <section className="space-y-4">
            <div className="glass-pill inline-flex items-center gap-2 px-3.5 py-1 font-mono-detail text-xs uppercase tracking-[0.12em] text-[color:var(--olive)]">
              <Shield size={13} />
              Non-Custodial · On-Chain Guardrails · Post-Quantum Ready
            </div>
            <h1 className="font-serif-display text-5xl tracking-tight text-[color:var(--ink)] sm:text-6xl">
              Automated DeFi, <span className="italic text-[color:var(--olive)]">signed once.</span>
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-[color:var(--muted)]">
              Fund a recurring Qwap DCA swap or scheduled transfer once from your PQ Wallet or EOA. Every
              schedule, slippage floor, and daily cap is enforced on-chain by RecurringVault.
            </p>
          </section>
        </Reveal>

        {/* Pending Vault Deployment Notice (clean public copy, zero dev jargon) */}
        {!vaultAddress && (
          <Reveal>
            <div className="card border border-[color:var(--rule)] text-center">
              <div className="text-xs uppercase tracking-widest text-[color:var(--olive)]/75">
                Testnet 2 Vault Deployment Pending
              </div>
              <p className="mx-auto mt-1.5 max-w-xl text-sm text-[color:var(--muted)]">
                The RecurringVault contract is verified and ready for QMS Testnet 2 deployment. You can
                connect your PQ Wallet or EOA now to inspect live Qwap swap quotes and wallet balances.
              </p>
            </div>
          </Reveal>
        )}

        {vaultPaused && (
          <div className="card border border-[#c9b48a] text-center text-sm text-[#6a4b16]">
            Vault emergency pause is active. New executions are halted, while owner withdrawals remain open.
          </div>
        )}

        {/* Summary Metrics */}
        <Reveal>
          <section className="grid gap-4 sm:grid-cols-4">
            <div className="card p-5">
              <div className="flex items-center justify-between text-xs uppercase tracking-widest text-[color:var(--muted)]">
                Active Plans
                <Clock size={14} className="text-[color:var(--olive)]" />
              </div>
              <div className="mt-2 font-serif-display text-3xl text-[color:var(--ink)]">{address ? activeCount : '—'}</div>
            </div>
            <div className="card p-5">
              <div className="flex items-center justify-between text-xs uppercase tracking-widest text-[color:var(--muted)]">
                Due Now
                <RefreshCw size={14} className="text-[color:var(--olive)]" />
              </div>
              <div className="mt-2 font-serif-display text-3xl text-[color:var(--olive)]">{address ? dueCount : '—'}</div>
            </div>
            <div className="card p-5">
              <div className="flex items-center justify-between text-xs uppercase tracking-widest text-[color:var(--muted)]">
                Keeper
                <Server size={14} className="text-[color:var(--olive)]" />
              </div>
              <div className="mt-2 text-lg font-medium text-[color:var(--ink)]">
                {keeperHealth?.ok ? (keeperHealth.dryRun ? 'Online · Dry-Run' : 'Online · Live') : 'Standby'}
              </div>
              <div className="mt-0.5 text-[11px] text-[color:var(--muted)]">
                {keeperHealth?.lastPollAt
                  ? `Last poll ${new Date(keeperHealth.lastPollAt).toLocaleTimeString()}`
                  : 'Permissionless execution'}
              </div>
            </div>
            <div className="card p-5">
              <div className="flex items-center justify-between text-xs uppercase tracking-widest text-[color:var(--muted)]">
                QMS Balance
                <Coins size={14} className="text-[color:var(--olive)]" />
              </div>
              <div className="mt-2 font-mono text-xl text-[color:var(--ink)]">
                {address ? `${formatTokenAmount(nativeQms, 18)} QMS` : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-[color:var(--muted)]">
                {vaultAddress ? (
                  <a
                    href={explorerAddressUrl(vaultAddress)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline decoration-dotted hover:text-[color:var(--muted)]"
                  >
                    Vault {vaultAddress.slice(0, 6)}…{vaultAddress.slice(-4)}
                  </a>
                ) : (
                  QMS_TESTNET_2.network
                )}
              </div>
            </div>
          </section>
        </Reveal>

        {/* Connected Wallet Token Balances */}
        {address && tokenBalances.length > 0 && (
          <Reveal>
            <section className="card flex flex-wrap items-center justify-between gap-3 py-4">
              <span className="text-xs uppercase tracking-widest text-[color:var(--muted)]">Allowlisted Balances</span>
              <div className="flex flex-wrap gap-2">
                {tokenBalances.map((t) => (
                  <span key={t.address} className="glass-pill px-3 py-1 font-mono text-xs text-[color:var(--body,#4a4338)]">
                    {formatTokenAmount(t.balance, t.decimals)} <span className="text-[color:var(--muted)]">{t.symbol}</span>
                  </span>
                ))}
              </div>
            </section>
          </Reveal>
        )}

        {/* Plan Builder */}
        <Reveal>
          <PlanBuilder vaultAddress={vaultAddress} onCreated={refresh} onToast={showToast} />
        </Reveal>

        {/* Plans List */}
        <Reveal>
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-serif-display text-2xl text-[color:var(--ink)]">On-Chain Plans</h2>
                {visibleCounting.length > 0 && (
                  <span
                    className={`badge inline-flex items-center gap-1.5 tabular-nums ${
                      visibleSoonestRemaining !== null && visibleSoonestRemaining <= 0
                        ? 'border border-emerald-300/30 bg-[#e5edd6] text-[color:var(--olive-deep)]'
                        : visibleSoonestUrgent
                          ? 'border border-[#c9b48a] bg-[#f3e6c8] text-[#6a4b16]'
                          : 'border border-[color:var(--rule)] bg-[#efe7d7] text-[color:var(--olive-deep)]'
                    }`}
                    role="timer"
                    title="Soonest next run among active plans"
                  >
                    {visibleSoonestUrgent && (
                      <span className="relative flex h-2 w-2" aria-hidden="true">
                        <span
                          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${
                            visibleSoonestRemaining !== null && visibleSoonestRemaining <= 0 ? 'bg-[color:var(--olive)]' : 'bg-[#b0893e]'
                          }`}
                        />
                        <span
                          className={`relative inline-flex h-2 w-2 rounded-full ${
                            visibleSoonestRemaining !== null && visibleSoonestRemaining <= 0 ? 'bg-[color:var(--olive)]' : 'bg-[#b0893e]'
                          }`}
                        />
                      </span>
                    )}
                    <span className="font-mono">
                      {visibleSoonestRemaining === null
                        ? 'Next run --:--'
                        : visibleSoonestRemaining <= 0
                          ? vaultPaused
                            ? 'Due now · Vault paused'
                            : 'Due now'
                          : `Next run ${formatCountdown(visibleSoonestRemaining)}`}
                    </span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {address && (
                  <span className="badge border border-[color:var(--rule)] bg-[#efe7d7] text-[color:var(--olive-deep)]">
                    {myPlans.length} {myPlans.length === 1 ? 'plan' : 'plans'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void refresh()}
                  className="btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                  Refresh
                </button>
              </div>
            </div>

            {!vaultAddress ? (
              <div className="card py-8 text-center text-sm text-[color:var(--muted)]">
                Plans will appear here once RecurringVault is deployed on QMS Testnet 2.
              </div>
            ) : !address ? (
              <div className="card flex flex-col items-center gap-3 py-10 text-center" data-testid="connect-prompt">
                <span className="glass-pill inline-flex h-11 w-11 items-center justify-center text-[color:var(--olive)]">
                  <Wallet size={20} />
                </span>
                <div className="font-serif-display text-xl text-[color:var(--ink)]">Connect your wallet to view your plans</div>
                <p className="mx-auto max-w-md text-sm text-[color:var(--muted)]">
                  Your recurring plans are private to your wallet. Connect MetaMask, PQ Wallet, or another
                  browser wallet to view and manage the plans you created.
                </p>
              </div>
            ) : visiblePlans.length === 0 ? (
              <div className="card py-8 text-center text-sm text-[color:var(--muted)]" data-testid="no-plans">
                {!plansLoaded && loading
                  ? 'Loading your plans…'
                  : 'No plans yet for this wallet. Use the builder above to create your first recurring schedule.'}
              </div>
            ) : (
              <div className="space-y-4">
                {visiblePlans.map((plan) => (
                  <PlanCard
                    key={plan.planId.toString()}
                    plan={plan}
                    vaultAddress={vaultAddress}
                    onChanged={refresh}
                    onToast={showToast}
                    nowSec={nowSec}
                    vaultPaused={vaultPaused}
                  />
                ))}
              </div>
            )}
          </section>
        </Reveal>

        {/* Live Execution Feed */}
        <Reveal>
          <ExecutionFeed
            events={myEvents}
            loading={Boolean(address) && loading && myEvents.length === 0 && !plansLoaded}
            emptyMessage={
              address
                ? 'No activity yet for your plans. Create and fund a plan to see its executions here.'
                : 'Connect your wallet to see activity for your recurring plans.'
            }
          />
        </Reveal>
      </main>

      <Toast message={toast} />
    </>
  )
}
