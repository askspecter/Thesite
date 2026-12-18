// Indexer on-chain di dalam browser: membaca event Swap Uniswap V2 di Robinhood Chain
// langsung dari RPC (tanpa server), lalu menghitung harga, volume, dan statistik trader.
import { parseAbi, formatUnits, toHex, type Address } from 'viem';
import { ADDR, KNOWN_ROUTERS, MAX_LOG_RANGE, TOPIC_PAIR_CREATED, TOPIC_SWAP, USDG_DECIMALS } from './config';
import { client, txClient } from './rpc';
import { idbGet, idbSet } from './db';
import { settings, follows } from './store';

export interface Token { addr: string; name: string; symbol: string; decimals: number; supply: number }
export interface Pair { addr: string; token: string; quote: 'eth' | 'usd'; tokenIs0: boolean; created?: number; ref?: boolean }
export interface Swap {
  b: number; li: number; tx: string; pair: string; token: string; buy: boolean;
  q: number; // jumlah quote (ETH atau USD)
  a: number; // jumlah token
  ts: number; usd: number; px: number; // px = harga USD per token saat transaksi
  trader?: string; bot?: boolean;
}
interface RawLog { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string }

const PAIR_ABI = parseAbi([
  'function token0() view returns (address)', 'function token1() view returns (address)',
  'function factory() view returns (address)', 'function getReserves() view returns (uint112,uint112,uint32)',
]);
export const ERC20_ABI = parseAbi([
  'function name() view returns (string)', 'function symbol() view returns (string)',
  'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
]);
const FACTORY_ABI = parseAbi(['function getPair(address,address) view returns (address)']);

export const ix = {
  pairs: new Map<string, Pair | null>(), // null = bukan pair yang relevan
  tokens: new Map<string, Token>(),
  tokenPairs: new Map<string, string[]>(),
  swaps: [] as Swap[], // terbaru di depan
  reserves: new Map<string, { rq: number; rt: number }>(),
  from: 0, to: 0, latest: 0, latestTs: 0, bt: 0.105,
  ethUsd: 0, progress: 1, syncing: false, error: '', loaded: false, version: 0,
};

/* ---------------- event ---------------- */
type Fn = () => void;
const listeners = new Set<Fn>();
export function onUpdate(f: Fn) { listeners.add(f); return () => listeners.delete(f); }
function emit() { ix.version++; listeners.forEach((f) => f()); }
const tradeListeners = new Set<(s: Swap) => void>();
export function onFollowedTrade(f: (s: Swap) => void) { tradeListeners.add(f); }

/* ---------------- util ---------------- */
const lc = (a: string) => a.toLowerCase();
const addrFromTopic = (t: string) => '0x' + t.slice(26).toLowerCase();
const tsOf = (b: number) => Math.round(ix.latestTs - (ix.latest - b) * ix.bt);
export const isQuote = (t: string) => t === ADDR.weth || t === ADDR.usdg;
export const quoteUsd = (q: 'eth' | 'usd') => (q === 'usd' ? 1 : ix.ethUsd);

function msg(e: unknown): string {
  const x = e as { details?: string; shortMessage?: string; message?: string };
  return String(x?.details || x?.shortMessage || x?.message || e);
}

async function getLogs(from: number, to: number, filter: Record<string, unknown>): Promise<RawLog[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await (client().request as any)({ method: 'eth_getLogs', params: [{ fromBlock: toHex(from), toBlock: toHex(to), ...filter }] })) as RawLog[];
  } catch (e) {
    if (to - from > 200 && /range|spans|too many|limit|exceed|response size|10000|timeout/i.test(msg(e))) {
      const mid = Math.floor((from + to) / 2);
      return [...(await getLogs(from, mid, filter)), ...(await getLogs(mid + 1, to, filter))];
    }
    throw e;
  }
}

/** Ukur waktu per blok dan timestamp blok terbaru. */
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

