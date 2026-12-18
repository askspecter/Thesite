import { defineChain, type Address } from 'viem';

// Robinhood Chain mainnet (Arbitrum Orbit L2).
// Uniswap addresses: deployments/json/4663.json in the official Uniswap/contracts repo.
// Pons addresses: verified on-chain (contract code, events and simulated trades).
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
  multicall3: '0xcA11bde05977b3631167028862bE2a173976CA11',
  weth: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
  ethUsdPair: '0x8803c117ccae7b5146297876c2a25df135141c4d', // Uniswap V2 WETH/USDG, used for the ETH price
  // Pons launchpad (v2)
  ponsFactory: '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e',
  ponsHook: '0xe5e702641ea86f4ae6cc3cdaed2b886f976be044',
  ponsToken: '0x39dbed3a2bd333467115de45665cc57f813c4571',
  // Uniswap V4 (where Pons tokens trade after graduating)
  poolManager: '0x8366a39cc670b4001a1121b8f6a443a643e40951',
  stateView: '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b',
  v4Quoter: '0x8dc178efb8111bb0973dd9d722ebeff267c98f94',
  universalRouter: '0x204faca1764b154221e35c0d20abb3c525710498',
  permit2: '0x000000000022d473030f116ddee9f6b43ac78ba3',
} as const satisfies Record<string, Address>;

// Pool key used by Pons for graduated tokens: native ETH / token, fees taken by the Pons hook.
export const PONS_POOL = { fee: 0, tickSpacing: 200 } as const;

export const TOPIC = {
  launch: '0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607', // (token, curve, creator) data: [?, ?, graduation target]
  graduate: '0xcdb72f157fd3666758a6ce201387ffb52038c7562e4fff352828da1096c4b6b4', // (token) data: [quote raised, tokens]
  curveBuy: '0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455', // (caller, recipient) data: [ethIn, tokensOut, fee, fee]
  curveSell: '0x8113d738abdcb6b38357e9d53a54a7157861a09031b453651f0fe7fe151f59df', // (caller, recipient) data: [tokensIn, ethOut, fee, fee]
  v4Swap: '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f',
  transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
} as const;

// Pons bonding-curve read functions (selectors read from the contract bytecode).
export const CURVE_SEL = {
  getReserves: '0x0902f1ac', // (virtual quote reserve, token reserve)
  realQuote: '0x4f1f58fd', // quote actually raised so far
  isEth: '0xdc08e094', // 1 = curve is priced in ETH
  graduated: '0xe7c2b772', // 1 = migrated to Uniswap V4
  feeBps: '0x24a9d853',
  token: '0xfc0c546a',
  factory: '0xc45a0155',
} as const;

export const MAX_LOG_RANGE = 25_000; // public RPC: max 30,000 blocks per eth_getLogs without address filter
export const MAX_ADDR_LOG_RANGE = 9_000_000; // with an address filter: 10,000,000
export const DEFAULT_TARGET_ETH = 4.2; // observed graduation target for ETH curves
