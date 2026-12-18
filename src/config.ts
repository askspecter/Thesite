import { defineChain, type Address } from 'viem';

// Robinhood Chain mainnet (Arbitrum Orbit L2). Alamat Uniswap diambil dari
// deployments/json/4663.json di repo resmi Uniswap/contracts dan dicek on-chain.
export const EXPLORER = 'https://robinhoodchain.blockscout.com';
export const DEFAULT_RPC = 'https://rpc.mainnet.chain.robinhood.com';

export const CHAIN = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [DEFAULT_RPC] } },
  blockExplorers: { default: { name: 'Blockscout', url: EXPLORER } },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } },
});

export const ADDR = {
  factory: '0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f',
  router: '0x89e5db8b5aa49aa85ac63f691524311aeb649eba',
  weth: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
  usdg: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
  ethUsdPair: '0x8803c117ccae7b5146297876c2a25df135141c4d',
} as const satisfies Record<string, Address>;

// Router/aggregator yang dipakai manusia. Transaksi yang memanggil kontrak lain
// (mis. bot arbitrase) ditandai sebagai bot.
export const KNOWN_ROUTERS = new Set<string>([
  ADDR.router,
  '0x204faca1764b154221e35c0d20abb3c525710498', // Universal Router v2.1.2
  '0x8876789976decbfcbbbe364623c63652db8c0904', // Universal Router (lama)
  '0x06afba43fd06227fa663b0daecf536f6eaa6bf99', // Universal Router (redeploy)
  '0xcaf681a66d020601342297493863e78c959e5cb2', // SwapRouter02
]);

export const TOPIC_SWAP = '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822';
export const TOPIC_PAIR_CREATED = '0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9';

export const MAX_LOG_RANGE = 25_000; // RPC publik membatasi 30.000 blok per eth_getLogs
export const USDG_DECIMALS = 6;
