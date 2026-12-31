'use client'

import { useState } from 'react'
import { Pause, Play, XCircle, ArrowDownToLine, PlusCircle, Zap, ArrowRight } from 'lucide-react'
import {
  ActionType,
  ERC20_ABI,
  PlanStatus,
  RECURRING_VAULT_ABI,
  computeMinAmountOut,
  formatInterval,
  formatTokenAmount,
  getTokenByAddress,
  planStatusLabel,
  qmsTestnet2Chain,
  type OnChainPlan,
} from '@qms/core'
import { useWallet } from '@/lib/wallet'
import { fetchQwapQuote } from '@/lib/vault'
import { preflightFunding, verifyBeforeFundingWrite } from '@/lib/fundingPreflight'
import { bufferedExecuteGas } from '@/lib/executeGas'
import { formatCountdown } from '@/lib/countdown'
import { getPlanViewState } from '@/lib/planState'
import { parseTokenAmountStrict } from '@/lib/planInput'
import TokenIcon from '@/components/TokenIcon'

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`
}

function formatRunTime(unixSec: bigint) {
  const ms = Number(unixSec) * 1000
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  return new Date(ms).toLocaleString()
}

export default function PlanCard({
  plan,
  vaultAddress,
  onChanged,
  onToast,
  nowSec = null,
  vaultPaused = false,
}: {
  plan: OnChainPlan
  vaultAddress: `0x${string}`
  onChanged: () => Promise<void>
  onToast: (msg: string) => void
  nowSec?: number | null
  vaultPaused?: boolean
}) {
  const { publicClient, address, isCorrectChain, getWalletClient, switchToQms } = useWallet()
  const [busy, setBusy] = useState<string | null>(null)
  const [fundInput, setFundInput] = useState('')
  const [showFund, setShowFund] = useState(false)

  const tokenIn = getTokenByAddress(plan.tokenIn)
  const tokenOut = getTokenByAddress(plan.tokenOut)
  const isOwner = Boolean(address && address.toLowerCase() === plan.owner.toLowerCase())
  const statusText = planStatusLabel(plan.status)

  const view = getPlanViewState(plan, nowSec, address)
  const { isCompleted, isExpired, isFinished, canManage, showCountdown, dailyCapReached } = view
  const remaining = nowSec === null ? null : Number(plan.nextRunAt) - nowSec
  const isDueNow = remaining !== null && remaining <= 0
  const isUrgent = remaining !== null && remaining <= 60
  const insufficientBalance = plan.balance < plan.amountPerRun
  let countdownText = 'Next run in --:--'
  if (remaining !== null) {
    if (remaining > 0) {
      countdownText = `${isUrgent ? 'Due in' : 'Next run in'} ${formatCountdown(remaining)}`
    } else if (vaultPaused) {
      countdownText = 'Due now · Vault paused'
    } else if (insufficientBalance) {
      countdownText = 'Due now · Needs funding'
    } else if (dailyCapReached) {
      countdownText = 'Daily cap reached · resumes after daily reset'
    } else {
      countdownText = 'Due now · Keeper running…'
    }
  }
  const countdownClass = isDueNow
    ? 'border border-emerald-300/30 bg-[#e5edd6] text-[color:var(--olive-deep)]'
    : isUrgent
      ? 'border border-[#c9b48a] bg-[#f3e6c8] text-[#6a4b16]'
      : 'border border-[color:var(--rule)] bg-[#efe7d7] text-[color:var(--olive-deep)]'

  const ensureReady = async () => {
    if (!address) {
      onToast('Connect your wallet first.')
      return null
    }
    if (!isCorrectChain) {
      const ok = await switchToQms()
      if (!ok) {
        onToast('Switch to QMS Testnet 2 to continue.')
        return null
      }
    }
    const wc = getWalletClient()
    if (!wc) {
      onToast('Wallet client unavailable.')
      return null
    }
    return wc
  }

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    try {
      await fn()
      await onChanged()
    } catch (err) {
      const msg =
        err instanceof Error ? (err as { shortMessage?: string }).shortMessage || err.message : 'Transaction failed'
      onToast(msg.slice(0, 140))
    } finally {
      setBusy(null)
    }
  }

  const handleFund = () =>
    runAction('Funding…', async () => {
      const wc = await ensureReady()
      if (!wc || !address) return
      const parsed = parseTokenAmountStrict(fundInput.trim() || '0', tokenIn?.decimals ?? 18, 'Funding amount')
      if (!parsed.ok) {
        onToast(parsed.error)
        return
      }
      const amount = parsed.value
      if (amount <= 0n) {
        onToast('Enter a positive funding amount.')
        return
      }
      const funding = {
        token: plan.tokenIn,
        account: address,
        vault: vaultAddress,
        amount,
        call: { functionName: 'fundPlan' as const, args: [plan.planId, amount] },
      }
      const allowance = await preflightFunding(publicClient, funding)
      if (allowance < amount) {
        const approveTx = await wc.writeContract({
          address: plan.tokenIn,
          abi: ERC20_ABI,
          functionName: 'approve',
          args: [vaultAddress, amount],
          account: address,
          chain: qmsTestnet2Chain,
        })
        const receipt = await publicClient.waitForTransactionReceipt({ hash: approveTx })
        if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      }
      await verifyBeforeFundingWrite(publicClient, funding)
      const hash = await wc.writeContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: 'fundPlan',
        args: [plan.planId, amount],
        account: address,
        chain: qmsTestnet2Chain,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      setFundInput('')
      setShowFund(false)
      onToast(`Funded Plan #${plan.planId.toString()}.`)
    })

  const handlePauseResume = () =>
    runAction(plan.status === PlanStatus.Active ? 'Pausing…' : 'Resuming…', async () => {
      const wc = await ensureReady()
      if (!wc || !address) return
      const fnName = plan.status === PlanStatus.Active ? 'pausePlan' : 'resumePlan'
      const hash = await wc.writeContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: fnName,
        args: [plan.planId],
        account: address,
        chain: qmsTestnet2Chain,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      onToast(`Plan #${plan.planId.toString()} ${plan.status === PlanStatus.Active ? 'paused' : 'resumed'}.`)
    })

  const handleWithdrawAll = () =>
    runAction('Withdrawing…', async () => {
      const wc = await ensureReady()
      if (!wc || !address) return
      if (plan.balance <= 0n) {
        onToast('Plan balance is already zero.')
        return
      }
      const hash = await wc.writeContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: 'withdrawPlan',
        args: [plan.planId, plan.balance],
        account: address,
        chain: qmsTestnet2Chain,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      onToast(`Withdrew full balance from Plan #${plan.planId.toString()}.`)
    })

  const handleCancel = () =>
    runAction('Cancelling…', async () => {
      const wc = await ensureReady()
      if (!wc || !address) return
      const hash = await wc.writeContract({
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: 'cancelPlan',
        args: [plan.planId],
        account: address,
        chain: qmsTestnet2Chain,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      onToast(`Cancelled Plan #${plan.planId.toString()} and refunded remaining balance.`)
    })

  const handleExecuteNow = () =>
    runAction('Executing…', async () => {
      const wc = await ensureReady()
      if (!wc || !address) return
      let minAmountOutHint = 0n
      if (plan.actionType === ActionType.DcaSwap) {
        const expected = await fetchQwapQuote(publicClient, plan.amountPerRun, plan.swapPath)
        if (!expected || expected <= 0n) {
          onToast('Live Qwap quote unavailable right now.')
          return
        }
        minAmountOutHint = computeMinAmountOut(expected, plan.maxSlippageBps)
        if (minAmountOutHint <= 0n) {
          onToast('Computed minimum output is zero; quote is too small.')
          return
        }
      }
      const executeRequest = {
        address: vaultAddress,
        abi: RECURRING_VAULT_ABI,
        functionName: 'execute' as const,
        args: [plan.planId, minAmountOutHint] as const,
        account: address,
      }
      const gas = bufferedExecuteGas(await publicClient.estimateContractGas(executeRequest))
      const hash = await wc.writeContract({
        ...executeRequest,
        chain: qmsTestnet2Chain,
        gas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
      onToast(`Executed Plan #${plan.planId.toString()} on-chain.`)
    })

  const statusBadgeText = isCompleted ? 'Completed' : isExpired ? 'Expired' : statusText
  const statusBadgeClass = isCompleted
    ? 'border border-emerald-300/30 bg-[#e5edd6] text-[color:var(--olive-deep)]'
    : isExpired
      ? 'border border-[color:var(--rule)] bg-[#efe7d7] text-[color:var(--muted)]'
      : plan.status === PlanStatus.Active
      ? 'bg-[#e5edd6] text-[color:var(--olive-deep)]'
      : plan.status === PlanStatus.Paused
        ? 'bg-[#f3e6c8] text-[#6a4b16]'
        : 'bg-[#efe7d7] text-[color:var(--muted)]'

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-[color:var(--muted)]">Plan #{plan.planId.toString()}</span>
            <span className={`badge ${statusBadgeClass}`}>{statusBadgeText}</span>
            {showCountdown ? (
              <span
                className={`badge inline-flex items-center gap-1.5 tabular-nums ${countdownClass}`}
                role="timer"
                aria-live="off"
                title={`Next scheduled run: ${formatRunTime(plan.nextRunAt)}`}
              >
                {isUrgent && (
                  <span className="relative flex h-2 w-2" aria-hidden="true">
                    <span
                      className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${
                        isDueNow ? 'bg-[color:var(--olive)]' : 'bg-[#b0893e]'
                      }`}
                    />
                    <span
                      className={`relative inline-flex h-2 w-2 rounded-full ${
                        isDueNow ? 'bg-[color:var(--olive)]' : 'bg-[#b0893e]'
                      }`}
                    />
                  </span>
                )}
                <span className="font-mono">{countdownText}</span>
              </span>
            ) : (
              plan.isDue && <span className="badge bg-[#efe7d7] text-[color:var(--olive)]">Due Now</span>
            )}
            <span className="badge bg-[#efe7d7] text-[color:var(--muted)]">
              {plan.actionType === ActionType.DcaSwap ? 'DCA Swap' : 'Recurring Send'}
            </span>
          </div>

          <h3 className="mt-2 flex flex-wrap items-center gap-2 text-lg font-medium text-[color:var(--ink)]">
            <span className="inline-flex items-center gap-1.5">
              <TokenIcon symbol={tokenIn?.symbol} size={18} />
              {formatTokenAmount(plan.amountPerRun, plan.tokenIn)} {tokenIn?.symbol ?? shortAddr(plan.tokenIn)}
            </span>
            <ArrowRight size={15} className="text-[color:var(--muted)]" />
            <span className="inline-flex items-center gap-1.5">
              {plan.actionType === ActionType.DcaSwap ? (
                <>
                  <TokenIcon symbol={tokenOut?.symbol} size={18} />
                  {tokenOut?.symbol ?? shortAddr(plan.tokenOut)}
                </>
              ) : (
                shortAddr(plan.recipient)
              )}
            </span>
            <span className="text-xs font-normal text-[color:var(--muted)]">every {formatInterval(plan.intervalSeconds)}</span>
          </h3>
        </div>

        <div className="text-right">
          <div className="text-[11px] uppercase tracking-widest text-[color:var(--muted)]">Vault Balance</div>
          <div className="inline-flex items-center justify-end gap-1.5 font-mono text-base text-[color:var(--ink)]">
            <TokenIcon symbol={tokenIn?.symbol} size={16} />
            {formatTokenAmount(plan.balance, plan.tokenIn)} {tokenIn?.symbol ?? ''}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#f3eddf] px-4 py-3 text-xs sm:grid-cols-4">
        <div>
          <div className="text-[color:var(--muted)]">Runs</div>
          <div className="mt-0.5 font-mono text-[color:var(--ink)]">
            {plan.runsCompleted.toString()} / {plan.maxRuns === 0n ? '∞' : plan.maxRuns.toString()}
          </div>
        </div>
        <div>
          <div className="text-[color:var(--muted)]">Next Run</div>
          <div className="mt-0.5 text-[color:var(--ink)]">{formatRunTime(plan.nextRunAt)}</div>
        </div>
        <div>
          <div className="text-[color:var(--muted)]">Slippage / Cap</div>
          <div className="mt-0.5 font-mono text-[color:var(--ink)]">
            {plan.actionType === ActionType.DcaSwap ? `${(plan.maxSlippageBps / 100).toFixed(2)}%` : '0%'} ·{' '}
            {plan.dailyCap === 0n ? 'No cap' : `${formatTokenAmount(plan.dailyCap, plan.tokenIn)}/d`}
          </div>
        </div>
        <div>
          <div className="text-[color:var(--muted)]">Owner</div>
          <div className="mt-0.5 font-mono text-[color:var(--muted)]">{shortAddr(plan.owner)}</div>
        </div>
      </div>

      {showFund && canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            inputMode="decimal"
            value={fundInput}
            onChange={(e) => setFundInput(e.target.value)}
            placeholder={`Amount in ${tokenIn?.symbol ?? 'tokens'}`}
            className="input max-w-[14rem]"
          />
          <button type="button" disabled={Boolean(busy)} onClick={() => void handleFund()} className="btn text-xs">
            {busy === 'Funding…' ? 'Funding…' : 'Approve & Fund'}
          </button>
          <button type="button" onClick={() => setShowFund(false)} className="btn-secondary text-xs">
            Close
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
          {plan.isDue &&
            !isFinished &&
            plan.status !== PlanStatus.Cancelled &&
            (plan.actionType !== ActionType.DcaSwap || isOwner) && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handleExecuteNow()}
              className="btn text-xs"
            >
              <Zap size={13} />
              {busy === 'Executing…' ? 'Executing…' : 'Run Due Plan'}
            </button>
          )}

          {canManage && (
            <>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => setShowFund((v) => !v)}
                className="btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <PlusCircle size={13} />
                Fund
              </button>

              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handlePauseResume()}
                className="btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                {plan.status === PlanStatus.Active ? <Pause size={13} /> : <Play size={13} />}
                {plan.status === PlanStatus.Active ? 'Pause' : 'Resume'}
              </button>

              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleCancel()}
                className="btn-danger inline-flex items-center gap-1.5"
              >
                <XCircle size={13} />
                Cancel
              </button>
            </>
          )}

          {isOwner && plan.balance > 0n && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handleWithdrawAll()}
              className="btn-secondary inline-flex items-center gap-1.5 text-xs"
              title="Withdraw always works, even while paused, completed, expired, or cancelled"
            >
              <ArrowDownToLine size={13} />
              {busy === 'Withdrawing…' ? 'Withdrawing…' : 'Withdraw'}
            </button>
          )}
      </div>
    </div>
  )
}
