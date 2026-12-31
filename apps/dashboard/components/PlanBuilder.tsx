'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, Send, Sparkles, ShieldCheck } from 'lucide-react'
import { isAddress, zeroAddress } from 'viem'
import {
  ActionType,
  ERC20_ABI,
  QMS_ALLOWLISTED_TOKENS,
  RECURRING_VAULT_ABI,
  buildDefaultSwapPath,
  computeMinAmountOut,
  formatTokenAmount,
  getTokenByAddress,
  qmsTestnet2Chain,
} from '@qms/core'
import GlassSelect from '@/components/GlassSelect'
import TokenIcon from '@/components/TokenIcon'
import { useWallet } from '@/lib/wallet'
import { fetchQwapQuote, wakeKeeper } from '@/lib/vault'
import { preflightFunding, verifyBeforeFundingWrite } from '@/lib/fundingPreflight'
import {
  parseExpiryDays,
  parseMaxRuns,
  parseSlippageBps,
  parseTokenAmountStrict,
} from '@/lib/planInput'

const INTERVAL_PRESETS = [
  { value: '60', label: '1 min (Live Demo)' },
  { value: '300', label: '5 minutes' },
  { value: '3600', label: 'Hourly' },
  { value: '86400', label: 'Daily' },
  { value: '604800', label: 'Weekly' },
]

