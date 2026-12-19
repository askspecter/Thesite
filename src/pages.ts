// All app screens. Each returns HTML; actions are handled through data-act attributes in main.ts.
import { ix, tokenStats, traderStats, priceOf, liquidityOf, progressOf, type TokenStat, type Trade } from './indexer';
import { wallet } from './wallet';
import { settings, follows, watch, myTrades } from './store';
import { esc, short, usd, sUsd, pct, cls, usdPrice, compact, ago } from './format';
import { avatar, nameOf, tokenIcon } from './avatar';
import { icon } from './ui';
import { EXPLORER, DEFAULT_TARGET_ETH } from './config';

export const ui = {
  homeTab: 'trend', feedTab: 'follow', trTab: 'rank', period: 3600, tf: 60, tokTab: 'trades', trdTab: 'pos',
  minLiq: 100, hideDead: true, q: '',
};

/* ---------- building blocks ---------- */
const PERIODS: [number, string][] = [[3600, '1H'], [21600, '6H'], [86400, '24H']];
function chips(key: string, cur: string | number, opts: [string | number, string][], disabledAbove?: number) {
  return `<div class="chips">${opts.map(([v, l]) => {
    const dis = disabledAbove !== undefined && +v > disabledAbove;
    return `<button class="chip ${String(v) === String(cur) ? 'on' : ''}" data-act="ui" data-k="${key}" data-v="${v}" ${dis ? 'disabled title="Load more history in Profile → Settings"' : ''}>${l}</button>`;
  }).join('')}</div>`;
}
function tabs(key: string, cur: string, opts: [string, string][]) {
  return `<div class="tabs">${opts.map(([v, l]) => `<button class="${v === cur ? 'on' : ''}" data-act="ui" data-k="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
}
const empty = (t: string, sub = '') => `<div class="empty"><p>${t}</p>${sub ? `<small>${sub}</small>` : ''}</div>`;
const windowSec = () => settings.windowH * 3600;
const topbar = (title: string, right = '<span></span>') => `<div class="topbar"><button class="iconbtn" data-act="back" aria-label="Back">${icon('back')}</button><span>${title}</span>${right}</div>`;

function syncBar(): string {
  if (ix.error) return `<div class="banner err">Couldn't load data: ${esc(ix.error)} <button class="btn sm" data-act="resync">Retry</button></div>`;
  if (!ix.loaded || ix.progress < 1) {
    const p = Math.round(ix.progress * 100);
    return `<div class="banner"><span>Reading Pons activity from Robinhood Chain… ${p}%</span><div class="bar"><i style="width:${p}%"></i></div></div>`;
  }
  return '';
}

function progressBar(p: number, small = false) {
  return `<div class="prog ${small ? 'sm' : ''}"><i style="width:${Math.round(p * 100)}%"></i></div>`;
}

function venueBadge(s: TokenStat) {
  return s.token.graduated ? '<span class="badge grad">Graduated</span>' : '';
}

function riskBadges(s: TokenStat): string {
  const b: string[] = [];
  if (s.token.graduated) b.push('<span class="badge grad">Graduated · Uniswap V4</span>');
  else b.push('<span class="badge">Bonding curve</span>');
  if (!s.token.graduated && s.liq < 20) b.push('<span class="badge red">Curve emptied</span>');
  else if (s.token.graduated && s.liq < 5000) b.push('<span class="badge warn">Low liquidity</span>');
  if (s.token.launchTs && ix.latestTs - s.token.launchTs < 3600) b.push('<span class="badge">New</span>');
  const same = [...tokenStats().values()].filter((x) => x.token.symbol.toLowerCase() === s.token.symbol.toLowerCase()).length;
  if (same > 1) b.push(`<span class="badge warn" title="${same} tokens share this ticker — check the contract address">Duplicate ticker</span>`);
  return b.join('');
}

