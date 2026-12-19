// In-browser indexer for Pons tokens on Robinhood Chain.
// Reads everything straight from the RPC (no backend):
//  - Pons factory: launches and graduations
//  - Pons bonding curves: Buy / Sell events
//  - Uniswap V4 PoolManager: swaps in the pools of graduated tokens
import { parseAbi, formatUnits, toHex, keccak256, encodeAbiParameters, type Address, type Hex } from 'viem';
import { ADDR, CURVE_SEL, DEFAULT_TARGET_ETH, MAX_ADDR_LOG_RANGE, MAX_LOG_RANGE, PONS_POOL, TOPIC } from './config';
import { client } from './rpc';
import { idbGet, idbSet } from './db';
import { settings, follows } from './store';

export interface Token {
  addr: string; name: string; symbol: string; decimals: number; supply: number;
  curve?: string; creator?: string; launchTs?: number; target: number;
  quoteEth: boolean; graduated: boolean; gradTs?: number; poolId?: string;
  logo?: string; desc?: string; // from the Pons token's logo() / description(); '' = none
}
export interface Trade {
  b: number; li: number; tx: string; token: string; buy: boolean;
  q: number; // ETH amount
  a: number; // token amount
  ts: number; usd: number; px: number; // px = USD per token at trade time
  trader?: string; v4?: boolean; bot?: boolean;
}
interface RawLog { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string }

const META_ABI = parseAbi(['function logo() view returns (string)', 'function description() view returns (string)']);

export const ERC20_ABI = parseAbi([
  'function name() view returns (string)', 'function symbol() view returns (string)',
  'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
]);
const MC3_ABI = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])']);
const PAIR_ABI = parseAbi(['function getReserves() view returns (uint112,uint112,uint32)']);
export const STATEVIEW_ABI = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128)',
]);

export const ix = {
  tokens: new Map<string, Token>(),
  curveToken: new Map<string, string | null>(), // curve -> token (null = not a Pons curve)
  poolToken: new Map<string, string>(), // V4 poolId -> token
  trades: [] as Trade[], // newest first
  curveState: new Map<string, { eR: number; tR: number; real: number }>(),
  poolState: new Map<string, { px: number; liqEth: number }>(),
  from: 0, to: 0, latest: 0, latestTs: 0, bt: 0.105, gradScanned: 0,
  ethUsd: 0, progress: 1, syncing: false, error: '', loaded: false, version: 0,
};

/* ---------------- events ---------------- */
type Fn = () => void;
const listeners = new Set<Fn>();
export function onUpdate(f: Fn) { listeners.add(f); return () => listeners.delete(f); }
function emit() { ix.version++; listeners.forEach((f) => f()); }
const tradeListeners = new Set<(t: Trade) => void>();
export function onFollowedTrade(f: (t: Trade) => void) { tradeListeners.add(f); }

/* ---------------- utils ---------------- */
const lc = (a: string) => a.toLowerCase();
const addrFromTopic = (t: string) => '0x' + t.slice(26).toLowerCase();
const pad32 = (a: string) => '0x' + a.slice(2).padStart(64, '0');
const words = (d: string) => (d.slice(2).match(/.{64}/g) || []).map((w) => BigInt('0x' + w));
const signed = (x: bigint) => (x >= 1n << 255n ? x - (1n << 256n) : x);
const abs = (x: bigint) => (x < 0n ? -x : x);
const eth = (x: bigint) => Number(formatUnits(x, 18));
const tsOf = (b: number) => Math.round(ix.latestTs - (ix.latest - b) * ix.bt);
export const isPons = (t: string) => ix.tokens.has(t);

function msg(e: unknown): string {
  const x = e as { details?: string; shortMessage?: string; message?: string };
  return String(x?.details || x?.shortMessage || x?.message || e);
}

export function poolIdFor(token: string): string {
  return keccak256(encodeAbiParameters(
    [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }],
    ['0x0000000000000000000000000000000000000000', token as Address, PONS_POOL.fee, PONS_POOL.tickSpacing, ADDR.ponsHook],
  ));
}

async function getLogs(from: number, to: number, filter: Record<string, unknown>): Promise<RawLog[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await (client().request as any)({ method: 'eth_getLogs', params: [{ fromBlock: toHex(from), toBlock: toHex(to), ...filter }] })) as RawLog[];
  } catch (e) {
    if (to - from > 100 && /range|spans|too many|limit|exceed|response size|10000|timeout/i.test(msg(e))) {
      const mid = Math.floor((from + to) / 2);
      return [...(await getLogs(from, mid, filter)), ...(await getLogs(mid + 1, to, filter))];
    }
    throw e;
  }
}