export default function PlanBuilder({
  vaultAddress,
  onCreated,
  onToast,
}: {
  vaultAddress: `0x${string}` | null
  onCreated: () => Promise<void>
  onToast: (msg: string) => void
}) {
  const { publicClient, address, isConnected, isCorrectChain, isPqWallet, getWalletClient, switchToQms } =
    useWallet()

  const [actionType, setActionType] = useState<ActionType>(ActionType.DcaSwap)
  const [tokenIn, setTokenIn] = useState<`0x${string}`>(QMS_ALLOWLISTED_TOKENS[1].address) // USDC
  const [tokenOut, setTokenOut] = useState<`0x${string}`>(QMS_ALLOWLISTED_TOKENS[0].address) // WQMS
  const [recipient, setRecipient] = useState('')
  const [amountPerRun, setAmountPerRun] = useState('10')
  const [intervalSec, setIntervalSec] = useState('300')
  const [maxRuns, setMaxRuns] = useState('10')
  const [expiryDays, setExpiryDays] = useState('')
  const [maxSlippageBps, setMaxSlippageBps] = useState('100')
  const [dailyCap, setDailyCap] = useState('')
  const [initialFunding, setInitialFunding] = useState('50')
  const [quoteOut, setQuoteOut] = useState<bigint | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [stepLabel, setStepLabel] = useState<string | null>(null)

  const tokenInInfo = useMemo(() => getTokenByAddress(tokenIn)!, [tokenIn])
  const tokenOutInfo = useMemo(() => getTokenByAddress(tokenOut)!, [tokenOut])

  const swapPath = useMemo(
    () => (actionType === ActionType.DcaSwap && tokenIn !== tokenOut ? buildDefaultSwapPath(tokenIn, tokenOut) : []),
    [actionType, tokenIn, tokenOut]
  )

  const parsedAmountPerRun = useMemo(() => {
    const parsed = parseTokenAmountStrict(amountPerRun, tokenInInfo.decimals, 'Amount per run')
    return parsed.ok && parsed.value > 0n ? parsed.value : 0n
  }, [amountPerRun, tokenInInfo.decimals])

  // Fetch live Qwap quote preview
  useEffect(() => {
    let cancelled = false
    if (actionType !== ActionType.DcaSwap || parsedAmountPerRun <= 0n || swapPath.length < 2) {
      setQuoteOut(null)
      return
    }
    setQuoteLoading(true)
    void fetchQwapQuote(publicClient, parsedAmountPerRun, swapPath).then((q) => {
      if (!cancelled) {
        setQuoteOut(q)
        setQuoteLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [actionType, parsedAmountPerRun, publicClient, swapPath])

  const slippageParsed = parseSlippageBps(maxSlippageBps)
  const slippageNum = slippageParsed.ok ? slippageParsed.value : 0
  const minOutPreview =
    quoteOut && actionType === ActionType.DcaSwap && slippageNum > 0
      ? computeMinAmountOut(quoteOut, slippageNum)
      : null

  const tokenOptions = QMS_ALLOWLISTED_TOKENS.map((t) => ({
    value: t.address,
    label: `${t.symbol} — ${t.name}`,
    symbol: t.symbol,
  }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!vaultAddress) {
      onToast('Vault deployment on QMS Testnet 2 is pending.')
      return
    }
    if (!isConnected || !address) {
      onToast('Connect your PQ Wallet or EOA first.')
      return
    }
    if (!isCorrectChain) {
      const ok = await switchToQms()
      if (!ok) {
        onToast('Please switch your wallet to QMS Testnet 2.')
        return
      }
    }

    const walletClient = getWalletClient()
    if (!walletClient) {
      onToast('Wallet client unavailable. Reconnect your wallet.')
      return
    }

    if (parsedAmountPerRun <= 0n) {
      const parsed = parseTokenAmountStrict(amountPerRun, tokenInInfo.decimals, 'Amount per run')
      onToast(parsed.ok ? 'Enter a valid per-run amount.' : parsed.error)
      return
    }
    if (actionType === ActionType.DcaSwap && tokenIn.toLowerCase() === tokenOut.toLowerCase()) {
      onToast('Select two different tokens for a DCA swap.')
      return
    }
    if (actionType === ActionType.RecurringSend) {
      if (!isAddress(recipient)) {
        onToast('Enter a valid recipient address.')
        return
      }
      if (
        recipient.toLowerCase() === zeroAddress ||
        (vaultAddress && recipient.toLowerCase() === vaultAddress.toLowerCase())
      ) {
        onToast('Recipient cannot be the zero address or the vault itself.')
        return
      }
    }
    if (actionType === ActionType.DcaSwap && !slippageParsed.ok) {
      onToast(slippageParsed.error)
      return
    }

    let parsedFunding = 0n
    if (initialFunding.trim()) {
      const parsed = parseTokenAmountStrict(initialFunding, tokenInInfo.decimals, 'Initial funding')
      if (!parsed.ok) {
        onToast(parsed.error)
        return
      }
      parsedFunding = parsed.value
    }

    let parsedDailyCap = 0n
    if (dailyCap.trim()) {
      const parsed = parseTokenAmountStrict(dailyCap, tokenInInfo.decimals, 'Daily cap')
      if (!parsed.ok) {
        onToast(parsed.error)
        return
      }
      parsedDailyCap = parsed.value
      if (parsedDailyCap > 0n && parsedDailyCap < parsedAmountPerRun) {
        onToast('Daily cap must be at least the per-run amount (or left blank for unlimited).')
        return
      }
    }

    const maxRunsParsed = parseMaxRuns(maxRuns)
    if (!maxRunsParsed.ok) {
      onToast(maxRunsParsed.error)
      return
    }
    const parsedMaxRuns = maxRunsParsed.value

    const expiryParsed = parseExpiryDays(expiryDays)
    if (!expiryParsed.ok) {
      onToast(expiryParsed.error)
      return
    }
    const expirySeconds = expiryParsed.value === null ? 0 : Math.floor(expiryParsed.value * 86400)
    if (expiryParsed.value !== null && expirySeconds < 60) {
      onToast('Expiry must be at least 1 minute from now.')
      return
    }
    const parsedExpiry =
      expirySeconds > 0 ? BigInt(Math.floor(Date.now() / 1000) + expirySeconds) : 0n

    setSubmitting(true)
    try {
      const funding = {
        token: tokenIn,
        account: address,
        vault: vaultAddress,
        amount: parsedFunding,
        call: { functionName: 'createPlan' as const, args: [{
            actionType,
            tokenIn,
            tokenOut: actionType === ActionType.DcaSwap ? tokenOut : zeroAddress,
            recipient: actionType === ActionType.DcaSwap ? address : (recipient as `0x${string}`),
            amountPerRun: parsedAmountPerRun,
            intervalSeconds: BigInt(intervalSec),
            startAt: 0n,
            maxRuns: parsedMaxRuns,
            expiresAt: parsedExpiry,
            maxSlippageBps: actionType === ActionType.DcaSwap ? slippageNum : 0,
            dailyCap: parsedDailyCap,
            swapPath: actionType === ActionType.DcaSwap ? swapPath : [],
            initialFunding: parsedFunding,
          },] },
      }
      const allowance = await preflightFunding(publicClient, funding)
      if (parsedFunding > 0n && allowance < parsedFunding) {
          setStepLabel(`Approving ${tokenInInfo.symbol}…`)
          const approveHash = await walletClient.writeContract({
            address: tokenIn,
            abi: ERC20_ABI,
            functionName: 'approve',
            args: [vaultAddress, parsedFunding],
            account: address,
            chain: qmsTestnet2Chain,
          })
          const receipt = await publicClient.waitForTransactionReceipt({ hash: approveHash })
          if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      }
      await verifyBeforeFundingWrite(publicClient, funding)

      setStepLabel('Creating plan on-chain…')
      const createHash = await walletClient.writeContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: 'createPlan',
        args: funding.call.args as any,
        account: address,
        chain: qmsTestnet2Chain,
      })

      const receipt = await publicClient.waitForTransactionReceipt({ hash: createHash })
      if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      onToast('Recurring plan created and locked on-chain.')
      wakeKeeper()
      await onCreated()
    } catch (err) {
      const msg = err instanceof Error ? (err as { shortMessage?: string }).shortMessage || err.message : 'Transaction failed'
      onToast(msg.slice(0, 140))
    } finally {
      setSubmitting(false)
      setStepLabel(null)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-serif-display text-2xl text-[color:var(--ink)]">Create Recurring Plan</h2>
          <p className="text-xs text-[color:var(--muted)]">
            Lock schedule, slippage floor, and spend caps on-chain. No keeper can redirect funds.
          </p>
        </div>

        <div className="glass-pill inline-flex p-1">
          <button
            type="button"
            onClick={() => setActionType(ActionType.DcaSwap)}
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium transition ${
              actionType === ActionType.DcaSwap ? 'bg-[color:var(--olive-deep)] text-[color:var(--paper)]' : 'text-[color:var(--muted)] hover:text-[color:var(--ink)]'
            }`}
          >
            <ArrowRightLeft size={13} />
            DCA Swap (Qwap)
          </button>
          <button
            type="button"
            onClick={() => setActionType(ActionType.RecurringSend)}
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium transition ${
              actionType === ActionType.RecurringSend ? 'bg-[color:var(--olive-deep)] text-[color:var(--paper)]' : 'text-[color:var(--muted)] hover:text-[color:var(--ink)]'
            }`}
          >
            <Send size={13} />
            Recurring Send
          </button>
        </div>
      </div>

      {isPqWallet && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[color:var(--rule)] bg-[#efe7d7] px-4 py-2.5 text-xs text-[color:var(--olive-deep)]">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[color:var(--olive)]" />
          <span>
            <strong>Post-Quantum Leaf Preservation:</strong> Sign once with your PQ Wallet to fund and lock this
            schedule. Automated runs execute permissionlessly without spending additional one-time LMS leaves.
          </span>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">Spend Token (Allowlisted)</label>
          <GlassSelect value={tokenIn} onChange={(v) => setTokenIn(v as `0x${string}`)} options={tokenOptions} />
        </div>

        {actionType === ActionType.DcaSwap ? (
          <div>
            <label className="label">Receive Token (Qwap)</label>
            <GlassSelect value={tokenOut} onChange={(v) => setTokenOut(v as `0x${string}`)} options={tokenOptions} />
          </div>
        ) : (
          <div>
            <label className="label">Locked Recipient Address</label>
            <input
              type="text"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="0x…"
              className="input font-mono text-xs"
            />
          </div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label">Amount Per Run ({tokenInInfo.symbol})</label>
          <input
            type="text"
            inputMode="decimal"
            value={amountPerRun}
            onChange={(e) => setAmountPerRun(e.target.value)}
            placeholder="10"
            className="input"
          />
        </div>

        <div>
          <label className="label">Interval</label>
          <GlassSelect value={intervalSec} onChange={setIntervalSec} options={INTERVAL_PRESETS} />
        </div>

        <div>
          <label className="label">Initial Funding ({tokenInInfo.symbol})</label>
          <input
            type="text"
            inputMode="decimal"
            value={initialFunding}
            onChange={(e) => setInitialFunding(e.target.value)}
            placeholder="50"
            className="input"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div>
          <label className="label">Max Runs (0 = ∞)</label>
          <input
            type="number"
            min="0"
            value={maxRuns}
            onChange={(e) => setMaxRuns(e.target.value)}
            placeholder="10"
            className="input"
          />
        </div>

        <div>
          <label className="label">Expiry (Days, opt.)</label>
          <input
            type="number"
            min="0"
            step="1"
            value={expiryDays}
            onChange={(e) => setExpiryDays(e.target.value)}
            placeholder="None"
            className="input"
          />
        </div>

        <div>
          <label className="label">Daily Cap (opt.)</label>
          <input
            type="text"
            inputMode="decimal"
            value={dailyCap}
            onChange={(e) => setDailyCap(e.target.value)}
            placeholder="Unlimited"
            className="input"
          />
        </div>

        {actionType === ActionType.DcaSwap ? (
          <div>
            <label className="label">Max Slippage (bps)</label>
            <input
              type="number"
              min="1"
              max="1000"
              value={maxSlippageBps}
              onChange={(e) => setMaxSlippageBps(e.target.value)}
              placeholder="100"
              className="input"
            />
          </div>
        ) : (
          <div className="flex items-end pb-2 text-xs text-[color:var(--muted)]">Direct transfer · 0 slippage</div>
        )}
      </div>

      {actionType === ActionType.DcaSwap && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#f3eddf] px-4 py-3 text-xs text-[color:var(--muted)]">
          <div className="flex items-center gap-2">
            <Sparkles size={14} className="text-[color:var(--olive)]" />
            <span>
              Qwap Route:{' '}
              <strong className="inline-flex flex-wrap items-center gap-1.5 text-[color:var(--ink)]">
                {swapPath.map((a, i) => {
                  const symbol = getTokenByAddress(a)?.symbol ?? a.slice(0, 6)
                  return (
                    <span key={`${a}-${i}`} className="inline-flex items-center gap-1.5">
                      {i > 0 ? <span className="text-[color:var(--muted)]">→</span> : null}
                      <TokenIcon symbol={getTokenByAddress(a)?.symbol} size={16} />
                      {symbol}
                    </span>
                  )
                })}
              </strong>
            </span>
          </div>
          <div>
            {quoteLoading ? (
              <span className="text-[color:var(--muted)]">Fetching live Qwap quote…</span>
            ) : quoteOut && minOutPreview ? (
              <span>
                Est. output:{' '}
                <strong className="inline-flex items-center gap-1.5 text-[color:var(--ink)]">
                  <TokenIcon symbol={tokenOutInfo.symbol} size={16} />
                  {formatTokenAmount(quoteOut, tokenOutInfo.decimals)} {tokenOutInfo.symbol}
                </strong>{' '}
                <span className="text-[color:var(--muted)]">
                  (min {formatTokenAmount(minOutPreview, tokenOutInfo.decimals)} @ {(slippageNum / 100).toFixed(2)}%)
                </span>
              </span>
            ) : (
              <span className="text-[color:var(--muted)]">Quote unavailable for this pair / amount</span>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="text-xs text-[color:var(--muted)]">
          Only you can pause, resume, cancel, or withdraw — withdraw works even when paused.
        </p>
        <button
          type="submit"
          disabled={submitting || !vaultAddress}
          className="btn"
        >
          {submitting
            ? stepLabel || 'Submitting…'
            : !vaultAddress
              ? 'Vault Deployment Pending'
              : 'Approve & Create Plan'}
        </button>
      </div>
    </form>
  )
}
