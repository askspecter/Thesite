// Trade execution for Pons tokens.
//  - Before graduation: buy/sell directly on the token's Pons bonding curve.
//  - After graduation: swap in the token's Uniswap V4 pool through the Universal Router (Permit2 for sells).
import { parseAbi, formatUnits, encodeAbiParameters, parseAbiParameters, maxUint256, type Address, type Hash, type Hex } from 'viem';
import { ADDR, CURVE_SEL, PONS_POOL } from './config';
import { client } from './rpc';
import { ix, ERC20_ABI, STATEVIEW_ABI } from './indexer';
import { wallet, walletClient, ensureChain, refreshBalances } from './wallet';
import { settings, addMyToken, addMyTrade } from './store';

const CURVE_ABI = parseAbi([
  'function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) payable returns (uint256)',
  'function sell(uint256 tokensIn, uint256 minQuoteOut, address recipient) returns (uint256)',
]);
const KEY = '(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)';
const QUOTER_ABI = parseAbi([`function quoteExactInputSingle((${KEY} poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)`]);
const UR_ABI = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']);
const PERMIT2_ABI = parseAbi([
  'function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
]);
const ETH = '0x0000000000000000000000000000000000000000' as Address;
// Universal Router command + v4-periphery actions
const V4_SWAP = '0x10', SWAP_EXACT_IN_SINGLE = '06', SETTLE_ALL = '0c', TAKE_ALL = '0f';

export type Venue = 'curve' | 'v4';
export const venueOf = (token: string): Venue => (ix.tokens.get(token)?.graduated ? 'v4' : 'curve');
const poolKey = (token: string) => ({ currency0: ETH, currency1: token as Address, fee: PONS_POOL.fee, tickSpacing: PONS_POOL.tickSpacing, hooks: ADDR.ponsHook as Address });

export interface Quote { out: bigint; outF: number; min: bigint; minF: number; impact: number; venue: Venue }

async function curveReserves(curve: string) {
  const [r, f] = await Promise.all([
    client().request({ method: 'eth_call', params: [{ to: curve as Address, data: CURVE_SEL.getReserves as Hex }, 'latest'] }),
    client().request({ method: 'eth_call', params: [{ to: curve as Address, data: CURVE_SEL.feeBps as Hex }, 'latest'] }),
  ]);
  const w = (r as string).slice(2).match(/.{64}/g)!.map((x) => BigInt('0x' + x));
  return { eR: w[0], tR: w[1], fee: f && f !== '0x' ? BigInt(f as string) : 100n };
}

export async function quote(token: string, side: 'buy' | 'sell', amountIn: bigint): Promise<Quote> {
  const t = ix.tokens.get(token);
  if (!t) throw new Error('Unknown token');
  const venue = venueOf(token);
  let out: bigint, ideal: bigint;
  if (venue === 'curve') {
    if (!t.curve) throw new Error('Bonding curve not found');
    const { eR, tR, fee } = await curveReserves(t.curve);
    if (side === 'buy') {
      const net = (amountIn * (10000n - fee)) / 10000n;
      out = (tR * net) / (eR + net); ideal = (amountIn * tR) / eR;
    } else {
      const gross = (eR * amountIn) / (tR + amountIn);
      out = (gross * (10000n - fee)) / 10000n; ideal = (amountIn * eR) / tR;
    }
  } else {
    const r = await client().simulateContract({
      address: ADDR.v4Quoter, abi: QUOTER_ABI, functionName: 'quoteExactInputSingle',
      args: [{ poolKey: poolKey(token), zeroForOne: side === 'buy', exactAmount: amountIn, hookData: '0x' }],
    });
    out = r.result[0];
    const s0 = await client().readContract({ address: ADDR.stateView, abi: STATEVIEW_ABI, functionName: 'getSlot0', args: [t.poolId as Hex] });
    const p = Number(s0[0]) / 2 ** 96; const tokPerEth = p * p;
    ideal = side === 'buy' ? BigInt(Math.floor(Number(amountIn) * tokPerEth)) : BigInt(Math.floor(Number(amountIn) / tokPerEth));
  }
  const min = (out * BigInt(Math.round((100 - settings.slippage) * 100))) / 10000n;
  const dec = side === 'buy' ? t.decimals : 18;
  const outF = Number(formatUnits(out, dec)), minF = Number(formatUnits(min, dec));
  const impact = ideal > 0n ? Math.max(0, (1 - Number(out) / Number(ideal)) * 100) : 0;
  return { out, outF, min, minF, impact, venue };
}

const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 600);

function v4Input(token: string, zeroForOne: boolean, amountIn: bigint, minOut: bigint): Hex {
  const swap = encodeAbiParameters(parseAbiParameters(`(${KEY} poolKey,bool zeroForOne,uint128 amountIn,uint128 amountOutMinimum,bytes hookData)`),
    [{ poolKey: poolKey(token), zeroForOne, amountIn, amountOutMinimum: minOut, hookData: '0x' }]);
  const [inC, outC] = zeroForOne ? [ETH, token as Address] : [token as Address, ETH];
  const settle = encodeAbiParameters(parseAbiParameters('address,uint256'), [inC, amountIn]);
  const take = encodeAbiParameters(parseAbiParameters('address,uint256'), [outC, minOut]);
  return encodeAbiParameters(parseAbiParameters('bytes,bytes[]'), [`0x${SWAP_EXACT_IN_SINGLE}${SETTLE_ALL}${TAKE_ALL}`, [swap, settle, take]]);
}