function tokenRow(s: TokenStat, ch: number, sub?: string): string {
  return `<a class="row" data-go="#/token/${s.token.addr}">
    ${tokenIcon(s.token.symbol, s.token.addr)}
    <div class="grow"><div class="t1">${esc(s.token.symbol)} ${venueBadge(s)}</div>
    <div class="t2">${sub ?? `MC ${usd(s.mcap)}${s.token.launchTs ? ' · ' + ago(s.token.launchTs) : ''}`}</div>
    ${s.token.graduated ? '' : progressBar(s.progress, true)}</div>
    <div class="right"><div class="t1 mono">${usdPrice(s.price)}</div><div class="t2 mono ${cls(ch)}">${isFinite(ch) ? pct(ch) : '–'}</div></div></a>`;
}

function tradeRow(s: Trade, opt: { token?: boolean; trader?: boolean; copy?: boolean } = {}): string {
  const t = ix.tokens.get(s.token);
  const sym = esc(t?.symbol || '?');
  const who = s.trader ? `<a data-go="#/trader/${s.trader}" class="who">${esc(nameOf(s.trader))}</a>` : '<span class="muted">?</span>';
  return `<div class="row">
    ${opt.trader !== false && s.trader ? `<a data-go="#/trader/${s.trader}">${avatar(s.trader, 36)}</a>` : tokenIcon(t?.symbol || '?', s.token, 36)}
    <div class="grow"><div class="t1">${opt.trader !== false ? who + ' ' : ''}<span class="${s.buy ? 'up' : 'down'}">${s.buy ? 'bought' : 'sold'}</span>
      ${opt.token !== false ? `<a data-go="#/token/${s.token}" class="tok">${compact(s.a)} ${sym}</a>` : `<span class="mono">${compact(s.a)}</span>`}</div>
      <div class="t2"><span class="mono">${usd(s.usd)}</span> · ${s.q < 0.001 ? s.q.toExponential(1) : s.q.toFixed(4)} ETH · <a href="${EXPLORER}/tx/${s.tx}" target="_blank" rel="noopener noreferrer">${ago(s.ts)} ago</a></div></div>
    ${opt.copy && s.buy ? `<button class="btn sm" data-act="copytrade" data-t="${s.token}">Copy</button>` : ''}
  </div>`;
}

function followBtn(a: string) {
  const on = !!follows[a];
  return `<button class="btn sm ${on ? '' : 'pri'}" data-act="follow" data-a="${a}">${on ? 'Following' : 'Follow'}</button>`;
}

export function portfolioValue(): { total: number; tokens: number } {
  let tokens = 0;
  for (const [t, a] of wallet.balances) tokens += Math.min(a * priceOf(t), liquidityOf(t) || 0);
  return { total: tokens + wallet.eth * ix.ethUsd, tokens };
}

