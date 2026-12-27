import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPublicClient, defineChain, http } from 'viem'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const PORT = Number(process.env.PORT || 4173)
const HOST = process.env.HOST || '0.0.0.0'
const VAULT = '0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf'
const RPC = 'https://rpc.testnet.qms.finance'
const CHAIN_ID = 19480

const qmsTestnet2Chain = defineChain({
  id: CHAIN_ID,
  name: 'QMS Testnet 2',
  nativeCurrency: { name: 'QMS', symbol: 'QMS', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
})

const RECURRING_VAULT_ABI = [
  {
    type: 'function',
    name: 'nextPlanId',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'getPlan',
    inputs: [{ name: 'planId', type: 'uint256' }],
    outputs: [
      {
        name: '',
        type: 'tuple',
        components: [
          { name: 'owner', type: 'address' },
          { name: 'actionType', type: 'uint8' },
          { name: 'status', type: 'uint8' },
          { name: 'tokenIn', type: 'address' },
          { name: 'tokenOut', type: 'address' },
          { name: 'recipient', type: 'address' },
          { name: 'amountPerRun', type: 'uint256' },
          { name: 'intervalSeconds', type: 'uint256' },
          { name: 'nextRunAt', type: 'uint256' },
          { name: 'maxRuns', type: 'uint256' },
          { name: 'runsCompleted', type: 'uint256' },
          { name: 'expiresAt', type: 'uint256' },
          { name: 'maxSlippageBps', type: 'uint16' },
          { name: 'dailyCap', type: 'uint256' },
          { name: 'dayWindowStart', type: 'uint256' },
          { name: 'spentInDay', type: 'uint256' },
          { name: 'balance', type: 'uint256' },
        ],
      },
    ],
    stateMutability: 'view',
  },
]

const ALLOWED_ORIGINS = new Set([
  'https://qms-recurring-agent.vercel.app',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
])

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
}

const client = createPublicClient({
  chain: qmsTestnet2Chain,
  transport: http(RPC),
})

let cache = { at: 0, body: null }

function securityHeaders(extra = {}) {
  return {
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...extra,
  }
}

function originAllowed(origin) {
  if (!origin) return true
  if (ALLOWED_ORIGINS.has(origin)) return true
  try {
    const url = new URL(origin)
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  } catch {
    return false
  }
}

async function loadStats() {
  if (cache.body && Date.now() - cache.at < 30_000) return cache.body
  const [blockNumber, nextPlanId] = await Promise.all([
    client.getBlockNumber(),
    client.readContract({ address: VAULT, abi: RECURRING_VAULT_ABI, functionName: 'nextPlanId' }),
  ])
  const totalPlans = Number(nextPlanId) - 1
  const owners = new Set()
  let automatedRuns = 0
  let eoaPlans = 0
  let pqPlans = 0
  let activePlans = 0
  const codeCache = new Map()

  for (let id = 1n; id <= BigInt(totalPlans); id += 1n) {
    const plan = await client.readContract({
      address: VAULT,
      abi: RECURRING_VAULT_ABI,
      functionName: 'getPlan',
      args: [id],
    })
    const owner = plan.owner
    owners.add(owner.toLowerCase())
    automatedRuns += Number(plan.runsCompleted)
    if (Number(plan.status) === 0) activePlans += 1
    let code = codeCache.get(owner.toLowerCase())
    if (code === undefined) {
      code = await client.getBytecode({ address: owner })
      codeCache.set(owner.toLowerCase(), code)
    }
    if (code && code !== '0x') pqPlans += 1
    else eoaPlans += 1
  }

  let vaultTransactions = null
  try {
    const res = await fetch(
      `https://testnet.qmsscan.io/api?module=account&action=txlist&address=${VAULT}&page=1&offset=10000&sort=asc`
    )
    const json = await res.json()
    if (Array.isArray(json.result)) vaultTransactions = json.result.length
  } catch {
    vaultTransactions = null
  }

  const body = {
    ok: true,
    live: true,
    source: 'qms-testnet-2-rpc',
    network: 'QMS Testnet 2',
    chainId: CHAIN_ID,
    blockNumber: Number(blockNumber),
    vault: VAULT,
    nextPlanId: Number(nextPlanId),
    totalPlans,
    activePlans,
    automatedRuns,
    uniqueOwners: owners.size,
    eoaPlans,
    pqPlans,
    vaultTransactions,
    vaultTransactionsLive: vaultTransactions !== null,
    updatedAt: new Date().toISOString(),
  }
  cache = { at: Date.now(), body }
  return body
}

function send(res, status, headers, body) {
  res.writeHead(status, headers)
  res.end(body)
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

  if (url.pathname === '/api/stats') {
    if (!originAllowed(origin)) {
      send(res, 403, securityHeaders({ 'Content-Type': 'application/json; charset=utf-8' }), JSON.stringify({ ok: false, error: 'origin not allowed' }))
      return
    }
    const cors = origin
      ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
      : {}
    if (req.method === 'OPTIONS') {
      send(res, 204, securityHeaders({ ...cors, 'Access-Control-Allow-Methods': 'GET, OPTIONS' }), '')
      return
    }
    if (req.method !== 'GET') {
      send(res, 405, securityHeaders({ ...cors, Allow: 'GET, OPTIONS' }), 'Method Not Allowed')
      return
    }
    try {
      const body = await loadStats()
      send(
        res,
        200,
        securityHeaders({
          ...cors,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=60',
        }),
        JSON.stringify(body)
      )
    } catch {
      send(res, 502, securityHeaders({ ...cors, 'Content-Type': 'application/json; charset=utf-8' }), JSON.stringify({ ok: false, live: false }))
    }
    return
  }

  let pathname = url.pathname === '/' ? '/index.html' : url.pathname
  if (pathname === '/logo-mark.svg' || pathname === '/favicon.svg') pathname = `/public${pathname}`
  const file = normalize(join(ROOT, pathname))
  if (!file.startsWith(ROOT)) {
    send(res, 403, securityHeaders(), 'Forbidden')
    return
  }
  try {
    const data = await readFile(file)
    send(res, 200, securityHeaders({ 'Content-Type': MIME[extname(file)] || 'application/octet-stream' }), data)
  } catch {
    send(res, 404, securityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }), 'Not found')
  }
})

server.listen(PORT, HOST, () => {
  console.log(`website listening on http://${HOST}:${PORT}`)
})
