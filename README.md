# Arus — social trading for Pons tokens on Robinhood Chain

Arus is a mobile-first web app for discovering and trading **Pons** memecoins on
**Robinhood Chain** (chain id 4663). It reads everything straight from the chain:
there is no backend, no account and no tracking.

## Features

- **Home**: tabs for Trending, New launches, Graduating (bonding-curve progress),
  Graduated (trading on Uniswap V4) and your Watchlist. A minimum-liquidity filter hides
  dead tokens.
- **Token page**: price chart (1m–1h candles), market cap, curve progress toward
  graduation, creator, risk badges (emptied curve, low liquidity, duplicate ticker, new),
  live trades and the token's top traders by PnL.
- **Buy / sell** from your own wallet:
  - *Before graduation*: directly on the token's Pons bonding curve (1% fee).
  - *After graduation*: through the Uniswap Universal Router on the token's V4 pool
    (selling uses Permit2 approvals).
  - Every transaction is simulated first, with your slippage limit applied.
- **Traders**: a leaderboard by realized + unrealized PnL (1h / 6h / 24h), win rate and
  volume. Bots can be hidden. Each trader has a profile with positions, history and the
  tokens they launched.
- **Follow & copy**: follow traders. When one of them buys, you get an alert (in-app, and
  optionally a browser notification) with a one-tap **Copy** button that opens a pre-filled
  buy.
- **Feed**: trades from people you follow, whale trades (≥ $300) or all trades.
- **Profile**: wallet balances, PnL per holding, activity and settings (slippage, quick-buy
  amounts, history window, RPC).
- **Privacy**: the optional PIN screen lock, follows, watchlist and cache are stored only
  in this browser. The app talks to the RPC you choose and, for token logos, to the image
  hosts. Arus never asks for a seed phrase or private key.
- **Token logos** come from each Pons token's on-chain `logo()` link. IPFS logos are loaded
  through one gateway (default `gateway.pinata.cloud`, changeable in Settings). Other links
  are loaded only over https and without a referrer. Each logo link was chosen by the
  token's creator, so loading it reveals your IP address to that host. Choose
  *IPFS only* or *Off* in Settings to avoid that.

## How the data works

All data comes from the public RPC `https://rpc.mainnet.chain.robinhood.com`.

- New tokens come from the Pons factory's launch events
  (`0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e`).
- Curve trades come from each bonding curve's Buy / Sell events.
- Graduated tokens are found from graduation events. Their trades come from the
  Uniswap V4 PoolManager's Swap events for the Pons pool (native ETH / token, fee 0,
  tick spacing 200, Pons hook `0xe5e702641ea86f4ae6cc3cdaed2b886f976be044`).
- The ETH/USD price comes from the WETH/USDG Uniswap V2 pair.
- Results are cached in IndexedDB, so later visits only fetch new blocks.

## Limitations

- Only Pons tokens priced in ETH are supported. A minority of Pons curves are priced in
  other tokens; those are not shown.
- Copy trading is one tap, not automatic. No app can trade from your wallet without your
  signature.
- Trader history is limited to the window you load (1–24 hours). The public RPC rate-limits
  heavy use; you can set your own RPC in Profile.
- Selling graduated tokens through Permit2 is implemented and simulated before sending,
  but hasn't been exercised with real funds yet.
- Memecoins are extremely risky. Many tokens go to zero.

Arus is an independent interface. It is not affiliated with Robinhood, Pons or any other
trading app.

## Development

```bash
npm install
npm run dev      # dev server
npm run build    # static site in dist/
npm run preview  # serve the build
```

`dist/` is a static site. Host it on any static host (GitHub Pages, Cloudflare Pages,
Netlify, IPFS…).