/* ---------- Home ---------- */
export function home(): string {
  const st = [...tokenStats().values()];
  const alive = (s: TokenStat) => !ui.hideDead || s.liq >= ui.minLiq;
  let list: TokenStat[] = [], key: keyof TokenStat = 'ch1h';
  if (ui.homeTab === 'trend') list = st.filter((s) => alive(s) && s.tx1h > 0).sort((a, b) => b.vol1h - a.vol1h || b.tx1h - a.tx1h);
  else if (ui.homeTab === 'new') { list = st.filter((s) => s.token.launchTs && alive(s)).sort((a, b) => (b.token.launchTs || 0) - (a.token.launchTs || 0)); key = 'ch5m'; }
  else if (ui.homeTab === 'soon') list = st.filter((s) => !s.token.graduated && s.progress >= 0.3).sort((a, b) => b.progress - a.progress);
  else if (ui.homeTab === 'grad') list = st.filter((s) => s.token.graduated && s.price > 0 && alive(s)).sort((a, b) => b.vol - a.vol || b.mcap - a.mcap);
  else if (ui.homeTab === 'watch') list = watch.map((t) => tokenStats().get(t)).filter((s): s is TokenStat => !!s);
  const sub = (s: TokenStat) => ui.homeTab === 'soon' ? `${Math.round(s.progress * 100)}% to graduation · MC ${usd(s.mcap)}`
    : ui.homeTab === 'grad' ? `MC ${usd(s.mcap)} · Liq ${usd(s.liq)}` : undefined;
  const top = traderStats(Math.min(ui.period, windowSec())).filter((t) => !t.bot && t.pnl > 0).slice(0, 10);
  const pv = portfolioValue();
  return `${syncBar()}
  <section class="card hero">
    ${wallet.address ? `<div class="muted small">Portfolio value</div>
      <div class="big mono">${usd(pv.total)}</div>
      <div class="muted small mono">${wallet.eth.toFixed(4)} ETH · tokens ${usd(pv.tokens)}</div>
      <div class="hero-act"><button class="btn pri" data-act="deposit">Deposit</button><a class="btn" data-go="#/profile">My assets</a></div>`
    : `<div class="big">Trade Pons tokens on Robinhood Chain</div>
      <p class="muted small">Catch new launches early, follow the best traders and copy their buys straight from your own wallet.</p>
      <div class="hero-act"><button class="btn pri" data-act="connect">${icon('wallet', 18)} Connect wallet</button></div>`}
  </section>
  <div class="sec-h"><h3>Top traders</h3><a data-go="#/traders" class="muted small">See all</a></div>
  <div class="hscroll">${top.length ? top.map((t) => `<a class="tcard" data-go="#/trader/${t.addr}">${avatar(t.addr, 44)}<div class="small ell">${esc(nameOf(t.addr))}</div><b class="mono up">${sUsd(t.pnl)}</b></a>`).join('') : `<div class="muted small pad">${ix.loaded ? 'No profitable traders in this period yet.' : 'Loading…'}</div>`}</div>
  <div class="sec-h">${chips('homeTab', ui.homeTab, [['trend', 'Trending'], ['new', 'New'], ['soon', 'Graduating'], ['grad', 'Graduated'], ['watch', '★ Watchlist']])}
    <button class="iconbtn" data-act="filter" title="Filter">${icon('filter', 18)}</button></div>
  <section class="list">${list.length ? list.slice(0, 60).map((s) => tokenRow(s, s[key] as number, sub(s))).join('')
    : ui.homeTab === 'watch' ? empty('Your watchlist is empty', 'Tap ★ on a token page to watch it.') : empty(ix.loaded ? 'No tokens match your filter' : 'Loading tokens…')}</section>`;
}

/* ---------- Search ---------- */
export function search(): string {
  const q = ui.q.trim().toLowerCase();
  const isAddr = /^0x[0-9a-f]{40}$/.test(q);
  const st = [...tokenStats().values()];
  const res = q ? st.filter((s) => s.token.symbol.toLowerCase().includes(q) || s.token.name.toLowerCase().includes(q) || s.token.addr === q)
    .sort((a, b) => b.vol - a.vol || b.mcap - a.mcap) : st.sort((a, b) => b.vol - a.vol);
  return `<div class="searchbar">${icon('search', 18)}<input id="q" type="search" placeholder="Token name, ticker or 0x address…" value="${esc(ui.q)}" autocomplete="off" spellcheck="false"></div>
  ${isAddr ? `<section class="card"><div class="small muted">Address</div><div class="mono small brk">${q}</div>
    <div class="hero-act"><a class="btn pri" data-go="#/token/${q}">Open as token</a><a class="btn" data-go="#/trader/${q}">View as trader</a></div></section>` : ''}
  <div class="sec-h"><h3>${q ? 'Results' : 'Top volume'}</h3><span class="muted small">${res.length} tokens</span></div>
  <section class="list">${res.length ? res.slice(0, 80).map((s) => tokenRow(s, s.ch1h, `${esc(s.token.name)} · Vol ${usd(s.vol)}`)).join('') : empty('No Pons token found in the loaded data', 'Paste a token contract address to open it directly.')}</section>`;
}

