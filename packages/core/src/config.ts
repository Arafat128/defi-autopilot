// Single source of truth for chains, tokens and app-level safety limits.
// Edit this file to add chains/tokens or tighten the defense-in-depth limits.

export interface ChainConfig {
  chainId: number
  name: string
  /** true = play-money test network; false = REAL funds */
  testnet: boolean
  /** 'evm' (full features) or 'sui' (send only — no LI.FI routing, no Privileges) */
  family: 'evm' | 'sui'
  waapChain: string // value for waap-cli --chain
  rpcEnvVar: string
  nativeSymbol: string
  coingeckoNativeId: string
  uniswapV3Router?: string // SwapRouter02 (testnet direct-swap demo path only)
  /** LI.FI Diamond — approval spender + swap/bridge target. Differs on some chains. */
  lifiDiamond?: string
  weth?: string
  explorerTx?: string // base URL for tx links
}

/** Internal pseudo chain id for Sui mainnet (Sui has no EVM-style numeric id). */
export const SUI_MAINNET_ID = 784

// LI.FI Diamond on most EVM mainnets. Linea and the testnets use a different
// deployment — see CHAINS[chainId].lifiDiamond. Never trust a quote-supplied
// approvalAddress unless it is on the per-chain allowlist.
export const LIFI_DIAMOND = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE'

export const CHAINS: Record<number, ChainConfig> = {
  // ---------------- TESTNETS (play money) ----------------
  11155111: {
    chainId: 11155111,
    name: 'Sepolia',
    testnet: true,
    family: 'evm',
    waapChain: 'evm:11155111',
    rpcEnvVar: 'RPC_URL_SEPOLIA',
    nativeSymbol: 'ETH',
    coingeckoNativeId: 'ethereum',
    // Uniswap v3 SwapRouter02 on Sepolia — verify against docs.uniswap.org before relying on it
    uniswapV3Router: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
    lifiDiamond: '0xeCeC3970Ca674278DA8D9B1c484ACaF6B20181F5',
    weth: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
    explorerTx: 'https://sepolia.etherscan.io/tx/',
  },
  84532: {
    chainId: 84532,
    name: 'Base Sepolia',
    testnet: true,
    family: 'evm',
    waapChain: 'evm:84532',
    rpcEnvVar: 'RPC_URL_BASE_SEPOLIA',
    nativeSymbol: 'ETH',
    coingeckoNativeId: 'ethereum',
    lifiDiamond: '0x816Fc6EeE47e3157A666827a0C06205294C81770',
    weth: '0x4200000000000000000000000000000000000006',
    explorerTx: 'https://sepolia.basescan.org/tx/',
  },
  // ---------------- MAINNETS (REAL funds!) ----------------
  1: {
    chainId: 1,
    name: 'Ethereum',
    testnet: false,
    family: 'evm',
    waapChain: 'evm:1',
    rpcEnvVar: 'RPC_URL_ETHEREUM',
    nativeSymbol: 'ETH',
    coingeckoNativeId: 'ethereum',
    lifiDiamond: LIFI_DIAMOND,
    weth: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    explorerTx: 'https://etherscan.io/tx/',
  },
  8453: {
    chainId: 8453,
    name: 'Base',
    testnet: false,
    family: 'evm',
    waapChain: 'evm:8453',
    rpcEnvVar: 'RPC_URL_BASE',
    nativeSymbol: 'ETH',
    coingeckoNativeId: 'ethereum',
    lifiDiamond: LIFI_DIAMOND,
    weth: '0x4200000000000000000000000000000000000006',
    explorerTx: 'https://basescan.org/tx/',
  },
  42161: {
    chainId: 42161,
    name: 'Arbitrum',
    testnet: false,
    family: 'evm',
    waapChain: 'evm:42161',
    rpcEnvVar: 'RPC_URL_ARBITRUM',
    nativeSymbol: 'ETH',
    coingeckoNativeId: 'ethereum',
    lifiDiamond: LIFI_DIAMOND,
    weth: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    explorerTx: 'https://arbiscan.io/tx/',
  },
  10: {
    chainId: 10,
    name: 'Optimism',
    testnet: false,
    family: 'evm',
    waapChain: 'evm:10',
    rpcEnvVar: 'RPC_URL_OPTIMISM',
    nativeSymbol: 'ETH',
    coingeckoNativeId: 'ethereum',
    lifiDiamond: LIFI_DIAMOND,
    weth: '0x4200000000000000000000000000000000000006',
    explorerTx: 'https://optimistic.etherscan.io/tx/',
  },
  137: {
    chainId: 137,
    name: 'Polygon',
    testnet: false,
    family: 'evm',
    waapChain: 'evm:137',
    rpcEnvVar: 'RPC_URL_POLYGON',
    nativeSymbol: 'POL',
    coingeckoNativeId: 'polygon-ecosystem-token',
    lifiDiamond: LIFI_DIAMOND,
    weth: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', // WPOL (ex-WMATIC)
    explorerTx: 'https://polygonscan.com/tx/',
  },
  56: {
    chainId: 56,
    name: 'BNB Chain',
    testnet: false,
    family: 'evm',
    waapChain: 'evm:56',
    rpcEnvVar: 'RPC_URL_BSC',
    nativeSymbol: 'BNB',
    coingeckoNativeId: 'binancecoin',
    lifiDiamond: LIFI_DIAMOND,
    weth: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', // WBNB
    explorerTx: 'https://bscscan.com/tx/',
  },
  59144: {
    chainId: 59144,
    name: 'Linea',
    testnet: false,
    family: 'evm',
    waapChain: 'evm:59144',
    rpcEnvVar: 'RPC_URL_LINEA',
    nativeSymbol: 'ETH',
    coingeckoNativeId: 'ethereum',
    lifiDiamond: '0xde1e598b81620773454588b85d6b5d4eec32573e',
    weth: '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f',
    explorerTx: 'https://lineascan.build/tx/',
  },
  // Sui mainnet (non-EVM): SEND ONLY — no LI.FI swaps/bridges, no Privileges
  [SUI_MAINNET_ID]: {
    chainId: SUI_MAINNET_ID,
    name: 'Sui',
    testnet: false,
    family: 'sui',
    waapChain: 'sui:mainnet',
    rpcEnvVar: 'RPC_URL_SUI',
    nativeSymbol: 'SUI',
    coingeckoNativeId: 'sui',
    explorerTx: 'https://suivision.xyz/txblock/',
  },
}

