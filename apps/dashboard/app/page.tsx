'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, Wallet } from 'lucide-react'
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
import TokenIcon from '@/components/TokenIcon'
import { useWallet } from '@/lib/wallet'
import { formatCountdown, useNowSec } from '@/lib/countdown'
import { connectedPlansEmptyMessage, isCountingPlan, PLAN_LOAD_ERROR_MESSAGE } from '@/lib/planState'
import {
  fetchKeeperHealth,
  fetchOwnerPlans,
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
  const [plansLoadError, setPlansLoadError] = useState(false)
  // Plans, activity, and balances belong to one wallet; drop them the moment the account changes or disconnects.
  const [plansOwner, setPlansOwner] = useState(address)
  if (plansOwner !== address) {
    setPlansOwner(address)
    setPlans([])
    setEvents([])
    setPlansLoaded(false)
    setPlansLoadError(false)
    setNativeQms(0n)
    setTokenBalances([])
  }
  const scopeRef = useRef<string | null>(address ? address.toLowerCase() : null)
  scopeRef.current = address ? address.toLowerCase() : null
  const refreshSeqRef = useRef(0)
  const loadInFlightRef = useRef<{ scope: string | null; seq: number } | null>(null)
  const [toast, setToast] = useState('')
  const nowSec = useNowSec()

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((curr) => (curr === msg ? '' : curr)), 4500)
  }, [])

  useEffect(() => {
    if (walletError) showToast(walletError)
  }, [walletError, showToast])

  const refresh = useCallback(async (mode: 'auto' | 'force' = 'force') => {
    const scope = address ? address.toLowerCase() : null
    if (mode === 'auto' && loadInFlightRef.current && loadInFlightRef.current.scope === scope) {
      return
    }
    const seq = ++refreshSeqRef.current
    loadInFlightRef.current = { scope, seq }
    const stale = () => scopeRef.current !== scope || refreshSeqRef.current !== seq
    setLoading(true)
    try {
      const [health, balances] = await Promise.all([
        fetchKeeperHealth(),
        address ? fetchWalletBalances(publicClient, address).catch(() => null) : Promise.resolve(null),
      ])
      if (stale()) return
      setKeeperHealth(health)
      if (balances) {
        setNativeQms(balances.nativeQms)
        setTokenBalances(balances.tokens)
      } else if (!address) {
        setNativeQms(0n)
        setTokenBalances([])
      }

      if (!vaultAddress) return
      if (!scope) {
        // Logged out: never load or show any wallet's plans or activity.
        setPlans([])
        setEvents([])
        setPlansLoaded(false)
        setPlansLoadError(false)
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

      try {
        const snap = await fetchOwnerPlans(publicClient, vaultAddress, address as `0x${string}`)
        if (stale()) return
        const mine = snap.plans.filter((p) => p.owner.toLowerCase() === scope)
        setPlans(mine)
        setVaultPaused(snap.vaultPaused)
        setPlansLoaded(true)
        setPlansLoadError(false)

        const myPlanIds = new Set(mine.map((p) => p.planId.toString()))
        const evs = await fetchVaultEvents(publicClient, vaultAddress, undefined, myPlanIds)
        if (stale()) return
        setEvents(evs.filter((e) => myPlanIds.has(e.planId.toString())))
      } catch {
        if (stale()) return
        // Keep previously loaded plans for this wallet; never treat a failed load as empty.
        setPlansLoadError(true)
      }
    } catch {
      if (!stale() && scope) setPlansLoadError(true)
    } finally {
      if (loadInFlightRef.current?.seq === seq) loadInFlightRef.current = null
      if (!stale()) setLoading(false)
    }
  }, [address, publicClient, vaultAddress])

  useEffect(() => {
    wakeKeeper()
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh('auto'), 25_000)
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

  // Refresh once when an active plan's countdown crosses zero, then every ~12s while it
  // stays overdue waiting for the keeper, so run counts update without a manual refresh.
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
    if (!crossedZero && !overdueTick) return
    lastAutoRefreshAt.current = nowSec
    void refreshRef.current('auto')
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
      <Nav />

      <main className="space-y-10 py-10">
        <Reveal>
          <section className="space-y-5">
            <div className="issue">
              <i />
              Non-custodial · On-chain guardrails · Post-quantum ready
            </div>
            <h1 className="font-serif-display text-[clamp(40px,7vw,72px)] leading-[0.96] tracking-tight text-[color:var(--ink)]">
              Automated DeFi, <span className="italic text-[color:var(--olive)]">signed once.</span>
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-[color:var(--body)] sm:text-lg">
              Fund a recurring Qwap DCA swap or scheduled transfer once from your PQ Wallet or EOA. Every
              schedule, slippage floor, and daily cap is enforced on-chain by RecurringVault.
            </p>
          </section>
        </Reveal>

        {!vaultAddress && (
          <Reveal>
            <div className="card border border-[color:var(--rule)] text-center">
              <div className="font-mono-detail text-xs uppercase tracking-widest text-[color:var(--olive)]">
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
          <div className="card border border-[color:var(--sand)] text-center text-sm text-[#6a4b16]">
            Vault emergency pause is active. New executions are halted, while owner withdrawals remain open.
          </div>
        )}

        <Reveal>
          <section className="figure-band" aria-label="Wallet and keeper figures">
            <div>
              <span className="figure-value">{address ? activeCount : '—'}</span>
              <small>Active plans</small>
            </div>
            <div>
              <span className="figure-value text-[color:var(--olive)]">{address ? dueCount : '—'}</span>
              <small>Due now</small>
            </div>
            <div>
              <span className="figure-value text-[28px] sm:text-[32px]">
                {keeperHealth?.ok ? (keeperHealth.dryRun ? 'Dry-run' : 'Live') : 'Standby'}
              </span>
              <small>
                {keeperHealth?.lastPollAt
                  ? `Keeper · last poll ${new Date(keeperHealth.lastPollAt).toLocaleTimeString()}`
                  : 'Keeper · permissionless execution'}
              </small>
            </div>
            <div>
              <span className="figure-value inline-flex items-center gap-2 font-mono text-[22px] sm:text-[26px]">
                {address ? (
                  <>
                    <TokenIcon symbol="QMS" size={22} />
                    {formatTokenAmount(nativeQms, 18)}
                  </>
                ) : (
                  '—'
                )}
              </span>
              <small>
                {vaultAddress ? (
                  <a
                    href={explorerAddressUrl(vaultAddress)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline decoration-dotted hover:text-[color:var(--ink)]"
                  >
                    QMS balance · Vault {vaultAddress.slice(0, 6)}…{vaultAddress.slice(-4)}
                  </a>
                ) : (
                  QMS_TESTNET_2.network
                )}
              </small>
            </div>
          </section>
        </Reveal>

        {address && tokenBalances.length > 0 && (
          <Reveal>
            <section className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--rule)] pb-4">
              <span className="font-mono-detail text-xs uppercase tracking-widest text-[color:var(--muted)]">
                Allowlisted balances
              </span>
              <div className="flex flex-wrap gap-2">
                {tokenBalances.map((t) => (
                  <span
                    key={t.address}
                    className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 font-mono text-xs text-[color:var(--body)]"
                  >
                    <TokenIcon symbol={t.symbol} size={16} />
                    {formatTokenAmount(t.balance, t.decimals)}{' '}
                    <span className="text-[color:var(--muted)]">{t.symbol}</span>
                  </span>
                ))}
              </div>
            </section>
          </Reveal>
        )}

        <Reveal>
          <PlanBuilder vaultAddress={vaultAddress} onCreated={refresh} onToast={showToast} />
        </Reveal>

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
                          ? 'border border-[color:var(--sand)] bg-[#f3e6c8] text-[#6a4b16]'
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
            ) : (
              <div className="space-y-4">
                {plansLoadError && (
                  <div
                    className="card flex flex-col items-start gap-3 border border-[color:var(--sand)] sm:flex-row sm:items-center sm:justify-between"
                    role="alert"
                    data-testid="plans-load-error"
                  >
                    <p className="text-sm text-[#6a4b16]">{PLAN_LOAD_ERROR_MESSAGE}</p>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void refresh()}
                      className="btn-secondary inline-flex items-center gap-1.5 text-xs"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {visiblePlans.length === 0 ? (
                  connectedPlansEmptyMessage({ plansLoaded, loading, loadError: plansLoadError }) ? (
                    <div className="card py-8 text-center text-sm text-[color:var(--muted)]" data-testid="no-plans">
                      {connectedPlansEmptyMessage({ plansLoaded, loading, loadError: plansLoadError })}
                    </div>
                  ) : null
                ) : (
                  visiblePlans.map((plan) => (
                    <PlanCard
                      key={plan.planId.toString()}
                      plan={plan}
                      vaultAddress={vaultAddress}
                      onChanged={refresh}
                      onToast={showToast}
                      nowSec={nowSec}
                      vaultPaused={vaultPaused}
                    />
                  ))
                )}
              </div>
            )}
          </section>
        </Reveal>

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