/* ---------- Feed ---------- */
export function feed(): string {
  const fl = Object.keys(follows);
  let list: Trade[] = [];
  const bots = new Set(settings.hideBots ? traderStats(windowSec()).filter((t) => t.bot).map((t) => t.addr) : []);
  if (ui.feedTab === 'follow') list = ix.trades.filter((s) => s.trader && follows[s.trader]);
  else if (ui.feedTab === 'whale') list = ix.trades.filter((s) => s.usd >= 300 && !bots.has(s.trader || ''));
  else list = ix.trades.filter((s) => !bots.has(s.trader || ''));
  return `${syncBar()}${tabs('feedTab', ui.feedTab, [['follow', `Following (${fl.length})`], ['whale', 'Whales ≥ $300'], ['all', 'All trades']])}
  <section class="list">${list.length ? list.slice(0, 100).map((s) => tradeRow(s, { copy: true })).join('')
    : ui.feedTab === 'follow' ? empty(fl.length ? "Traders you follow haven't traded in this period" : "You're not following anyone yet", 'Open the Traders tab and tap Follow. When they buy, you get an alert and can copy the trade in one tap.')
    : empty('No trades yet')}</section>`;
}

/* ---------- Traders ---------- */
export function traders(): string {
  const per = Math.min(ui.period, windowSec());
  const all = traderStats(per);
  let list = all.filter((t) => !settings.hideBots || !t.bot);
  if (ui.trTab === 'follow') list = Object.keys(follows).map((a) => all.find((t) => t.addr === a) || { addr: a, pnl: 0, vol: 0, trades: 0, buys: 0, sells: 0, wins: 0, tokens: 0, bot: false, last: 0 });
  const medal = (i: number) => (i < 3 ? `<span class="medal m${i}">${i + 1}</span>` : `<span class="rank">#${i + 1}</span>`);
  const myRank = wallet.address ? list.findIndex((t) => t.addr === wallet.address) : -1;
  return `${syncBar()}${tabs('trTab', ui.trTab, [['rank', 'Leaderboard'], ['follow', `Following (${Object.keys(follows).length})`]])}
  <div class="sec-h">${chips('period', per, PERIODS, windowSec())}
    <label class="toggle small"><input type="checkbox" data-act="hidebots" ${settings.hideBots ? 'checked' : ''}> Hide bots</label></div>
  ${wallet.address && ui.trTab === 'rank' ? `<div class="card row">${avatar(wallet.address, 36)}<div class="grow"><b>${myRank >= 0 ? '#' + (myRank + 1) : '–'}</b><div class="t2">Your rank</div></div></div>` : ''}
  <section class="list">${list.length ? list.slice(0, 100).map((t, i) => `<div class="row">
    ${ui.trTab === 'rank' ? medal(i) : ''}<a data-go="#/trader/${t.addr}">${avatar(t.addr, 40)}</a>
    <a class="grow" data-go="#/trader/${t.addr}"><div class="t1">${esc(nameOf(t.addr))} ${t.bot ? '<span class="badge">bot</span>' : ''}</div>
      <div class="t2">${t.trades} trades · ${Math.round(t.wins * 100)}% win · vol ${usd(t.vol)}</div></a>
    <div class="right"><div class="t1 mono ${cls(t.pnl)}">${sUsd(t.pnl)}</div>${followBtn(t.addr)}</div></div>`).join('')
    : empty(ui.trTab === 'follow' ? "You're not following anyone yet" : 'No trader data yet')}</section>
  <p class="note">PnL is computed from on-chain Pons trades in the selected period: sell proceeds − buy cost + value of tokens still held (capped by available liquidity).</p>`;
}