export interface TokenConfig {
  symbol: string
  address: string // 'native' for the chain's native asset
  decimals: number
  coingeckoId: string
}

export const TOKENS: Record<number, TokenConfig[]> = {
  // Sepolia (testnet)
  11155111: [
    { symbol: 'ETH', address: 'native', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'WETH', address: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', decimals: 6, coingeckoId: 'usd-coin' },
  ],
  // Base Sepolia (testnet)
  84532: [
    { symbol: 'ETH', address: 'native', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', decimals: 6, coingeckoId: 'usd-coin' },
  ],
  // Ethereum mainnet
  1: [
    { symbol: 'ETH', address: 'native', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'WETH', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6, coingeckoId: 'usd-coin' },
  ],
  // Base mainnet
  8453: [
    { symbol: 'ETH', address: 'native', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6, coingeckoId: 'usd-coin' },
  ],
  // Arbitrum mainnet
  42161: [
    { symbol: 'ETH', address: 'native', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'WETH', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6, coingeckoId: 'usd-coin' },
    { symbol: 'USDT', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6, coingeckoId: 'tether' },
  ],
  // Optimism mainnet
  10: [
    { symbol: 'ETH', address: 'native', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6, coingeckoId: 'usd-coin' },
    { symbol: 'USDT', address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', decimals: 6, coingeckoId: 'tether' },
  ],
  // Polygon mainnet (native = POL)
  137: [
    { symbol: 'POL', address: 'native', decimals: 18, coingeckoId: 'polygon-ecosystem-token' },
    { symbol: 'WPOL', address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', decimals: 18, coingeckoId: 'polygon-ecosystem-token' },
    { symbol: 'WETH', address: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6, coingeckoId: 'usd-coin' },
    { symbol: 'USDT', address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6, coingeckoId: 'tether' },
  ],
  // BNB Chain mainnet (note: USDC/USDT use 18 decimals on BSC)
  56: [
    { symbol: 'BNB', address: 'native', decimals: 18, coingeckoId: 'binancecoin' },
    { symbol: 'WBNB', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18, coingeckoId: 'binancecoin' },
    { symbol: 'ETH', address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18, coingeckoId: 'usd-coin' },
    { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, coingeckoId: 'tether' },
  ],
  // Linea mainnet
  59144: [
    { symbol: 'ETH', address: 'native', decimals: 18, coingeckoId: 'ethereum' },
    { symbol: 'WETH', address: '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f', decimals: 18, coingeckoId: 'weth' },
    { symbol: 'USDC', address: '0x176211869cA2b568f2A7D4EE941E073a821EE1ff', decimals: 6, coingeckoId: 'usd-coin' },
  ],
  // Sui mainnet (send only)
  [SUI_MAINNET_ID]: [
    { symbol: 'SUI', address: 'native', decimals: 9, coingeckoId: 'sui' },
  ],
}

export function getToken(chainId: number, symbol: string): TokenConfig | undefined {
  return TOKENS[chainId]?.find((t) => t.symbol.toUpperCase() === symbol.toUpperCase())
}

export function getRpcUrl(chainId: number): string | undefined {
  const chain = CHAINS[chainId]
  return chain ? process.env[chain.rpcEnvVar] : undefined
}

// ---- App-level defense-in-depth (applies ABOVE WaaP's own policy engine) ----

// Contracts the worker may call: LI.FI diamond (per chain), testnet Uniswap
// router, and every configured token contract (for approve/transfer calldata).
const knownContracts = new Set<string>([LIFI_DIAMOND])
for (const chain of Object.values(CHAINS)) {
  if (chain.uniswapV3Router) knownContracts.add(chain.uniswapV3Router)
  if (chain.lifiDiamond) knownContracts.add(chain.lifiDiamond)
  if (chain.weth) knownContracts.add(chain.weth)
}
for (const tokens of Object.values(TOKENS)) {
  for (const t of tokens) if (t.address !== 'native') knownContracts.add(t.address)
}

export const APP_LIMITS = {
  maxTxUsd: 25, // per-transaction USD ceiling enforced by the worker
  maxDailyTxCount: 50, // max executed txs per rolling 24h
  // Recipient whitelist. Empty = REJECT every send (fail closed) unless
  // ALLOW_ANY_RECIPIENT=true is set. Prefer listing addresses here or via
  // RECIPIENT_WHITELIST (comma-separated) in the environment.
  recipientWhitelist: [] as string[],
  contractWhitelist: [...knownContracts] as string[],
}

export const WORKER = {
  loopIntervalMs: 30_000,
  startupCooldownMs: 60_000, // official 24/7 pattern: no tx logic for 60s after start
  sendTxTimeoutMs: 6 * 60_000, // native Telegram approval can block up to 5 min
  priceCacheMs: 60_000,
}
