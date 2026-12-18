// Eksekusi swap lewat Uniswap V2 Router02 di Robinhood Chain.
import { parseAbi, parseEther, formatUnits, maxUint256, type Address, type Hash } from 'viem';
import { ADDR } from './config';
import { client } from './rpc';
import { ix, bestPair, priceOf, ERC20_ABI, resolveTokens } from './indexer';
import { wallet, walletClient, ensureChain, refreshBalances } from './wallet';
import { settings, addMyToken, addMyTrade } from './store';

const ROUTER_ABI = parseAbi([
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

/** Rute: ETH -> token (langsung) atau ETH -> USDG -> token. */
export function pathFor(token: string): Address[] | null {
  const bp = bestPair(token) || (ix.tokenPairs.get(token) || [])[0];
  const p = bp && ix.pairs.get(bp);
  if (!p) return null;
  return (p.quote === 'eth' ? [ADDR.weth, token] : [ADDR.weth, ADDR.usdg, token]) as Address[];
}

export interface Quote { out: bigint; outF: number; min: bigint; minF: number; impact: number; path: Address[] }

export async function quote(token: string, side: 'buy' | 'sell', amountIn: bigint): Promise<Quote> {
  const fwd = pathFor(token);
  if (!fwd) throw new Error('Pair likuiditas tidak ditemukan untuk token ini');
  const path = side === 'buy' ? fwd : ([...fwd].reverse() as Address[]);
  const amounts = await client().readContract({ address: ADDR.router, abi: ROUTER_ABI, functionName: 'getAmountsOut', args: [amountIn, path] });
  const out = amounts[amounts.length - 1];
  const min = (out * BigInt(Math.round((100 - settings.slippage) * 100))) / 10000n;
  const tdec = ix.tokens.get(token)?.decimals ?? 18;
  const outDec = side === 'buy' ? tdec : 18;
  const outF = Number(formatUnits(out, outDec)), minF = Number(formatUnits(min, outDec));
  const pUsd = priceOf(token), eth = ix.ethUsd;
  let impact = 0;
  if (pUsd > 0 && eth > 0) {
    const inF = Number(formatUnits(amountIn, side === 'buy' ? 18 : tdec));
    const ideal = side === 'buy' ? (inF * eth) / pUsd : (inF * pUsd) / eth;
    impact = Math.max(0, (1 - outF / ideal) * 100);
  }
  return { out, outF, min, minF, impact, path };
}

const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 600);

function friendly(e: unknown): Error {
  const m = String((e as { shortMessage?: string; details?: string; message?: string })?.shortMessage || (e as Error)?.message || e);
  if (/user rejected|denied|rejected the request/i.test(m)) return new Error('Transaksi dibatalkan di dompet');
  if (/INSUFFICIENT_OUTPUT_AMOUNT/i.test(m)) return new Error('Harga bergerak melebihi slippage. Naikkan slippage atau coba lagi.');
  if (/TRANSFER_FAILED|TransferHelper/i.test(m)) return new Error('Token menolak transfer — kemungkinan token pajak tinggi atau honeypot.');
  if (/insufficient funds/i.test(m)) return new Error('Saldo ETH tidak cukup untuk jumlah + biaya gas');
  return new Error(m.slice(0, 220));
}

export type Step = (msg: string) => void;

export async function buy(token: string, ethAmount: string, step: Step): Promise<Hash> {
  try {
    await ensureChain();
    const value = parseEther(ethAmount);
    if (value <= 0n) throw new Error('Masukkan jumlah ETH');
    if (value > wallet.ethRaw) throw new Error('Saldo ETH tidak cukup');
    step('Mengambil harga…');
    const q = await quote(token, 'buy', value);
    const account = wallet.address as Address;
    step('Simulasi transaksi…');
    const { request } = await client().simulateContract({
      account, address: ADDR.router, abi: ROUTER_ABI, functionName: 'swapExactETHForTokensSupportingFeeOnTransferTokens',
      args: [q.min, q.path, account, deadline()], value,
    });
    step('Konfirmasi di dompet Anda…');
    const hash = await walletClient().writeContract(request);
    step('Menunggu konfirmasi jaringan…');
    const rc = await client().waitForTransactionReceipt({ hash });
    if (rc.status !== 'success') throw new Error('Transaksi gagal di jaringan');
    addMyToken(token);
    addMyTrade({ tx: hash, ts: Date.now() / 1000, token, side: 'buy', eth: Number(ethAmount), amount: q.outF, usd: Number(ethAmount) * ix.ethUsd });
    void refreshBalances();
    return hash;
  } catch (e) { throw friendly(e); }
}

export async function sell(token: string, amountIn: bigint, step: Step): Promise<Hash> {
  try {
    await ensureChain();
    if (amountIn <= 0n) throw new Error('Masukkan jumlah token');
    if (amountIn > (wallet.raw.get(token) || 0n)) throw new Error('Saldo token tidak cukup');
    const account = wallet.address as Address;
    const c = client();
    const allowance = await c.readContract({ address: token as Address, abi: ERC20_ABI, functionName: 'allowance', args: [account, ADDR.router] });
    if (allowance < amountIn) {
      step('Izinkan router memakai token (approve)…');
      const amt = settings.approveMax ? maxUint256 : amountIn;
      const { request } = await c.simulateContract({ account, address: token as Address, abi: ERC20_ABI, functionName: 'approve', args: [ADDR.router, amt] });
      const h = await walletClient().writeContract(request);
      step('Menunggu approve…');
      await c.waitForTransactionReceipt({ hash: h });
    }
    step('Mengambil harga…');
    const q = await quote(token, 'sell', amountIn);
    step('Simulasi transaksi…');
    const { request } = await c.simulateContract({
      account, address: ADDR.router, abi: ROUTER_ABI, functionName: 'swapExactTokensForETHSupportingFeeOnTransferTokens',
      args: [amountIn, q.min, q.path, account, deadline()],
    });
    step('Konfirmasi di dompet Anda…');
    const hash = await walletClient().writeContract(request);
    step('Menunggu konfirmasi jaringan…');
    const rc = await c.waitForTransactionReceipt({ hash });
    if (rc.status !== 'success') throw new Error('Transaksi gagal di jaringan');
    const dec = ix.tokens.get(token)?.decimals ?? 18;
    addMyTrade({ tx: hash, ts: Date.now() / 1000, token, side: 'sell', eth: q.outF, amount: Number(formatUnits(amountIn, dec)), usd: q.outF * ix.ethUsd });
    void refreshBalances();
    return hash;
  } catch (e) { throw friendly(e); }
}

export async function ensureTokenMeta(token: string) { if (!ix.tokens.has(token)) await resolveTokens([token]); }