export const traderBal = new Map<string, Map<string, number>>();
export function trader(addr: string): string {
  const per = Math.min(ui.period, windowSec());
  const s = traderStats(per, addr)[0];
  const mine = ix.trades.filter((x) => x.trader === addr);
  const pos = new Map<string, { inU: number; outU: number; b: number; so: number }>();
  for (const x of mine) { if (x.ts < ix.latestTs - per) break; const p = pos.get(x.token) || { inU: 0, outU: 0, b: 0, so: 0 }; if (x.buy) { p.inU += x.usd; p.b += x.a; } else { p.outU += x.usd; p.so += x.a; } pos.set(x.token, p); }
  const bal = traderBal.get(addr);
  const f = follows[addr];
  const created = [...ix.tokens.values()].filter((t) => t.creator === addr);
  return `${topbar('Trader')}
  <section class="card center">
    ${avatar(addr, 72)}
    <h2>${esc(nameOf(addr))}</h2>
    <div class="mono small muted">${short(addr)} <button class="iconbtn sm" data-act="copyaddr" data-a="${addr}" title="Copy address">${icon('copy', 14)}</button>
      <a class="iconbtn sm" href="${EXPLORER}/address/${addr}" target="_blank" rel="noopener noreferrer" title="Explorer">${icon('ext', 14)}</a></div>
    <div class="hero-act">${followBtn(addr)}${f ? `<button class="btn sm" data-act="rename" data-a="${addr}">Rename</button>` : ''}</div>
  </section>
  <div class="sec-h">${chips('period', per, PERIODS, windowSec())}</div>
  <div class="grid4">
    <div class="stat"><span>PnL</span><b class="mono ${cls(s?.pnl || 0)}">${s ? sUsd(s.pnl) : '–'}</b></div>
    <div class="stat"><span>Win rate</span><b class="mono">${s ? Math.round(s.wins * 100) + '%' : '–'}</b></div>
    <div class="stat"><span>Buys/Sells</span><b class="mono">${s ? `${s.buys}/${s.sells}` : '–'}</b></div>
    <div class="stat"><span>Volume</span><b class="mono">${s ? usd(s.vol) : '–'}</b></div>
  </div>
  ${tabs('trdTab', ui.trdTab, [['pos', 'Positions'], ['hist', 'History'], ['created', `Launched (${created.length})`]])}
  <section class="list">${ui.trdTab === 'pos'
    ? (pos.size ? [...pos.entries()].map(([t, p]) => {
      const tk = ix.tokens.get(t); const px = priceOf(t);
      const held = bal?.get(t);
      const pnl = (p.so > p.b ? p.outU * (p.b / p.so) : p.outU) - p.inU + Math.min(Math.max(0, p.b - p.so) * px, liquidityOf(t));
      return `<a class="row" data-go="#/token/${t}">${tokenIcon(tk?.symbol || '?', t)}<div class="grow"><div class="t1">${esc(tk?.symbol || '?')}</div>
        <div class="t2">bought ${usd(p.inU)} · sold ${usd(p.outU)}${held !== undefined ? ` · holds ${compact(held)}` : ''}</div></div>
        <div class="right"><div class="t1 mono ${cls(pnl)}">${p.b ? sUsd(pnl) : '–'}</div><button class="btn sm" data-act="copytrade" data-t="${t}">Copy</button></div></a>`;
    }).join('') : empty('No trades in this period'))
    : ui.trdTab === 'hist' ? (mine.length ? mine.slice(0, 100).map((x) => tradeRow(x, { trader: false, copy: true })).join('') : empty('No trades in the loaded data'))
    : (created.length ? created.map((t) => { const st = tokenStats().get(t.addr); return st ? tokenRow(st, st.ch1h) : ''; }).join('') : empty('No Pons launches by this wallet in the loaded data'))}</section>`;
}