/** Raw multicall (for contracts without a published ABI). Returns null for failed calls. */
async function rawMulti(calls: { to: string; data: string }[]): Promise<(Hex | null)[]> {
  const out: (Hex | null)[] = [];
  for (let i = 0; i < calls.length; i += 400) {
    const part = calls.slice(i, i + 400);
    const r = await client().readContract({
      address: ADDR.multicall3, abi: MC3_ABI, functionName: 'aggregate3',
      args: [part.map((c) => ({ target: c.to as Address, allowFailure: true, callData: c.data as Hex }))],
    });
    (r as readonly { success: boolean; returnData: Hex }[]).forEach((x) => out.push(x.success && x.returnData !== '0x' ? x.returnData : null));
  }
  return out;
}

let calibratedAt = 0;
async function calibrate(latest: number) {
  const c = client();
  const head = await c.getBlock({ blockNumber: BigInt(latest) });
  ix.latest = latest; ix.latestTs = Number(head.timestamp);
  if (Date.now() - calibratedAt > 30 * 60_000) {
    const back = 200_000;
    const old = await c.getBlock({ blockNumber: BigInt(Math.max(1, latest - back)) });
    const bt = (ix.latestTs - Number(old.timestamp)) / back;
    if (bt > 0.01 && bt < 30) ix.bt = bt;
    calibratedAt = Date.now();
  }
}

/* ---------------- token metadata ---------------- */
function addToken(addr: string, p: Partial<Token>) {
  const t = ix.tokens.get(addr);
  if (t) { Object.assign(t, Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined))); return; }
  ix.tokens.set(addr, { addr, name: '', symbol: '', decimals: 18, supply: 0, target: DEFAULT_TARGET_ETH, quoteEth: true, graduated: false, ...p });
}

async function fillMeta(addrs: string[]) {
  const todo = [...new Set(addrs)].filter((a) => { const t = ix.tokens.get(a); return t && (!t.symbol || t.logo === undefined); });
  for (let i = 0; i < todo.length; i += 100) {
    const part = todo.slice(i, i + 100);
    const r = await client().multicall({
      contracts: part.flatMap((t) => [
        ...(['name', 'symbol', 'decimals', 'totalSupply'] as const).map((fn) => ({ address: t as Address, abi: ERC20_ABI, functionName: fn })),
        ...(['logo', 'description'] as const).map((fn) => ({ address: t as Address, abi: META_ABI, functionName: fn })),
      ]),
      allowFailure: true,
    });
    part.forEach((t, j) => {
      const [n, s, d, ts, lg, ds] = r.slice(j * 6, j * 6 + 6);
      const dec = d.status === 'success' ? Number(d.result) : 18;
      const clean = (v: unknown, f: string) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) : f);
      addToken(t, {
        name: clean(n.result, 'Unnamed'), symbol: clean(s.result, t.slice(2, 6).toUpperCase()).slice(0, 16), decimals: dec,
        supply: ts.status === 'success' ? Number(formatUnits(ts.result as bigint, dec)) : 0,
        logo: lg.status === 'success' && typeof lg.result === 'string' ? lg.result.trim().slice(0, 100_000) : '',
        desc: ds.status === 'success' && typeof ds.result === 'string' ? ds.result.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 600) : '',
      });
    });
  }
}

/** Identify unknown curve contracts: keep only those created by the Pons factory. */
async function resolveCurves(curves: string[]) {
  const todo = [...new Set(curves)].filter((c) => !ix.curveToken.has(c));
  if (!todo.length) return;
  const r = await rawMulti(todo.flatMap((c) => [CURVE_SEL.factory, CURVE_SEL.token, CURVE_SEL.isEth, CURVE_SEL.graduated].map((s) => ({ to: c, data: s }))));
  todo.forEach((c, i) => {
    const [f, t, e, g] = r.slice(i * 4, i * 4 + 4);
    if (!f || !t || addrFromTopic(f) !== ADDR.ponsFactory) { ix.curveToken.set(c, null); return; }
    const token = addrFromTopic(t);
    ix.curveToken.set(c, token);
    addToken(token, { curve: c, quoteEth: !!e && BigInt(e) === 1n, graduated: !!g && BigInt(g) === 1n });
  });
}