function friendly(e: unknown): Error {
  const m = String((e as { shortMessage?: string; details?: string; message?: string })?.shortMessage || (e as Error)?.message || e);
  if (/user rejected|denied|rejected the request/i.test(m)) return new Error('Transaction rejected in your wallet');
  if (/insufficient funds/i.test(m)) return new Error('Not enough ETH for this amount plus gas');
  if (/slippage|too little|min|V4TooLittleReceived|INSUFFICIENT_OUTPUT/i.test(m)) return new Error('Price moved more than your slippage. Increase slippage or try again.');
  return new Error(m.slice(0, 220));
}

export type Step = (msg: string) => void;

export async function buy(token: string, amountIn: bigint, step: Step): Promise<Hash> {
  try {
    await ensureChain();
    if (amountIn <= 0n) throw new Error('Enter an ETH amount');
    if (amountIn > wallet.ethRaw) throw new Error('Not enough ETH');
    const t = ix.tokens.get(token)!;
    step('Getting price…');
    const q = await quote(token, 'buy', amountIn);
    const account = wallet.address as Address;
    const c = client();
    step('Simulating transaction…');
    const req = q.venue === 'curve'
      ? (await c.simulateContract({ account, address: t.curve as Address, abi: CURVE_ABI, functionName: 'buy', args: [amountIn, q.min, account], value: amountIn })).request
      : (await c.simulateContract({ account, address: ADDR.universalRouter, abi: UR_ABI, functionName: 'execute', args: [V4_SWAP, [v4Input(token, true, amountIn, q.min)], deadline()], value: amountIn })).request;
    step('Confirm in your wallet…');
    const hash = await walletClient().writeContract(req as never);
    step('Waiting for confirmation…');
    const rc = await c.waitForTransactionReceipt({ hash });
    if (rc.status !== 'success') throw new Error('Transaction failed on-chain');
    const ethIn = Number(formatUnits(amountIn, 18));
    addMyToken(token);
    addMyTrade({ tx: hash, ts: Date.now() / 1000, token, side: 'buy', eth: ethIn, amount: q.outF, usd: ethIn * ix.ethUsd });
    void refreshBalances();
    return hash;
  } catch (e) { throw friendly(e); }
}

export async function sell(token: string, amountIn: bigint, step: Step): Promise<Hash> {
  try {
    await ensureChain();
    if (amountIn <= 0n) throw new Error('Enter a token amount');
    if (amountIn > (wallet.raw.get(token) || 0n)) throw new Error('Not enough tokens');
    const t = ix.tokens.get(token)!;
    const account = wallet.address as Address;
    const c = client();
    const w = walletClient();
    if (venueOf(token) === 'v4') {
      // Universal Router pulls tokens through Permit2
      const a1 = await c.readContract({ address: token as Address, abi: ERC20_ABI, functionName: 'allowance', args: [account, ADDR.permit2] });
      if (a1 < amountIn) {
        step('Approve token for Permit2…');
        const { request } = await c.simulateContract({ account, address: token as Address, abi: ERC20_ABI, functionName: 'approve', args: [ADDR.permit2, settings.approveMax ? maxUint256 : amountIn] });
        await c.waitForTransactionReceipt({ hash: await w.writeContract(request) });
      }
      const [amt, exp] = await c.readContract({ address: ADDR.permit2, abi: PERMIT2_ABI, functionName: 'allowance', args: [account, token as Address, ADDR.universalRouter] });
      if (amt < amountIn || exp < Math.floor(Date.now() / 1000) + 120) {
        step('Allow the Universal Router to spend…');
        const max160 = (1n << 160n) - 1n;
        const { request } = await c.simulateContract({ account, address: ADDR.permit2, abi: PERMIT2_ABI, functionName: 'approve', args: [token as Address, ADDR.universalRouter, settings.approveMax ? max160 : amountIn, Math.floor(Date.now() / 1000) + 30 * 86400] });
        await c.waitForTransactionReceipt({ hash: await w.writeContract(request) });
      }
    }
    step('Getting price…');
    const q = await quote(token, 'sell', amountIn);
    step('Simulating transaction…');
    const req = q.venue === 'curve'
      ? (await c.simulateContract({ account, address: t.curve as Address, abi: CURVE_ABI, functionName: 'sell', args: [amountIn, q.min, account] })).request
      : (await c.simulateContract({ account, address: ADDR.universalRouter, abi: UR_ABI, functionName: 'execute', args: [V4_SWAP, [v4Input(token, false, amountIn, q.min)], deadline()] })).request;
    step('Confirm in your wallet…');
    const hash = await w.writeContract(req as never);
    step('Waiting for confirmation…');
    const rc = await c.waitForTransactionReceipt({ hash });
    if (rc.status !== 'success') throw new Error('Transaction failed on-chain');
    addMyTrade({ tx: hash, ts: Date.now() / 1000, token, side: 'sell', eth: q.outF, amount: Number(formatUnits(amountIn, t.decimals)), usd: q.outF * ix.ethUsd });
    void refreshBalances();
    return hash;
  } catch (e) { throw friendly(e); }
}