/* ---------- Token ---------- */
export function token(addr: string): string {
  const s = tokenStats().get(addr);
  const t = ix.tokens.get(addr);
  if (!t || !t.symbol) return `${topbar('Token')}${empty('Loading token…', short(addr))}`;
  if (!t.quoteEth) return `${topbar(esc(t.symbol))}${empty('This Pons token is priced in a token other than ETH', 'Arus currently trades ETH-priced Pons tokens only.')}`;
  const price = s?.price || priceOf(addr), liq = s?.liq ?? liquidityOf(addr), prog = progressOf(addr);
  const list = ix.trades.filter((x) => x.token === addr);
  const cs = ix.curveState.get(addr);
  const tops = (() => {
    const m = new Map<string, { inU: number; outU: number; b: number; so: number }>();
    for (const x of list) { if (!x.trader) continue; const p = m.get(x.trader) || { inU: 0, outU: 0, b: 0, so: 0 }; if (x.buy) { p.inU += x.usd; p.b += x.a; } else { p.outU += x.usd; p.so += x.a; } m.set(x.trader, p); }
    return [...m.entries()].map(([a, p]) => ({ a, pnl: (p.so > p.b ? p.outU * (p.b / p.so) : p.outU) - p.inU + Math.min(Math.max(0, p.b - p.so) * price, liq), p })).sort((x, y) => y.pnl - x.pnl).slice(0, 30);
  })();
  const bal = wallet.balances.get(addr) || 0;
  const w = watch.includes(addr);
  return `${topbar(esc(t.symbol), `<button class="iconbtn ${w ? 'gold' : ''}" data-act="watch" data-t="${addr}" title="Watch">${icon('star', 20, w)}</button>`)}
  <section class="tok-head">
    ${tokenIcon(t.symbol, addr, 48)}
    <div class="grow"><div class="t1">${esc(t.name)}</div>
      <div class="mono small muted">${short(addr)} <button class="iconbtn sm" data-act="copyaddr" data-a="${addr}">${icon('copy', 14)}</button>
      <a class="iconbtn sm" href="${EXPLORER}/token/${addr}" target="_blank" rel="noopener noreferrer">${icon('ext', 14)}</a></div></div>
  </section>
  ${t.desc && t.desc.toLowerCase() !== t.name.toLowerCase() ? `<p class="small muted tok-desc">${esc(t.desc)}</p>` : ''}
  <div class="price-line"><span class="big mono">${usdPrice(price)}</span>
    ${s && isFinite(s.ch1h) ? `<span class="mono ${cls(s.ch1h)}">${pct(s.ch1h)} 1h</span>` : ''}</div>
  <div class="badges">${s ? riskBadges(s) : ''}</div>
  ${t.graduated ? '' : `<div class="card grad-card"><div class="kv"><span>Bonding curve progress</span><b class="mono">${Math.round(prog * 100)}%</b></div>
    ${progressBar(prog)}<div class="t2">${cs ? cs.real.toFixed(3) : '–'} / ${t.target || DEFAULT_TARGET_ETH} ETH raised. At 100% the token graduates to a Uniswap V4 pool.</div></div>`}
  <div class="chart-box"><canvas id="chart"></canvas></div>
  ${chips('tf', ui.tf, [[60, '1m'], [300, '5m'], [900, '15m'], [3600, '1h']])}
  <div class="grid4">
    <div class="stat"><span>Market cap</span><b class="mono">${usd(price * t.supply)}</b></div>
    <div class="stat"><span>${t.graduated ? 'Liquidity' : 'ETH raised'}</span><b class="mono">${usd(liq)}</b></div>
    <div class="stat"><span>Volume ${settings.windowH}h</span><b class="mono">${s ? usd(s.vol) : '–'}</b></div>
    <div class="stat"><span>Buys/Sells</span><b class="mono"><span class="up">${s?.buys ?? 0}</span>/<span class="down">${s?.sells ?? 0}</span></b></div>
    <div class="stat"><span>5m</span><b class="mono ${cls(s?.ch5m ?? 0)}">${s && isFinite(s.ch5m) ? pct(s.ch5m) : '–'}</b></div>
    <div class="stat"><span>6h</span><b class="mono ${cls(s?.ch6h ?? 0)}">${s && isFinite(s.ch6h) ? pct(s.ch6h) : '–'}</b></div>
    <div class="stat"><span>Traders</span><b class="mono">${s?.traders ?? 0}</b></div>
    <div class="stat"><span>Age</span><b class="mono">${t.launchTs ? ago(t.launchTs) : '> ' + settings.windowH + 'h'}</b></div>
  </div>
  ${t.creator ? `<a class="card row" data-go="#/trader/${t.creator}">${avatar(t.creator, 32)}<div class="grow"><div class="t2">Created by</div><div class="t1">${esc(nameOf(t.creator))} <span class="muted mono small">${short(t.creator)}</span></div></div></a>` : ''}
  ${bal ? `<div class="card row"><div class="grow"><div class="t2">Your balance</div><div class="t1 mono">${compact(bal)} ${esc(t.symbol)}</div></div><div class="t1 mono">${usd(Math.min(bal * price, liq))}</div></div>` : ''}
  ${tabs('tokTab', ui.tokTab, [['trades', 'Trades'], ['top', 'Top traders']])}
  <section class="list">${ui.tokTab === 'trades'
    ? (list.length ? list.slice(0, 80).map((x) => tradeRow(x, { token: false })).join('') : empty('No trades in the loaded data'))
    : (tops.length ? tops.map((x, i) => `<div class="row"><span class="rank">#${i + 1}</span><a data-go="#/trader/${x.a}">${avatar(x.a, 36)}</a>
        <a class="grow" data-go="#/trader/${x.a}"><div class="t1">${esc(nameOf(x.a))}${x.a === t.creator ? ' <span class="badge">creator</span>' : ''}</div><div class="t2">bought ${usd(x.p.inU)} · sold ${usd(x.p.outU)}</div></a>
        <div class="right"><div class="t1 mono ${cls(x.pnl)}">${sUsd(x.pnl)}</div>${followBtn(x.a)}</div></div>`).join('') : empty('No traders yet'))}</section>
  <div class="spacer"></div>
  <div class="tradebar"><button class="btn buy" data-act="trade" data-side="buy" data-t="${addr}">Buy</button><button class="btn sell" data-act="trade" data-side="sell" data-t="${addr}">Sell</button></div>`;
}