/* ---------------- graduations (scanned far back once) ---------------- */
async function registerGraduations(logs: RawLog[]) {
  for (const l of logs) {
    const token = addrFromTopic(l.topics[1]);
    const pid = poolIdFor(token);
    addToken(token, { graduated: true, gradTs: tsOf(parseInt(l.blockNumber, 16)), poolId: pid });
    ix.poolToken.set(pid, token);
  }
}
async function scanGraduations(latest: number) {
  // Pons v2 launched mid-2026: ~70 days back covers it. Address-filtered queries allow 10M blocks.
  const stop = Math.max(1, latest - 60_000_000);
  let hi = ix.gradScanned ? ix.gradScanned - 1 : latest;
  while (hi > stop) {
    const lo = Math.max(stop, hi - MAX_ADDR_LOG_RANGE + 1);
    const logs = await getLogs(lo, hi, { address: ADDR.ponsFactory, topics: [TOPIC.graduate] });
    await registerGraduations(logs);
    hi = lo - 1;
  }
  ix.gradScanned = stop;
  // pools priced in something other than ETH are not tradeable here
  const grads = [...ix.tokens.values()].filter((t) => t.graduated && t.poolId);
  await fillMeta(grads.map((t) => t.addr));
  await refreshPools(grads.map((t) => t.addr));
  for (const t of grads) if (!ix.poolState.has(t.addr)) t.quoteEth = false;
}

/* ---------------- trades ---------------- */
async function processRange(lo: number, hi: number, forward: boolean) {
  const pools = [...ix.poolToken.keys()];
  const [fact, curveLogs, ...v4parts] = await Promise.all([
    getLogs(lo, hi, { address: ADDR.ponsFactory, topics: [[TOPIC.launch, TOPIC.graduate]] }),
    getLogs(lo, hi, { topics: [[TOPIC.curveBuy, TOPIC.curveSell]] }),
    ...Array.from({ length: Math.ceil(pools.length / 100) }, (_, i) =>
      getLogs(lo, hi, { address: ADDR.poolManager, topics: [TOPIC.v4Swap, pools.slice(i * 100, i * 100 + 100)] })),
  ]);
  const v4 = v4parts.flat();
  // launches and graduations
  for (const l of fact) {
    if (l.topics[0] === TOPIC.launch) {
      const token = addrFromTopic(l.topics[1]), curve = addrFromTopic(l.topics[2]);
      const w = words(l.data);
      ix.curveToken.set(curve, token);
      addToken(token, { curve, creator: addrFromTopic(l.topics[3]), launchTs: tsOf(parseInt(l.blockNumber, 16)), target: w[2] ? eth(w[2]) : undefined });
    }
  }
  await registerGraduations(fact.filter((l) => l.topics[0] === TOPIC.graduate));
  await resolveCurves(curveLogs.map((l) => lc(l.address)));
  // newly launched curves need the quote flag
  const unknownQuote = fact.filter((l) => l.topics[0] === TOPIC.launch).map((l) => addrFromTopic(l.topics[2]));
  if (unknownQuote.length) {
    const r = await rawMulti(unknownQuote.map((c) => ({ to: c, data: CURVE_SEL.isEth })));
    unknownQuote.forEach((c, i) => { const t = ix.tokens.get(ix.curveToken.get(c)!); if (t) t.quoteEth = !!r[i] && BigInt(r[i]!) === 1n; });
  }
  await fillMeta([...ix.tokens.values()].filter((t) => !t.symbol || t.logo === undefined).map((t) => t.addr));

  const out: Trade[] = [];
  for (const l of curveLogs) {
    const token = ix.curveToken.get(lc(l.address));
    const t = token && ix.tokens.get(token);
    if (!t || !t.quoteEth) continue;
    const w = words(l.data);
    const buy = l.topics[0] === TOPIC.curveBuy;
    const q = eth(buy ? w[0] : w[1]);
    const a = Number(formatUnits(buy ? w[1] : w[0], t.decimals));
    if (!(q > 0) || !(a > 0)) continue;
    const b = parseInt(l.blockNumber, 16);
    out.push({ b, li: parseInt(l.logIndex, 16), tx: l.transactionHash, token: t.addr, buy, q, a, ts: tsOf(b), usd: 0, px: 0, trader: addrFromTopic(l.topics[2]) });
  }
  const v4trades: Trade[] = [];
  for (const l of v4) {
    const token = ix.poolToken.get(l.topics[1]);
    const t = token && ix.tokens.get(token);
    if (!t) continue;
    const w = words(l.data);
    const a0 = signed(w[0]), a1 = signed(w[1]);
    const buy = a1 > 0n; // swapper receives token1 (the Pons token)
    const q = eth(abs(a0)), a = Number(formatUnits(abs(a1), t.decimals));
    if (!(q > 0) || !(a > 0)) continue;
    const b = parseInt(l.blockNumber, 16);
    v4trades.push({ b, li: parseInt(l.logIndex, 16), tx: l.transactionHash, token: t.addr, buy, q, a, ts: tsOf(b), usd: 0, px: 0, trader: addrFromTopic(l.topics[2]), v4: true });
  }
  if (v4trades.length) await resolveV4Traders(v4trades, lo, hi);
  out.push(...v4trades);
  const seen = new Set(ix.trades.slice(0, 600).map((s) => s.tx + s.li));
  const fresh = out.filter((s) => !seen.has(s.tx + s.li));
  ix.trades.push(...fresh);
  ix.trades.sort((x, y) => y.b - x.b || y.li - x.li);
  if (forward && ix.loaded) {
    computeUsd();
    for (const s of fresh) if (s.trader && follows[s.trader]) tradeListeners.forEach((f) => f(s));
  }
}