/* ---------------- metadata pair & token ---------------- */
function setPair(addr: string, t0: string, t1: string, created?: number) {
  t0 = lc(t0); t1 = lc(t1);
  let p: Pair | null = null;
  if (addr === ADDR.ethUsdPair) p = { addr, token: ADDR.weth, quote: 'usd', tokenIs0: t0 === ADDR.weth, ref: true };
  else if (isQuote(t0) && isQuote(t1)) p = null;
  else if (t0 === ADDR.weth || t1 === ADDR.weth) p = { addr, token: t0 === ADDR.weth ? t1 : t0, quote: 'eth', tokenIs0: t1 === ADDR.weth };
  else if (t0 === ADDR.usdg || t1 === ADDR.usdg) p = { addr, token: t0 === ADDR.usdg ? t1 : t0, quote: 'usd', tokenIs0: t1 === ADDR.usdg };
  if (p && created) p.created = created;
  const prev = ix.pairs.get(addr);
  if (prev && p && prev.created && !p.created) p.created = prev.created;
  ix.pairs.set(addr, p);
  if (p) {
    const l = ix.tokenPairs.get(p.token) || [];
    if (!l.includes(addr)) { l.push(addr); ix.tokenPairs.set(p.token, l); }
  }
}

async function resolvePairs(addrs: string[]) {
  const todo = addrs.filter((a) => !ix.pairs.has(a));
  for (let i = 0; i < todo.length; i += 250) {
    const part = todo.slice(i, i + 250);
    const r = await client().multicall({
      contracts: part.flatMap((p) => (['token0', 'token1', 'factory'] as const).map((fn) => ({ address: p as Address, abi: PAIR_ABI, functionName: fn }))),
      allowFailure: true,
    });
    part.forEach((p, j) => {
      const [a, b, f] = r.slice(j * 3, j * 3 + 3);
      if (a.status !== 'success' || b.status !== 'success' || f.status !== 'success' || lc(f.result as string) !== ADDR.factory) ix.pairs.set(p, null);
      else setPair(p, a.result as string, b.result as string);
    });
  }
}

export async function resolveTokens(addrs: string[]) {
  const todo = [...new Set(addrs)].filter((a) => !ix.tokens.has(a));
  for (let i = 0; i < todo.length; i += 150) {
    const part = todo.slice(i, i + 150);
    const r = await client().multicall({
      contracts: part.flatMap((t) => (['name', 'symbol', 'decimals', 'totalSupply'] as const).map((fn) => ({ address: t as Address, abi: ERC20_ABI, functionName: fn }))),
      allowFailure: true,
    });
    part.forEach((t, j) => {
      const [n, s, d, ts] = r.slice(j * 4, j * 4 + 4);
      const dec = d.status === 'success' ? Number(d.result) : 18;
      const clean = (v: unknown, f: string) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) : f);
      ix.tokens.set(t, {
        addr: t,
        name: clean(n.result, 'Tanpa nama'),
        symbol: clean(s.result, t.slice(2, 6).toUpperCase()).slice(0, 16),
        decimals: dec,
        supply: ts.status === 'success' ? Number(formatUnits(ts.result as bigint, dec)) : 0,
      });
    });
  }
}

/* ---------------- swap ---------------- */
function decodeSwap(l: RawLog): Swap | null {
  const p = ix.pairs.get(lc(l.address));
  if (!p) return null;
  const tk = ix.tokens.get(p.token);
  const tdec = p.ref ? 18 : tk?.decimals;
  if (tdec === undefined) return null;
  const d = l.data.slice(2);
  const n = (i: number) => BigInt('0x' + d.slice(i * 64, i * 64 + 64));
  const [a0in, a1in, a0out, a1out] = [n(0), n(1), n(2), n(3)];
  const tIn = p.tokenIs0 ? a0in : a1in, tOut = p.tokenIs0 ? a0out : a1out;
  const qIn = p.tokenIs0 ? a1in : a0in, qOut = p.tokenIs0 ? a1out : a0out;
  const buy = tOut > tIn;
  const qdec = p.quote === 'usd' ? USDG_DECIMALS : 18;
  const a = Number(formatUnits(buy ? tOut - tIn : tIn - tOut, tdec));
  const q = Number(formatUnits(buy ? (qIn > qOut ? qIn - qOut : 0n) : (qOut > qIn ? qOut - qIn : 0n), qdec));
  if (!(a > 0) || !(q > 0)) return null;
  const b = parseInt(l.blockNumber, 16);
  return { b, li: parseInt(l.logIndex, 16), tx: l.transactionHash, pair: p.addr, token: p.token, buy, q, a, ts: tsOf(b), usd: 0, px: 0 };
}

