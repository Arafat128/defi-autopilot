import parser from 'cron-parser'
import { parseUnits } from 'viem'
import {
  prisma, executeAction, getToken, parseAmountUsd,
  buildUniswapSwap, CHAINS, isDryRun,
  getLifiQuote, lifiTokenAddress, buildApproveIfNeeded,
} from './ruleHelpers'
import { getPrices } from './prices'
import { notify } from './notify'
import type { TxRequest } from '@autopilot/core'

type Rule = Awaited<ReturnType<typeof prisma.rule.findMany>>[number]

// Errors from RPCs/viem can embed entire transaction calldata — useless noise
// that bloats the DB and the UI. Keep the human-readable head.
function truncateError(err: string, max = 300): string {
  const clean = err.replace(/0x[0-9a-fA-F]{120,}/g, '0x…<calldata omitted>…')
  return clean.length > max ? clean.slice(0, max) + ' …' : clean
}

// Pause a scheduled rule after this many consecutive failures (prevents a
// broken every-minute rule from hammering forever).
const MAX_CONSECUTIVE_FAILURES = 5

/** Resolve a rule into one or more TxRequests and run them via executeAction. */
async function runRule(rule: Rule, agentEvm: string, prices: Map<string, number>): Promise<void> {
  // idempotency: mark executing FIRST so a crash/restart never double-fires
  const claimed = await prisma.rule.updateMany({
    where: { id: rule.id, status: { in: ['active'] } },
    data: { status: 'executing' },
  })
  if (claimed.count === 0) return

  const summaryBase =
    rule.action === 'send'
      ? `send ${rule.amount} ${rule.tokenIn ?? CHAINS[rule.chainId]?.nativeSymbol ?? 'ETH'} → ${rule.toAddress}`
      : `${rule.action} ${rule.amount} ${rule.tokenIn} → ${rule.tokenOut}` +
        (rule.action === 'bridge' ? ` (chain ${rule.chainId} → ${rule.toChainId})` : '')

  try {
    await notify(`🤖 Rule triggered: ${rule.type} — ${summaryBase}`)
    let usd = parseAmountUsd(rule, prices)
    const txs: TxRequest[] = []

    if (rule.action === 'send') {
      txs.push({
        chainId: rule.chainId,
        to: rule.toAddress!,
        valueEth: rule.amount,
        usdValue: usd,
        summary: summaryBase,
        ruleId: rule.id,
        actionType: 'send',
      })
    } else if (rule.action === 'swap' || rule.action === 'bridge') {
      const chain = CHAINS[rule.chainId]
      if (!chain) throw new Error(`Unknown chain ${rule.chainId}`)
      if (chain.family === 'sui') throw new Error('Sui supports send only — swaps/bridges are EVM-only (LI.FI)')

      if (!chain.testnet) {
        // ---- MAINNET: swaps AND bridges route through LI.FI ----
        const tokenIn = getToken(rule.chainId, rule.tokenIn!)
        if (!tokenIn) throw new Error(`Unknown token ${rule.tokenIn} on chain ${rule.chainId}`)
        const toChainId = rule.action === 'bridge' ? rule.toChainId! : rule.chainId
        const tokenOut = getToken(toChainId, rule.tokenOut!)
        const fromAmount = parseUnits(rule.amount, tokenIn.decimals)

        const quote = await getLifiQuote({
          fromChainId: rule.chainId,
          toChainId,
          fromToken: lifiTokenAddress(tokenIn.address),
          // fall back to the symbol if the dest token isn't in our config — LI.FI accepts symbols
          toToken: tokenOut ? lifiTokenAddress(tokenOut.address) : rule.tokenOut!,
          fromAmount: fromAmount.toString(),
          fromAddress: agentEvm,
        })
        if (quote.estimateUsd > 0) usd = quote.estimateUsd

        if (tokenIn.address !== 'native' && quote.approvalAddress) {
          // getLifiQuote already rejects a non-allowlisted approvalAddress;
          // buildApproveIfNeeded checks again before encoding approve().
          const approve = await buildApproveIfNeeded({
            chainId: rule.chainId,
            owner: agentEvm,
            token: tokenIn.address,
            spender: quote.approvalAddress,
            amount: fromAmount,
          })
          if (approve) {
            txs.push({ ...approve, usdValue: 0, summary: `approve ${rule.tokenIn} for LI.FI (${quote.tool})`, ruleId: rule.id, actionType: 'approve' })
          }
        }
        txs.push({ ...quote.tx, usdValue: usd, summary: `${summaryBase} via LI.FI/${quote.tool} [MAINNET]`, ruleId: rule.id, actionType: rule.action })
      } else if (rule.action === 'swap') {
        // ---- TESTNET swap: direct Uniswap v3 (Sepolia demo path) ----
        const plan = await buildUniswapSwap({
          chainId: rule.chainId,
          agentAddress: agentEvm,
          tokenInSymbol: rule.tokenIn!,
          tokenOutSymbol: rule.tokenOut!,
          amount: rule.amount,
        })
        if (plan.approveTx) {
          txs.push({ ...plan.approveTx, usdValue: 0, summary: `approve ${rule.tokenIn} for router`, ruleId: rule.id, actionType: 'approve' })
        }
        txs.push({ ...plan.swapTx, usdValue: usd, summary: summaryBase, ruleId: rule.id, actionType: 'swap' })
      } else {
        // ---- TESTNET bridge: simulation only (LI.FI doesn't cover testnets).
        // This is NOT an error — pick a MAINNET chain for real bridging. ----
        await prisma.action.create({
          data: {
            ruleId: rule.id,
            type: 'bridge',
            status: 'skipped',
            chainId: rule.chainId,
            summary: `${summaryBase} — bridging is not available on testnets (LI.FI has no testnet routes). Use a MAINNET chain to bridge for real.`,
            usdValue: usd,
          },
        })
        await finishRule(rule, 'testnet bridge: simulation only')
        return
      }
    }

    for (const tx of txs) {
      const result = await executeAction(tx)
      const label = result.usedPrivilege ? ' [privilege]' : ''
      if (result.status === 'executed') {
        await notify(`✅ Executed${label}: ${tx.summary}\nTx: ${result.txHash}`)
      } else if (result.status === 'dry_run') {
        console.log(`[rules] DRY RUN ok for rule ${rule.id}: ${tx.summary}`)
      } else if (result.status === 'denied') {
        await notify(`⛔ Denied in Telegram: ${tx.summary}`)
        await failRule(rule, `denied: ${result.error}`)
        return
      } else if (result.status === 'timeout') {
        await notify(`⏱️ Approval timed out (5 min): ${tx.summary}`)
        await failRule(rule, `timeout: ${result.error}`)
        return
      } else if (result.status !== 'skipped') {
        await notify(`❌ Error: ${tx.summary}\n${result.error}`)
        await failRule(rule, result.error ?? 'unknown error')
        return
      } else {
        console.log(`[rules] skipped by app limits: ${result.error}`)
        await failRule(rule, result.error ?? 'skipped by app limits')
        return
      }
    }
    await finishRule(rule, null)
  } catch (e: any) {
    console.error(`[rules] rule ${rule.id} failed:`, e)
    await failRule(rule, String(e?.message ?? e))
    await notify(`❌ Rule error: ${summaryBase}\n${String(e?.message ?? e)}`)
  }
}