/** For V4 swaps the event only names the router; the trader is who sent/received the token. */
async function resolveV4Traders(trades: Trade[], lo: number, hi: number) {
  const tokens = [...new Set(trades.map((t) => t.token))];
  const pm = pad32(ADDR.poolManager);
  const logs: RawLog[] = [];
  for (let i = 0; i < tokens.length; i += 100) {
    const part = tokens.slice(i, i + 100);
    logs.push(...(await getLogs(lo, hi, { address: part, topics: [TOPIC.transfer, pm] })));
    logs.push(...(await getLogs(lo, hi, { address: part, topics: [TOPIC.transfer, null, pm] })));
  }
  const byTx = new Map<string, RawLog[]>();
  for (const l of logs) { const a = byTx.get(l.transactionHash) || []; a.push(l); byTx.set(l.transactionHash, a); }
  for (const t of trades) {
    const ls = (byTx.get(t.tx) || []).filter((l) => lc(l.address) === t.token);
    const hit = t.buy ? ls.find((l) => addrFromTopic(l.topics[1]) === ADDR.poolManager) : ls.find((l) => addrFromTopic(l.topics[2]) === ADDR.poolManager);
    if (hit) t.trader = addrFromTopic(t.buy ? hit.topics[2] : hit.topics[1]);
  }
}

/* ---------------- prices ---------------- */
function computeUsd() {
  for (const s of ix.trades) { s.usd = s.q * ix.ethUsd; s.px = s.usd / s.a; }
}

/** Price in USD per token. */
export function priceOf(token: string): number {
  const t = ix.tokens.get(token);
  if (t?.graduated) { const p = ix.poolState.get(token); if (p) return p.px * ix.ethUsd; }
  const c = ix.curveState.get(token);
  if (c && c.tR > 0 && !t?.graduated) return (c.eR / c.tR) * ix.ethUsd;
  const last = ix.trades.find((s) => s.token === token);
  return last ? last.px : 0;
}
/** Liquidity in USD: ETH raised on the curve, or pool depth after graduation. */
export function liquidityOf(token: string): number {
  const t = ix.tokens.get(token);
  if (t?.graduated) { const p = ix.poolState.get(token); return p ? 2 * p.liqEth * ix.ethUsd : 0; }
  const c = ix.curveState.get(token);
  return c ? c.real * ix.ethUsd : 0;
}
/** Bonding-curve progress towards graduation (0–1). */
export function progressOf(token: string): number {
  const t = ix.tokens.get(token);
  if (!t) return 0;
  if (t.graduated) return 1;
  const c = ix.curveState.get(token);
  return c ? Math.min(1, c.real / (t.target || DEFAULT_TARGET_ETH)) : 0;
}