const TOPIC_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const pad32 = (a: string) => '0x' + a.slice(2).padStart(64, '0');

/**
 * Tentukan alamat trader tanpa membuka setiap transaksi (RPC publik dibatasi):
 * - beli lewat router: penerima di event Swap adalah trader;
 * - jual lewat router: pengirim token ke pair (event Transfer) adalah trader;
 * - sisanya dicari lewat eth_getTransactionByHash.
 * Swap yang dipanggil langsung oleh kontrak selain router ditandai bot.
 */
async function resolveTraders(sw: Swap[], raw: Map<string, RawLog>, lo: number, hi: number) {
  const pairsSet = new Set(ix.pairs.keys());
  const needSell: Swap[] = [];
  const rest: Swap[] = [];
  const sender = new Map<Swap, string>();
  for (const s of sw) {
    const l = raw.get(s.tx + s.li)!;
    const from = addrFromTopic(l.topics[1]), to = addrFromTopic(l.topics[2]);
    sender.set(s, from);
    s.bot = false;
    if (s.buy) {
      // penerima token = trader, kecuali kontrak pemanggil menyimpan token sendiri (pola bot arbitrase)
      if (to === from && !KNOWN_ROUTERS.has(from)) { s.trader = to; s.bot = true; }
      else if (!KNOWN_ROUTERS.has(to) && !pairsSet.has(to)) s.trader = to;
      else rest.push(s);
    } else needSell.push(s);
  }
  if (needSell.length) {
    const tokens = [...new Set(needSell.map((s) => s.token))];
    const pairs = [...new Set(needSell.map((s) => pad32(s.pair)))];
    const tr: RawLog[] = [];
    for (let i = 0; i < tokens.length; i += 100) {
      for (let j = 0; j < pairs.length; j += 100) {
        tr.push(...(await getLogs(lo, hi, { address: tokens.slice(i, i + 100), topics: [TOPIC_TRANSFER, null, pairs.slice(j, j + 100)] })));
      }
    }
    const byTx = new Map<string, RawLog[]>();
    for (const l of tr) { const k = l.transactionHash; const a = byTx.get(k) || []; a.push(l); byTx.set(k, a); }
    for (const s of needSell) {
      const t = (byTx.get(s.tx) || []).find((l) => lc(l.address) === s.token && addrFromTopic(l.topics[2]) === s.pair);
      const from = t && addrFromTopic(t.topics[1]);
      if (from && from === sender.get(s) && !KNOWN_ROUTERS.has(from)) { s.trader = from; s.bot = true; }
      else if (from && !KNOWN_ROUTERS.has(from) && !pairsSet.has(from)) s.trader = from;
      else rest.push(s);
    }
  }
  const hashes = [...new Set(rest.map((s) => s.tx))];
  const map = new Map<string, string>();
  const tc = txClient();
  for (let i = 0; i < hashes.length; i += 150) {
    const part = hashes.slice(i, i + 150);
    const res = await Promise.all(part.map((h) => tc.getTransaction({ hash: h as `0x${string}` }).catch(() => null)));
    res.forEach((t, j) => { if (t) map.set(part[j], lc(t.from)); });
  }
  for (const s of rest) s.trader = map.get(s.tx);
}

