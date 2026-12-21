export interface QmsTokenInfo {
  readonly address: `0x${string}`;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
}

export const QMS_TESTNET_2 = {
  network: "QMS Testnet 2",
  chainId: 19480,
  chainIdHex: "0x4c18",
  rpcUrl: "https://rpc.testnet.qms.finance",
  explorerUrl: "https://testnet.qmsscan.io",
  bundlerUrl: "https://qms-pq-bundler.onrender.com",
  nativeCurrency: {
    name: "QMS",
    symbol: "QMS",
    decimals: 18,
  },
  contracts: {
    entryPointV07: "0x0000000071727De22E5E9d8BAf0edAc6f37da032" as `0x${string}`,
    pqAccountV2Factory: "0xc0e3F6e65979466694C74e10A09019a3279ded21" as `0x${string}`,
    qwapRouter: "0x59Ca63b6C1e0B42377edB27d93AA9c1a211f1cb1" as `0x${string}`,
    qwapFactory: "0x2654735749D263ae355565a448d75c7D4184646b" as `0x${string}`,
  },
  tokens: {
    WQMS: {
      address: "0x9AA510295aC664A3d5A3182a3eFe959DE2B12c34",
      symbol: "WQMS",
      name: "Wrapped QMS",
      decimals: 18,
    },
    USDC: {
      address: "0xDd4D61DF875cc613E1372c78827a5F4C2741bf11",
      symbol: "USDC",
      name: "USD Coin",
      decimals: 6,
    },
    USDT: {
      address: "0x5D1386fC130143F92511bC2D18124D3E414ed429",
      symbol: "USDT",
      name: "Tether USD",
      decimals: 6,
    },
    WETH: {
      address: "0x43D7c8434A5290a32C8725224870ad6f85132a31",
      symbol: "WETH",
      name: "Wrapped Ether",
      decimals: 18,
    },
    WBTC: {
      address: "0x5eBfE302200a5b22E182a5C0D10444Fe44b2A678",
      symbol: "WBTC",
      name: "Wrapped Bitcoin",
      decimals: 8,
    },
  } satisfies Record<string, QmsTokenInfo>,
} as const;

export const QMS_ALLOWLISTED_TOKENS: readonly QmsTokenInfo[] = Object.values(QMS_TESTNET_2.tokens);