async function refreshEthUsd() {
  const r = await client().readContract({ address: ADDR.ethUsdPair, abi: PAIR_ABI, functionName: 'getReserves' });
  // token0 = WETH (18), token1 = USDG (6)
  const weth = Number(formatUnits(r[0], 18)), usdg = Number(formatUnits(r[1], 6));
  if (weth > 0) ix.ethUsd = usdg / weth;
}

async function refreshCurves(tokens: string[]) {
  const list = tokens.map((t) => ix.tokens.get(t)).filter((t): t is Token => !!t && !!t.curve && !t.graduated && t.quoteEth);
  if (!list.length) return;
  const r = await rawMulti(list.flatMap((t) => [CURVE_SEL.getReserves, CURVE_SEL.realQuote, CURVE_SEL.graduated].map((s) => ({ to: t.curve!, data: s }))));
  list.forEach((t, i) => {
    const [res, real, g] = r.slice(i * 3, i * 3 + 3);
    if (g && BigInt(g) === 1n && !t.graduated) { t.graduated = true; t.poolId = poolIdFor(t.addr); ix.poolToken.set(t.poolId, t.addr); }
    if (!res) return;
    const w = words(res);
    ix.curveState.set(t.addr, { eR: eth(w[0]), tR: Number(formatUnits(w[1], t.decimals)), real: real ? eth(BigInt(real)) : 0 });
  });
}

async function refreshPools(tokens: string[]) {
  const list = tokens.map((t) => ix.tokens.get(t)).filter((t): t is Token => !!t && t.graduated && !!t.poolId);
  if (!list.length) return;
  const r = await client().multicall({
    contracts: list.flatMap((t) => [
      { address: ADDR.stateView, abi: STATEVIEW_ABI, functionName: 'getSlot0' as const, args: [t.poolId as Hex] as const },
      { address: ADDR.stateView, abi: STATEVIEW_ABI, functionName: 'getLiquidity' as const, args: [t.poolId as Hex] as const },
    ]),
    allowFailure: true,
  });
  list.forEach((t, i) => {
    const s0 = r[i * 2], L = r[i * 2 + 1];
    if (s0.status !== 'success') return;
    const sqrt = Number((s0.result as readonly [bigint, number, number, number])[0]) / 2 ** 96;
    if (!(sqrt > 0)) return;
    const tokensPerEth = sqrt * sqrt * 10 ** (18 - t.decimals);
    const liq = L.status === 'success' ? Number(L.result as bigint) : 0;
    ix.poolState.set(t.addr, { px: 1 / tokensPerEth, liqEth: liq / sqrt / 1e18 });
  });
}

/** Tokens currently shown on screen: always refreshed. */
export const focus = new Set<string>();

let lastFullGrad = 0;
export async function refreshState(extra: string[] = []) {
  await refreshEthUsd();
  const vol = new Map<string, number>();
  for (const s of ix.trades.slice(0, 20000)) vol.set(s.token, (vol.get(s.token) || 0) + s.q + 0.0001);
  const top = [...vol.entries()].sort((a, b) => b[1] - a[1]).slice(0, 400).map((x) => x[0]);
  const newest = [...ix.tokens.values()].filter((t) => t.launchTs).sort((a, b) => b.launchTs! - a.launchTs!).slice(0, 150).map((t) => t.addr);
  // all graduated pools every 5 minutes, otherwise only the active ones
  const fullGrad = Date.now() - lastFullGrad > 5 * 60_000;
  if (fullGrad) lastFullGrad = Date.now();
  const grads = fullGrad ? [...ix.tokens.values()].filter((t) => t.graduated && t.quoteEth).map((t) => t.addr) : [];
  const all = [...new Set([...top, ...newest, ...grads, ...extra, ...focus])];
  await Promise.all([refreshCurves(all), refreshPools(all)]);
}

/** Load a token opened by address (e.g. from search). */
export async function loadToken(addr: string): Promise<Token | null> {
  addr = lc(addr);
  if (!ix.tokens.has(addr)) {
    // not seen yet: is it a graduated Pons token (pool exists) or not a Pons token at all?
    addToken(addr, { graduated: true, poolId: poolIdFor(addr) });
    await fillMeta([addr]);
    await refreshPools([addr]);
    if (!ix.poolState.has(addr)) { ix.tokens.delete(addr); return null; }
    ix.poolToken.set(poolIdFor(addr), addr);
  }
  await refreshState([addr]);
  emit();
  return ix.tokens.get(addr) || null;
}