async function processRange(lo: number, hi: number, forward: boolean) {
  const [sw, pc] = await Promise.all([
    getLogs(lo, hi, { topics: [TOPIC_SWAP] }),
    getLogs(lo, hi, { address: ADDR.factory, topics: [TOPIC_PAIR_CREATED] }),
  ]);
  for (const l of pc) setPair('0x' + l.data.slice(26, 66).toLowerCase(), addrFromTopic(l.topics[1]), addrFromTopic(l.topics[2]), tsOf(parseInt(l.blockNumber, 16)));
  await resolvePairs([...new Set(sw.map((l) => lc(l.address)))]);
  const need = new Set<string>();
  for (const l of sw) { const p = ix.pairs.get(lc(l.address)); if (p && !p.ref) need.add(p.token); }
  for (const l of pc) { const p = ix.pairs.get('0x' + l.data.slice(26, 66).toLowerCase()); if (p && !p.ref) need.add(p.token); }
  await resolveTokens([...need]);
  const raw = new Map<string, RawLog>();
  const decoded: Swap[] = [];
  for (const l of sw) { const s = decodeSwap(l); if (s) { decoded.push(s); raw.set(s.tx + s.li, l); } }
  await resolveTraders(decoded, raw, lo, hi);
  const seen = new Set(ix.swaps.length ? ix.swaps.slice(0, 400).map((s) => s.tx + s.li) : []);
  const fresh = decoded.filter((s) => !seen.has(s.tx + s.li));
  ix.swaps.push(...fresh);
  ix.swaps.sort((x, y) => y.b - x.b || y.li - x.li);
  if (forward && ix.loaded) {
    computeUsd();
    for (const s of fresh) if (s.trader && follows[s.trader]) tradeListeners.forEach((f) => f(s));
  }
}

/* ---------------- harga ---------------- */
function computeUsd() {
  let eth = 0;
  for (let i = ix.swaps.length - 1; i >= 0; i--) { const s = ix.swaps[i]; if (s.pair === ADDR.ethUsdPair) { eth = s.q / s.a; break; } }
  if (!eth) eth = ix.ethUsd;
  for (let i = ix.swaps.length - 1; i >= 0; i--) {
    const s = ix.swaps[i];
    const p = ix.pairs.get(s.pair);
    if (s.pair === ADDR.ethUsdPair) eth = s.q / s.a;
    const qu = p?.quote === 'usd' ? 1 : eth || ix.ethUsd;
    s.usd = s.q * qu; s.px = s.usd / s.a;
  }
}

/** Pair dengan likuiditas terbesar untuk token. */
export function bestPair(token: string): string | undefined {
  let best: string | undefined, bv = -1;
  for (const p of ix.tokenPairs.get(token) || []) {
    const r = ix.reserves.get(p), pr = ix.pairs.get(p);
    const v = r && pr ? r.rq * quoteUsd(pr.quote) : 0;
    if (v > bv) { bv = v; best = p; }
  }
  return best;
}
export function priceOf(token: string): number {
  const bp = bestPair(token);
  const r = bp && ix.reserves.get(bp), p = bp && ix.pairs.get(bp);
  if (r && p && r.rt > 0) return (r.rq / r.rt) * quoteUsd(p.quote);
  const last = ix.swaps.find((s) => s.token === token);
  return last ? last.px : 0;
}
export function liquidityOf(token: string): number {
  let v = 0;
  for (const p of ix.tokenPairs.get(token) || []) { const r = ix.reserves.get(p), pr = ix.pairs.get(p); if (r && pr) v += 2 * r.rq * quoteUsd(pr.quote); }
  return v;
}

/** Token yang sedang dibuka di layar: harga & likuiditasnya selalu diperbarui. */
export const focus = new Set<string>();