/* ---------- Profile ---------- */
export function profile(): string {
  const pv = portfolioValue();
  const holds = [...wallet.balances.entries()].map(([t, a]) => ({ t, a, v: Math.min(a * priceOf(t), liquidityOf(t) || 0) })).sort((x, y) => y.v - x.v);
  const cost = new Map<string, { inU: number; b: number; outU: number; so: number }>();
  const seen = new Set<string>();
  const addT = (tok: string, buy: boolean, u: number, a: number) => { const c = cost.get(tok) || { inU: 0, b: 0, outU: 0, so: 0 }; if (buy) { c.inU += u; c.b += a; } else { c.outU += u; c.so += a; } cost.set(tok, c); };
  for (const m of myTrades) { seen.add(m.tx); addT(m.token, m.side === 'buy', m.usd, m.amount); }
  for (const s of ix.trades) if (s.trader === wallet.address && !seen.has(s.tx)) addT(s.token, s.buy, s.usd, s.a);
  const wrong = wallet.address && wallet.chainId !== 4663;
  const acts = wallet.address ? ix.trades.filter((s) => s.trader === wallet.address).slice(0, 50) : [];
  return `<div class="topbar"><span></span><span>Profile</span><span></span></div>
  ${wallet.address ? `<section class="card center">
      ${avatar(wallet.address, 64)}
      <div class="mono small">${short(wallet.address)} <button class="iconbtn sm" data-act="copyaddr" data-a="${wallet.address}">${icon('copy', 14)}</button>
        <a class="iconbtn sm" href="${EXPLORER}/address/${wallet.address}" target="_blank" rel="noopener noreferrer">${icon('ext', 14)}</a></div>
      <div class="big mono">${usd(pv.total)}</div>
      <div class="muted small">${esc(wallet.current?.info.name || '')} · ${wrong ? '<span class="down">Wrong network</span>' : 'Robinhood Chain'}</div>
      <div class="hero-act">${wrong ? '<button class="btn pri" data-act="switch">Switch to Robinhood Chain</button>' : ''}<button class="btn pri" data-act="deposit">Deposit</button><button class="btn" data-act="disconnect">Disconnect</button></div>
    </section>
    <div class="sec-h"><h3>Assets</h3><button class="iconbtn" data-act="refreshbal" title="Refresh balances">↻</button></div>
    <section class="list">
      <div class="row"><span class="ti eth" style="width:40px;height:40px">Ξ</span><div class="grow"><div class="t1">ETH</div><div class="t2 mono">${wallet.eth.toFixed(5)}</div></div><div class="right t1 mono">${usd(wallet.eth * ix.ethUsd)}</div></div>
      ${holds.map((h) => {
        const tk = ix.tokens.get(h.t)!; const c = cost.get(h.t);
        const pnl = c && c.b - c.so >= h.a * 0.95 ? h.v + c.outU - c.inU : NaN; // only when the full cost basis is known
        return `<a class="row" data-go="#/token/${h.t}">${tokenIcon(tk.symbol, h.t)}<div class="grow"><div class="t1">${esc(tk.symbol)}</div><div class="t2 mono">${compact(h.a)}</div></div>
          <div class="right"><div class="t1 mono">${usd(h.v)}</div><div class="t2 mono ${cls(pnl)}">${isFinite(pnl) ? sUsd(pnl) : ''}</div></div></a>`;
      }).join('')}
    </section>
    <div class="sec-h"><h3>Activity</h3></div>
    <section class="list">${acts.length ? acts.map((s) => tradeRow(s, { trader: false })).join('') : empty('No trades in the loaded data')}</section>`
  : `<section class="card center">${icon('wallet', 40)}<h2>Connect a wallet</h2>
      <p class="muted small">Use MetaMask, Rabby, Coinbase Wallet or any wallet that supports Robinhood Chain. On mobile, open this site from the browser inside your wallet app.</p>
      <div class="hero-act"><button class="btn pri" data-act="connect">Connect</button></div></section>`}
  <div class="sec-h"><h3>Settings</h3></div>
  <section class="card form">
    <label>On-chain history to load ${chips('windowH', settings.windowH, [[1, '1 hour'], [6, '6 hours'], [24, '24 hours']])}</label>
    <label>Max slippage ${chips('slippage', settings.slippage, [[1, '1%'], [3, '3%'], [5, '5%'], [10, '10%'], [20, '20%']])}</label>
    <label>Quick-buy amounts (ETH, comma separated)<input id="set-presets" data-set="presets" value="${settings.presets.join(', ')}" inputmode="decimal"></label>
    <label>Default amount when copying a trade (ETH)<input id="set-copy" data-set="copyAmount" value="${settings.copyAmount}" inputmode="decimal"></label>
    <label class="toggle"><input type="checkbox" data-act="setbool" data-k="notify" ${settings.notify ? 'checked' : ''}> ${icon('bell', 16)} Alert me when a trader I follow buys</label>
    <label class="toggle"><input type="checkbox" data-act="setbool" data-k="hideBots" ${settings.hideBots ? 'checked' : ''}> Hide bots in feed & leaderboard</label>
    <label class="toggle"><input type="checkbox" data-act="setbool" data-k="approveMax" ${settings.approveMax ? 'checked' : ''}> Unlimited approvals when selling graduated tokens (convenient, less safe)</label>
    <label>Token logos <span class="t2">Logos are links chosen by each token's creator. Loading one contacts that site.</span>
      <div class="chips">${([['all', 'Show all'], ['ipfs', 'IPFS only'], ['off', 'Off']] as const).map(([v, l]) => `<button class="chip ${settings.logos === v ? 'on' : ''}" data-act="logos" data-v="${v}">${l}</button>`).join('')}</div></label>
    <label>IPFS gateway<input id="set-gw" data-set="ipfsGateway" value="${esc(settings.ipfsGateway)}" spellcheck="false"></label>
    <label>Robinhood Chain RPC<input id="set-rpc" data-set="rpc" value="${esc(settings.rpc)}" spellcheck="false"></label>
  </section>
  <div class="sec-h"><h3>Privacy & security</h3></div>
  <section class="card form">
    <div class="row0">${icon('lock', 18)}<div class="grow">PIN lock ${settings.pinHash ? '<span class="badge">on</span>' : ''}<div class="t2">Locks this app after ${settings.lockMin} minutes in the background.</div></div>
      <button class="btn sm" data-act="${settings.pinHash ? 'pinoff' : 'pinon'}">${settings.pinHash ? 'Turn off' : 'Set PIN'}</button></div>
    <div class="row0">${icon('shield', 18)}<div class="grow t2">No server, no account, no trackers. Follows, watchlist and cache live only in this browser. The app talks to the RPC above and, for token logos, to the image hosts (turn logos off above to avoid that). Blockchain transactions are still public.</div></div>
    <button class="btn" data-act="wipe">Delete all local data</button>
  </section>
  <p class="note">Arus is an independent interface and is not affiliated with Robinhood or Pons. Memecoins are extremely risky: many new tokens go to zero. Check the contract address and liquidity, and never trade money you can't afford to lose.</p>`;
}