/* ---------------- sync ---------------- */
let running = false, lastSave = 0;
export async function sync(): Promise<void> {
  if (running) return;
  running = true; ix.syncing = true; ix.error = '';
  try {
    // stay a few blocks behind head: RPC nodes behind a load balancer can lag slightly
    const latest = Number(await client().getBlockNumber({ cacheTime: 0 })) - 5;
    await calibrate(latest);
    if (!ix.gradScanned) { await scanGraduations(latest); emit(); }
    const want = latest - Math.ceil((settings.windowH * 3600) / ix.bt);
    if (!ix.to || ix.to < want) { ix.trades = []; ix.to = latest; ix.from = latest + 1; }
    const fwd: [number, number][] = [], back: [number, number][] = [];
    for (let lo = ix.to + 1; lo <= latest; lo += MAX_LOG_RANGE) fwd.push([lo, Math.min(latest, lo + MAX_LOG_RANGE - 1)]);
    for (let hi = ix.from - 1; hi >= want; hi -= MAX_LOG_RANGE) back.push([Math.max(want, hi - MAX_LOG_RANGE + 1), hi]);
    if (ix.from < want) { ix.trades = ix.trades.filter((s) => s.b >= want); ix.from = want; }
    const total = [...fwd, ...back].reduce((s, [a, b]) => s + b - a + 1, 0) || 1;
    let done = 0;
    if (!ix.ethUsd) await refreshEthUsd();
    for (const [lo, hi] of fwd) {
      await processRange(lo, hi, true);
      ix.to = hi; done += hi - lo + 1; ix.progress = done / total;
    }
    if (fwd.length) { computeUsd(); emit(); }
    for (const [lo, hi] of back) {
      await processRange(lo, hi, false);
      ix.from = lo; done += hi - lo + 1; ix.progress = done / total;
      if (!ix.curveState.size) await refreshState();
      computeUsd(); emit();
    }
    await refreshState();
    computeUsd();
    ix.loaded = true; ix.progress = 1;
    if (Date.now() - lastSave > 30_000 || back.length) { lastSave = Date.now(); void persist(); }
  } catch (e) {
    ix.error = msg(e).slice(0, 200);
  } finally {
    running = false; ix.syncing = false; emit();
  }
}

const CACHE_KEY = () => 'pons-v1:' + settings.rpc;
async function persist() {
  await idbSet(CACHE_KEY(), {
    tokens: [...ix.tokens.values()], curves: [...ix.curveToken.entries()], trades: ix.trades,
    from: ix.from, to: ix.to, bt: ix.bt, latest: ix.latest, latestTs: ix.latestTs, gradScanned: ix.gradScanned,
  });
}
export async function restore() {
  const c = await idbGet<{ tokens: Token[]; curves: [string, string | null][]; trades: Trade[]; from: number; to: number; bt: number; latest: number; latestTs: number; gradScanned: number }>(CACHE_KEY());
  if (!c) return;
  c.tokens.forEach((t) => { ix.tokens.set(t.addr, t); if (t.poolId) ix.poolToken.set(t.poolId, t.addr); });
  c.curves.forEach(([a, t]) => ix.curveToken.set(a, t));
  Object.assign(ix, { trades: c.trades, from: c.from, to: c.to, bt: c.bt, latest: c.latest, latestTs: c.latestTs, gradScanned: c.gradScanned });
  emit();
}
export function resetIndex() {
  ix.tokens.clear(); ix.curveToken.clear(); ix.poolToken.clear(); ix.trades = []; ix.curveState.clear(); ix.poolState.clear();
  ix.from = ix.to = ix.gradScanned = 0; ix.loaded = false; emit();
}