export async function refreshReserves(extra: string[] = []) {
  const vol = new Map<string, number>();
  for (const s of ix.swaps.slice(0, 8000)) vol.set(s.token, (vol.get(s.token) || 0) + s.usd + 1);
  const top = [...vol.entries()].sort((a, b) => b[1] - a[1]).slice(0, 300).map((x) => x[0]);
  const newest = [...ix.pairs.values()].filter((p): p is Pair => !!p && !!p.created).sort((a, b) => b.created! - a.created!).slice(0, 80);
  const set = new Set<string>([ADDR.ethUsdPair]);
  for (const t of [...top, ...extra, ...focus]) for (const p of ix.tokenPairs.get(t) || []) set.add(p);
  newest.forEach((p) => set.add(p.addr));
  const list = [...set].filter((p) => ix.pairs.get(p));
  for (let i = 0; i < list.length; i += 300) {
    const part = list.slice(i, i + 300);
    const r = await client().multicall({ contracts: part.map((p) => ({ address: p as Address, abi: PAIR_ABI, functionName: 'getReserves' as const })), allowFailure: true });
    part.forEach((addr, j) => {
      const x = r[j]; const p = ix.pairs.get(addr);
      if (x.status !== 'success' || !p) return;
      const [r0, r1] = x.result as readonly [bigint, bigint, number];
      const tdec = p.ref ? 18 : ix.tokens.get(p.token)?.decimals ?? 18;
      const qdec = p.quote === 'usd' ? USDG_DECIMALS : 18;
      const rt = Number(formatUnits(p.tokenIs0 ? r0 : r1, tdec)), rq = Number(formatUnits(p.tokenIs0 ? r1 : r0, qdec));
      ix.reserves.set(addr, { rq, rt });
      if (p.ref && rt > 0) ix.ethUsd = rq / rt;
    });
  }
}

/** Muat token yang belum terindeks (mis. dari pencarian alamat). */
export async function loadToken(addr: string): Promise<Token | null> {
  addr = lc(addr);
  await resolveTokens([addr]);
  const t = ix.tokens.get(addr);
  if (!t || (!t.supply && t.name === 'Tanpa nama')) return null;
  if (!(ix.tokenPairs.get(addr) || []).length) {
    const c = client();
    const [pw, pu] = await Promise.all([ADDR.weth, ADDR.usdg].map((q) => c.readContract({ address: ADDR.factory, abi: FACTORY_ABI, functionName: 'getPair', args: [addr as Address, q] }).catch(() => null)));
    const zero = /^0x0{40}$/i;
    const found = [pw, pu].filter((p): p is Address => !!p && !zero.test(p)).map(lc);
    for (const p of found) ix.pairs.delete(p);
    await resolvePairs(found);
  }
  await refreshReserves([addr]);
  emit();
  return t;
}

/* ---------------- sinkronisasi ---------------- */
let running = false, lastSave = 0;
export async function sync(): Promise<void> {
  if (running) return;
  running = true; ix.syncing = true; ix.error = '';
  try {
    // beberapa blok di belakang head: node RPC di balik load balancer bisa sedikit tertinggal
    const latest = Number(await client().getBlockNumber({ cacheTime: 0 })) - 5;
    await calibrate(latest);
    const want = latest - Math.ceil((settings.windowH * 3600) / ix.bt);
    if (!ix.to || ix.to < want) { ix.swaps = []; ix.to = latest; ix.from = latest + 1; }
    const fwd: [number, number][] = [], back: [number, number][] = [];
    for (let lo = ix.to + 1; lo <= latest; lo += MAX_LOG_RANGE) fwd.push([lo, Math.min(latest, lo + MAX_LOG_RANGE - 1)]);
    for (let hi = ix.from - 1; hi >= want; hi -= MAX_LOG_RANGE) back.push([Math.max(want, hi - MAX_LOG_RANGE + 1), hi]);
    if (ix.from < want) { ix.swaps = ix.swaps.filter((s) => s.b >= want); ix.from = want; }
    const total = [...fwd, ...back].reduce((s, [a, b]) => s + b - a + 1, 0) || 1;
    let done = 0;
    for (const [lo, hi] of fwd) {
      await processRange(lo, hi, true);
      ix.to = hi; done += hi - lo + 1; ix.progress = done / total;
    }
    if (fwd.length) { computeUsd(); emit(); }
    for (const [lo, hi] of back) {
      await processRange(lo, hi, false);
      ix.from = lo; done += hi - lo + 1; ix.progress = done / total;
      if (!ix.reserves.size) await refreshReserves();
      computeUsd(); emit();
    }
    await refreshReserves();
    computeUsd();
    ix.loaded = true; ix.progress = 1;
    if (Date.now() - lastSave > 30_000 || back.length) { lastSave = Date.now(); void persist(); }
  } catch (e) {
    ix.error = msg(e).slice(0, 200);
  } finally {
    running = false; ix.syncing = false; emit();
  }
}