async function finishRule(rule: Rule, note: string | null): Promise<void> {
  const data: any = { lastRunAt: new Date(), lastError: note, failCount: 0 }
  if (rule.type === 'scheduled' && rule.cron) {
    data.status = 'active'
    data.nextRunAt = parser.parseExpression(rule.cron).next().toDate()
  } else {
    data.status = 'completed' // limit orders & instants are one-shot
  }
  await prisma.rule.update({ where: { id: rule.id }, data })
}

async function failRule(rule: Rule, error: string): Promise<void> {
  const failCount = (rule.failCount ?? 0) + 1
  const data: any = { lastRunAt: new Date(), lastError: truncateError(error), failCount }
  if (rule.type === 'scheduled' && rule.cron) {
    if (failCount >= MAX_CONSECUTIVE_FAILURES) {
      data.status = 'paused' // auto-pause: don't hammer a broken rule forever
      data.lastError = `auto-paused after ${failCount} consecutive failures — ${data.lastError}`
      await notify(`⏸️ Rule auto-paused after ${failCount} failures: ${rule.action} ${rule.amount} ${rule.tokenIn ?? ''}`)
    } else {
      data.status = 'active' // scheduled rules keep their schedule after a failure
      data.nextRunAt = parser.parseExpression(rule.cron).next().toDate()
    }
  } else {
    data.status = 'error'
  }
  await prisma.rule.update({ where: { id: rule.id }, data })
}

export async function processRules(agentEvm: string): Promise<void> {
  const rules = await prisma.rule.findMany({ where: { status: 'active' } })
  if (rules.length === 0) return

  // one price fetch per loop, covering every limit order + USD estimation
  const ids = new Set<string>(['ethereum'])
  for (const r of rules) {
    if (r.priceTokenId) ids.add(r.priceTokenId)
    const tIn = r.tokenIn && getToken(r.chainId, r.tokenIn)
    if (tIn) ids.add(tIn.coingeckoId)
    const native = CHAINS[r.chainId]?.coingeckoNativeId
    if (native) ids.add(native)
  }
  const prices = await getPrices([...ids])

  const now = new Date()
  for (const rule of rules) {
    try {
      if (rule.type === 'instant') {
        await runRule(rule, agentEvm, prices)
      } else if (rule.type === 'scheduled' && rule.cron) {
        const due = rule.nextRunAt ?? parser.parseExpression(rule.cron).next().toDate()
        if (!rule.nextRunAt) {
          await prisma.rule.update({ where: { id: rule.id }, data: { nextRunAt: due } })
        } else if (due <= now) {
          await runRule(rule, agentEvm, prices)
        }
      } else if (rule.type === 'limit_order' && rule.priceTokenId && rule.targetPrice != null) {
        const price = prices.get(rule.priceTokenId)
        if (price == null) continue
        const crossed =
          rule.direction === 'above' ? price >= rule.targetPrice : price <= rule.targetPrice
        if (crossed) {
          console.log(`[rules] limit order ${rule.id}: ${rule.priceTokenId} $${price} crossed ${rule.direction} $${rule.targetPrice}${isDryRun() ? ' (DRY RUN)' : ''}`)
          await runRule(rule, agentEvm, prices)
        }
      }
    } catch (e) {
      console.error(`[rules] evaluation error for ${rule.id}:`, e)
    }
  }
}
