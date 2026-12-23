import { parseUnits } from 'viem'
import { prisma } from './db'
import { APP_LIMITS, CHAINS, WORKER, getRpcUrl } from './config'
import { runWaapCli, renderCommand } from './waapCli'
import { decryptToken } from './crypto'
import { isDryRun } from './env'
import { dailyTxCount, DailyLimitExceededError, releaseDailyTxSlot, reserveDailyTxSlot } from './dailyLimit'
import { assertApproveCalldataSafe, isRecipientAllowed } from './safety'
import type { ExecResult, TxRequest } from './types'

/**
 * THE single execution path. Every transaction the system makes goes through
 * here: app-level checks → privilege lookup → dry-run gate → waap-cli send-tx
 * (native Telegram approval may block up to ~5 min) → audit row.
 */
export async function executeAction(tx: TxRequest): Promise<ExecResult> {
  const chain = CHAINS[tx.chainId]
  const action = await prisma.action.create({
    data: {
      ruleId: tx.ruleId,
      type: tx.actionType,
      status: 'executing',
      chainId: tx.chainId,
      summary: tx.summary,
      usdValue: tx.usdValue,
    },
  })
  // strip giant calldata blobs out of stored errors (they wreck the UI and DB)
  const tidy = (err?: string | null) =>
    err == null ? err : (err.replace(/0x[0-9a-fA-F]{120,}/g, '0x…<calldata omitted>…').slice(0, 400) + (err.length > 400 ? ' …' : ''))
  const fail = async (status: string, error: string): Promise<ExecResult> => {
    await prisma.action.update({ where: { id: action.id }, data: { status, error: tidy(error) } })
    return { status: status as ExecResult['status'], error, actionId: action.id, usedPrivilege: false }
  }

  // ---- (a) app-level checks: defense in depth ABOVE WaaP's policy engine ----
  if (!chain) return fail('error', `Unknown chainId ${tx.chainId}`)
  const isSui = chain.family === 'sui'
  const rpc = getRpcUrl(tx.chainId)
  // EVM requires an explicit RPC; Sui falls back to waap-cli's getFullnodeUrl()
  if (!rpc && !isSui) return fail('error', `Missing RPC env var ${chain.rpcEnvVar} — always pass --rpc explicitly`)
  if (isSui && tx.data) return fail('error', 'Sui supports plain sends only (no calldata)')

  // Fail CLOSED on unknown value: usdValue is amount × price, and price is 0
  // when the feed is down/rate-limited. A value-moving tx with usdValue 0/NaN
  // must NOT slip past the per-tx cap as if it were $0. 'approve' moves no
  // funds (zero-value allowance call) and is exempt.
  const movesValue = tx.actionType !== 'approve'
  if (movesValue && !(tx.usdValue > 0)) {
    return fail('skipped', 'App limit: USD value unknown (price feed unavailable) — failing closed instead of treating as $0')
  }
  if (tx.usdValue > APP_LIMITS.maxTxUsd) {
    return fail('skipped', `App limit: tx ~$${tx.usdValue.toFixed(2)} exceeds per-tx max $${APP_LIMITS.maxTxUsd}`)
  }
  const dailyCount = await dailyTxCount()
  if (dailyCount >= APP_LIMITS.maxDailyTxCount) {
    return fail('skipped', `App limit: daily tx count ${dailyCount} >= ${APP_LIMITS.maxDailyTxCount}`)
  }
  const toLower = tx.to.toLowerCase()
  const contractOk = APP_LIMITS.contractWhitelist.some((a) => a.toLowerCase() === toLower)
  if (tx.data && !contractOk) {
    return fail('skipped', `App limit: contract ${tx.to} not in contractWhitelist`)
  }
  if (!tx.data && !isRecipientAllowed(tx.to)) {
    return fail(
      'skipped',
      `App limit: recipient ${tx.to} not in recipientWhitelist (empty whitelist rejects sends unless ALLOW_ANY_RECIPIENT=true)`
    )
  }
  // ERC-20 approve: tx.to is the token (whitelisted). The spender lives in
  // calldata and MUST be a known router/diamond — a compromised quote must
  // not be able to approve an arbitrary address.
  try {
    assertApproveCalldataSafe(tx.chainId, tx.data, tx.actionType)
  } catch (e: any) {
    return fail('skipped', `App limit: ${e?.message ?? e}`)
  }

  // ---- (b) find a valid Privilege for this chain + recipient ----
  let privilege: { id: string; token: string; cap: number } | null = null
  const now = new Date()
  const candidates = await prisma.privilege.findMany({
    where: { chainId: tx.chainId, revoked: false, exhausted: false, expiresAt: { gt: now } },
    orderBy: { expiresAt: 'asc' },
  })
  for (const p of candidates) {
    const allowed: string[] = JSON.parse(p.allowedAddresses)
    const addressOk = allowed.length === 0 || allowed.some((a) => a.toLowerCase() === toLower)
    const budgetOk = p.spentUsd + tx.usdValue <= parseFloat(p.amountUsd)
    if (addressOk && budgetOk) {
      try {
        privilege = { id: p.id, token: decryptToken(p.encryptedToken), cap: parseFloat(p.amountUsd) }
        break
      } catch (e) {
        console.error(`[executeAction] failed to decrypt privilege ${p.id}:`, e)
      }
    }
  }

  // ---- build the waap-cli command ----
  const args = ['send-tx', '--to', tx.to, '--chain', chain.waapChain]
  if (rpc) args.push('--rpc', rpc)
  if (tx.valueEth && tx.valueEth !== '0') {
    // EVM --value is in native units (ETH); Sui --value is in MIST (1 SUI = 1e9)
    const value = isSui ? parseUnits(tx.valueEth, 9).toString() : tx.valueEth
    args.push('--value', value)
  }
  if (tx.data) args.push('--data', tx.data)
  if (privilege) args.push('--permission-token', privilege.token)

  const auditArgs = privilege
    ? args.map((a) => (a === privilege!.token ? '<privilege-token>' : a))
    : args
  const commandForAudit = renderCommand(auditArgs)

  // ---- (c) dry-run gate ----
  if (isDryRun()) {
    console.log(`[DRY_RUN] WOULD EXECUTE: ${commandForAudit}`)
    await prisma.action.update({
      where: { id: action.id },
      data: { status: 'dry_run', command: commandForAudit, privilegeId: privilege?.id },
    })
    return { status: 'dry_run', actionId: action.id, usedPrivilege: !!privilege }
  }

  // ---- atomically RESERVE a daily-tx slot BEFORE sending so concurrent rules
  // cannot both pass maxDailyTxCount. Released below if the send does not land. ----
  try {
    await reserveDailyTxSlot(action.id)
  } catch (e) {
    if (e instanceof DailyLimitExceededError) {
      return fail('skipped', e.message)
    }
    throw e
  }

  // ---- atomically RESERVE the privilege budget BEFORE sending, so two worker
  // instances can never both spend the same grant past its cap. The guarded
  // updateMany only succeeds if the budget is still available; the reservation
  // is released below if the send doesn't actually go through. ----
  let reservedPrivilegeId: string | null = null
  if (privilege) {
    const r = await prisma.privilege.updateMany({
      where: { id: privilege.id, revoked: false, exhausted: false, spentUsd: { lte: privilege.cap - tx.usdValue } },
      data: { spentUsd: { increment: tx.usdValue } },
    })
    if (r.count === 1) {
      reservedPrivilegeId = privilege.id
    } else {
      // budget vanished (concurrent spend / revoked) → drop the privilege and
      // fall back to the normal approval path
      const i = args.indexOf('--permission-token')
      if (i >= 0) args.splice(i, 2)
      privilege = null
    }
  }
  const releaseReservation = async () => {
    if (reservedPrivilegeId) {
      await prisma.privilege
        .update({ where: { id: reservedPrivilegeId }, data: { spentUsd: { decrement: tx.usdValue } } })
        .catch((e) => console.error('[executeAction] failed to release privilege reservation:', e))
      reservedPrivilegeId = null
    }
  }

  // ---- (d) execute. Without a privilege the CLI may block up to 5 min on
  // the user's native Telegram Approve/Deny (t.me/waap_xyz_bot). ----
  if (!privilege) {
    await prisma.action.update({ where: { id: action.id }, data: { status: 'awaiting_approval', command: commandForAudit } })
  }
  let result: Awaited<ReturnType<typeof runWaapCli>>
  try {
    result = await runWaapCli(args, { timeoutMs: WORKER.sendTxTimeoutMs })
  } catch (e) {
    await releaseReservation()
    await releaseDailyTxSlot(action.id)
    throw e
  }

  if (result.ok) {
    const txHash: string | undefined =
      result.json?.txHash ?? result.json?.transactionHash ?? result.json?.hash ?? result.json?.digest
    // budget already reserved above — nothing to increment here
    await prisma.action.update({
      where: { id: action.id },
      data: { status: 'executed', txHash, command: commandForAudit, privilegeId: privilege?.id },
    })
    return { status: 'executed', txHash, actionId: action.id, usedPrivilege: !!privilege }
  }

  // Privilege failed (expired / cap exceeded)? Mark it and fall back to the
  // normal approval path once.
  if (privilege && /expir|exceed|cap|limit|invalid.*token|privilege/i.test(result.error ?? '')) {
    await releaseReservation() // the tx didn't go through — give the budget back
    await prisma.privilege.update({ where: { id: privilege.id }, data: { exhausted: true } })
    await prisma.action.update({
      where: { id: action.id },
      data: { status: 'awaiting_approval', error: `Privilege fallback: ${tidy(result.error)}` },
    })
    const plainArgs = args.filter((a, i) => !(a === '--permission-token' || args[i - 1] === '--permission-token'))
    const retry = await runWaapCli(plainArgs, { timeoutMs: WORKER.sendTxTimeoutMs })
    if (retry.ok) {
      const txHash = retry.json?.txHash ?? retry.json?.transactionHash ?? retry.json?.hash
      await prisma.action.update({
        where: { id: action.id },
        data: { status: 'executed', txHash, command: renderCommand(plainArgs) },
      })
      return { status: 'executed', txHash, actionId: action.id, usedPrivilege: false }
    }
    await releaseDailyTxSlot(action.id)
    const status = retry.failure === 'denied' ? 'denied' : retry.failure === 'timeout' ? 'timeout' : 'error'
    await prisma.action.update({ where: { id: action.id }, data: { status, error: tidy(retry.error) } })
    return { status, error: retry.error, actionId: action.id, usedPrivilege: false }
  }

  await releaseReservation() // send failed/denied/timed out — give the budget back
  await releaseDailyTxSlot(action.id)
  const status = result.failure === 'denied' ? 'denied' : result.failure === 'timeout' ? 'timeout' : 'error'
  await prisma.action.update({
    where: { id: action.id },
    data: { status, error: tidy(result.error), command: commandForAudit },
  })
  return { status, error: result.error, actionId: action.id, usedPrivilege: !!privilege }
}