const CACHE_KEY = () => 'v1:' + settings.rpc;
async function persist() {
  await idbSet(CACHE_KEY(), {
    pairs: [...ix.pairs.entries()], tokens: [...ix.tokens.values()], swaps: ix.swaps,
    from: ix.from, to: ix.to, bt: ix.bt, latest: ix.latest, latestTs: ix.latestTs,
  });
}
export async function restore() {
  const c = await idbGet<{ pairs: [string, Pair | null][]; tokens: Token[]; swaps: Swap[]; from: number; to: number; bt: number; latest: number; latestTs: number }>(CACHE_KEY());
  if (!c) return;
  for (const [a, p] of c.pairs) { ix.pairs.set(a, p); if (p) { const l = ix.tokenPairs.get(p.token) || []; l.push(a); ix.tokenPairs.set(p.token, l); } }
  c.tokens.forEach((t) => ix.tokens.set(t.addr, t));
  Object.assign(ix, { swaps: c.swaps, from: c.from, to: c.to, bt: c.bt, latest: c.latest, latestTs: c.latestTs });
  emit();
}
export function resetIndex() {
  ix.pairs.clear(); ix.tokens.clear(); ix.tokenPairs.clear(); ix.swaps = []; ix.reserves.clear();
  ix.from = ix.to = 0; ix.loaded = false; emit();
}

/* ---------------- statistik ---------------- */
export interface TokenStat {
  token: Token; price: number; liq: number; mcap: number;
  vol: number; vol1h: number; buys: number; sells: number; tx1h: number; traders: number;
  ch5m: number; ch1h: number; ch6h: number; ch24h: number; created?: number; lastTs: number;
}
let tsCache: { v: number; m: Map<string, TokenStat> } = { v: -1, m: new Map() };
export function tokenStats(): Map<string, TokenStat> {
  if (tsCache.v === ix.version) return tsCache.m;
  const now = ix.latestTs || Date.now() / 1000;
  const by = new Map<string, Swap[]>();
  for (const s of ix.swaps) { if (isQuote(s.token)) continue; let l = by.get(s.token); if (!l) by.set(s.token, (l = [])); l.push(s); }
  // token baru tanpa swap tetap ditampilkan
  for (const p of ix.pairs.values()) if (p && p.created && !p.ref && !by.has(p.token)) by.set(p.token, []);
  const m = new Map<string, TokenStat>();
  for (const [addr, list] of by) {
    const token = ix.tokens.get(addr); if (!token) continue;
    const price = priceOf(addr) || (list[0]?.px ?? 0);
    const at = (sec: number) => { const T = now - sec; const s = list.find((x) => x.ts <= T) || list[list.length - 1]; return s && s.px > 0 && list[list.length - 1].ts <= T + sec * 0.9 ? (price / s.px - 1) * 100 : NaN; };
    let vol = 0, vol1h = 0, buys = 0, sells = 0, tx1h = 0; const tr = new Set<string>();
    for (const s of list) {
      vol += s.usd; if (s.buy) buys++; else sells++;
      if (s.ts >= now - 3600) { vol1h += s.usd; tx1h++; }
      if (s.trader) tr.add(s.trader);
    }
    const created = Math.max(...(ix.tokenPairs.get(addr) || []).map((p) => ix.pairs.get(p)?.created || 0)) || undefined;
    m.set(addr, {
      token, price, liq: liquidityOf(addr), mcap: price * token.supply, vol, vol1h, buys, sells, tx1h, traders: tr.size,
      ch5m: at(300), ch1h: at(3600), ch6h: at(21600), ch24h: at(86400), created, lastTs: list[0]?.ts ?? created ?? 0,
    });
  }
  tsCache = { v: ix.version, m };
  return m;
}

