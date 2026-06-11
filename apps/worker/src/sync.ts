import { createPublicClient, http, formatEther, formatUnits, erc20Abi } from 'viem'
import { prisma, setSetting, getSetting, runWaapCli, CHAINS, TOKENS, getRpcUrl } from '@autopilot/core'
import { getPrices } from './prices'

/** Ensure the CLI session is alive: whoami → on failure, login with env creds.
 *  Never reads ~/.waap-cli/session.json directly. */
export async function ensureLogin(): Promise<{ evm: string; sui?: string }> {
  let who = await runWaapCli(['whoami'])
  if (!who.ok) {
    const email = process.env.AGENT_EMAIL
    const password = process.env.AGENT_PASSWORD
    if (!email || !password) {
      throw new Error('waap-cli session invalid and AGENT_EMAIL/AGENT_PASSWORD not set in .env')
    }
    console.log('[sync] session invalid — logging in with env credentials')
    const login = await runWaapCli(['login', '--email', email, '--password', password], { timeoutMs: 120_000 })
    if (!login.ok) throw new Error(`waap-cli login failed: ${login.error}`)
    who = await runWaapCli(['whoami'])
    if (!who.ok) throw new Error(`whoami still failing after login: ${who.error}`)
  }
  const evm: string = who.json.evmWalletAddress ?? who.json.EvmWalletAddress
  const sui: string | undefined = who.json.suiWalletAddress ?? who.json.SuiWalletAddress
  if (!evm) throw new Error(`Could not parse whoami output: ${who.raw}`)

  await prisma.user.upsert({
    where: { evmAddress: evm },
    create: { evmAddress: evm, suiAddress: sui },
    update: { suiAddress: sui },
  })
  await setSetting('agent.addresses', JSON.stringify({ evm, sui }))
  return { evm, sui }
}

/** Sync `policy get --json` snapshot into Settings for the dashboard,
 *  and apply any pending daily-limit change the dashboard requested. */
export async function syncPolicy(): Promise<void> {
  const pendingLimit = await getSetting('policy.pendingDailyLimit')
  if (pendingLimit) {
    console.log(`[sync] applying daily spend limit: $${pendingLimit}`)
    const set = await runWaapCli(['policy', 'set', '--daily-spend-limit', pendingLimit], { timeoutMs: 6 * 60_000 })
    await prisma.action.create({
      data: {
        type: 'policy_set',
        status: set.ok ? 'executed' : set.failure === 'denied' ? 'denied' : set.failure === 'timeout' ? 'timeout' : 'error',
        chainId: 0,
        summary: `Set daily spend limit to $${pendingLimit}`,
        error: set.ok ? null : set.error,
      },
    })
    await prisma.setting.delete({ where: { key: 'policy.pendingDailyLimit' } }).catch(() => {})
  }

  const policy = await runWaapCli(['policy', 'get'])
  if (policy.ok) await setSetting('policy.snapshot', JSON.stringify(policy.json))
  const tfa = await runWaapCli(['2fa', 'status'])
  if (tfa.ok) await setSetting('policy.2fa', JSON.stringify(tfa.json))
}

/** Native balances + per-token portfolio (with USD values) on every chain. */
export async function syncBalances(evmAddress: string, suiAddress?: string): Promise<void> {
  const balances: Record<string, string> = {}
  const portfolio: Record<string, Record<string, { amount: string; usd: number }>> = {}

  // one price fetch covering every configured token + native
  const ids = new Set<string>()
  for (const chain of Object.values(CHAINS)) ids.add(chain.coingeckoNativeId)
  for (const list of Object.values(TOKENS)) for (const t of list) ids.add(t.coingeckoId)
  const prices = await getPrices([...ids])
  const usdOf = (coingeckoId: string, amount: string) => (prices.get(coingeckoId) ?? 0) * parseFloat(amount)

  for (const chain of Object.values(CHAINS)) {
    const key = String(chain.chainId)
    try {
      if (chain.family === 'sui') {
        if (!suiAddress) continue
        const rpc = getRpcUrl(chain.chainId) ?? 'https://fullnode.mainnet.sui.io'
        const res = await fetch(rpc, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'suix_getBalance', params: [suiAddress] }),
        })
        const json: any = await res.json()
        const amount = (Number(BigInt(json?.result?.totalBalance ?? '0')) / 1e9).toString()
        balances[key] = amount
        portfolio[key] = { SUI: { amount, usd: usdOf('sui', amount) } }
        continue
      }

      const rpc = getRpcUrl(chain.chainId)
      if (!rpc) continue
      const client = createPublicClient({ transport: http(rpc) })
      portfolio[key] = {}
      for (const token of TOKENS[chain.chainId] ?? []) {
        let amount: string
        if (token.address === 'native') {
          const wei = await client.getBalance({ address: evmAddress as `0x${string}` })
          amount = formatEther(wei)
          balances[key] = amount
        } else {
          const raw = await client.readContract({
            address: token.address as `0x${string}`,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [evmAddress as `0x${string}`],
          })
          amount = formatUnits(raw, token.decimals)
        }
        portfolio[key][token.symbol] = { amount, usd: usdOf(token.coingeckoId, amount) }
      }
    } catch (e) {
      console.warn(`[sync] balance fetch failed on ${chain.name}:`, e)
    }
  }
  await setSetting('agent.balances', JSON.stringify(balances))
  await setSetting('agent.portfolio', JSON.stringify(portfolio))
}