/* ---------------- stats ---------------- */
export interface TokenStat {
  token: Token; price: number; liq: number; mcap: number; progress: number;
  vol: number; vol1h: number; buys: number; sells: number; tx1h: number; traders: number;
  ch5m: number; ch1h: number; ch6h: number; ch24h: number; lastTs: number;
}
let tsCache: { v: number; m: Map<string, TokenStat> } = { v: -1, m: new Map() };
export function tokenStats(): Map<string, TokenStat> {
  if (tsCache.v === ix.version) return tsCache.m;
  const now = ix.latestTs || Date.now() / 1000;
  const by = new Map<string, Trade[]>();
  for (const s of ix.trades) { let l = by.get(s.token); if (!l) by.set(s.token, (l = [])); l.push(s); }
  const m = new Map<string, TokenStat>();
  for (const token of ix.tokens.values()) {
    if (!token.symbol || !token.quoteEth) continue;
    const list = by.get(token.addr) || [];
    const recent = token.launchTs && now - token.launchTs < settings.windowH * 3600;
    if (!list.length && !recent && !token.graduated) continue;
    const price = priceOf(token.addr) || (list[0]?.px ?? 0);
    const at = (sec: number) => {
      const T = now - sec;
      const s = list.find((x) => x.ts <= T);
      if (s && s.px > 0) return (price / s.px - 1) * 100;
      // launched inside the period: change since the first trade
      const first = list[list.length - 1];
      return first && token.launchTs && token.launchTs >= T && first.px > 0 ? (price / first.px - 1) * 100 : NaN;
    };
    let vol = 0, vol1h = 0, buys = 0, sells = 0, tx1h = 0; const tr = new Set<string>();
    for (const s of list) {
      vol += s.usd; if (s.buy) buys++; else sells++;
      if (s.ts >= now - 3600) { vol1h += s.usd; tx1h++; }
      if (s.trader) tr.add(s.trader);
    }
    m.set(token.addr, {
      token, price, liq: liquidityOf(token.addr), mcap: price * token.supply, progress: progressOf(token.addr),
      vol, vol1h, buys, sells, tx1h, traders: tr.size,
      ch5m: at(300), ch1h: at(3600), ch6h: at(21600), ch24h: at(86400), lastTs: list[0]?.ts ?? token.launchTs ?? 0,
    });
  }
  tsCache = { v: ix.version, m };
  return m;
}

export interface TraderStat { addr: string; pnl: number; vol: number; trades: number; buys: number; sells: number; wins: number; tokens: number; bot: boolean; last: number }
const trCache = new Map<string, { v: number; r: TraderStat[] }>();
/**
 * Per-trader PnL over the period: sell proceeds − buy cost + value of tokens still held.
 * If a trader sold more than they bought in the period, only the part with a known cost is counted.
 */
export function traderStats(periodSec: number, onlyAddr?: string): TraderStat[] {
  const key = periodSec + ':' + (onlyAddr || '');
  const c = trCache.get(key); if (c && c.v === ix.version) return c.r;
  const since = (ix.latestTs || Date.now() / 1000) - periodSec;
  const per = new Map<string, Map<string, { inU: number; outU: number; bought: number; sold: number }>>();
  const meta = new Map<string, { trades: number; buys: number; sells: number; vol: number; last: number }>();
  for (const s of ix.trades) {
    if (s.ts < since) break;
    if (!s.trader || (onlyAddr && s.trader !== onlyAddr)) continue;
    let m = meta.get(s.trader); if (!m) meta.set(s.trader, (m = { trades: 0, buys: 0, sells: 0, vol: 0, last: s.ts }));
    m.trades++; m.vol += s.usd; if (s.buy) m.buys++; else m.sells++;
    let t = per.get(s.trader); if (!t) per.set(s.trader, (t = new Map()));
    let x = t.get(s.token); if (!x) t.set(s.token, (x = { inU: 0, outU: 0, bought: 0, sold: 0 }));
    if (s.buy) { x.inU += s.usd; x.bought += s.a; } else { x.outU += s.usd; x.sold += s.a; }
  }
  const out: TraderStat[] = [];
  for (const [addr, toks] of per) {
    let pnl = 0, wins = 0, n = 0;
    for (const [tk, x] of toks) {
      if (!x.bought) continue;
      const matched = x.sold > x.bought ? x.outU * (x.bought / x.sold) : x.outU;
      // remaining tokens are valued at most at the liquidity they could actually be sold into
      const p = matched - x.inU + Math.min(Math.max(0, x.bought - x.sold) * priceOf(tk), liquidityOf(tk));
      pnl += p; n++; if (p > 0) wins++;
    }
    const m = meta.get(addr)!;
    const bot = m.trades / Math.max(1, periodSec / 3600) > 40; // >40 trades/hour: almost certainly a bot
    out.push({ addr, pnl, vol: m.vol, trades: m.trades, buys: m.buys, sells: m.sells, wins: n ? wins / n : 0, tokens: n, bot, last: m.last });
  }
  out.sort((a, b) => b.pnl - a.pnl);
  trCache.set(key, { v: ix.version, r: out });
  return out;
}