export interface TraderStat { addr: string; pnl: number; vol: number; trades: number; buys: number; sells: number; wins: number; tokens: number; bot: boolean; last: number; best?: { token: string; pnl: number } }
const trCache = new Map<string, { v: number; r: TraderStat[] }>();
/**
 * PnL per trader dalam periode: hasil jual - modal beli + nilai sisa token saat ini.
 * Jika menjual lebih banyak dari yang dibeli dalam periode, hanya bagian yang modalnya diketahui yang dihitung.
 */
export function traderStats(periodSec: number, onlyAddr?: string): TraderStat[] {
  const key = periodSec + ':' + (onlyAddr || '');
  const c = trCache.get(key); if (c && c.v === ix.version) return c.r;
  const since = (ix.latestTs || Date.now() / 1000) - periodSec;
  const per = new Map<string, Map<string, { inU: number; outU: number; bought: number; sold: number }>>();
  const meta = new Map<string, { trades: number; buys: number; sells: number; vol: number; bot: boolean; last: number }>();
  for (const s of ix.swaps) {
    if (s.ts < since) break;
    if (!s.trader || isQuote(s.token) || (onlyAddr && s.trader !== onlyAddr)) continue;
    let m = meta.get(s.trader); if (!m) meta.set(s.trader, (m = { trades: 0, buys: 0, sells: 0, vol: 0, bot: false, last: s.ts }));
    m.trades++; m.vol += s.usd; if (s.buy) m.buys++; else m.sells++; if (s.bot) m.bot = true;
    let t = per.get(s.trader); if (!t) per.set(s.trader, (t = new Map()));
    let x = t.get(s.token); if (!x) t.set(s.token, (x = { inU: 0, outU: 0, bought: 0, sold: 0 }));
    if (s.buy) { x.inU += s.usd; x.bought += s.a; } else { x.outU += s.usd; x.sold += s.a; }
  }
  const out: TraderStat[] = [];
  for (const [addr, toks] of per) {
    let pnl = 0, wins = 0, n = 0; let best: { token: string; pnl: number } | undefined;
    for (const [tk, x] of toks) {
      if (!x.bought) continue; // tanpa pembelian di periode ini, modal tidak diketahui
      const matched = x.sold > x.bought ? x.outU * (x.bought / x.sold) : x.outU;
      // nilai sisa token dibatasi setengah likuiditas: tidak mungkin dijual lebih dari itu
      const p = matched - x.inU + Math.min(Math.max(0, x.bought - x.sold) * priceOf(tk), liquidityOf(tk) / 2);
      pnl += p; n++; if (p > 0) wins++;
      if (!best || p > best.pnl) best = { token: tk, pnl: p };
    }
    const m = meta.get(addr)!;
    const hf = m.trades / Math.max(1, periodSec / 3600) > 40; // >40 trade/jam: hampir pasti bot
    out.push({ addr, pnl, vol: m.vol, trades: m.trades, buys: m.buys, sells: m.sells, wins: n ? wins / n : 0, tokens: n, bot: m.bot || hf, last: m.last, best });
  }
  out.sort((a, b) => b.pnl - a.pnl);
  trCache.set(key, { v: ix.version, r: out });
  return out;
}
