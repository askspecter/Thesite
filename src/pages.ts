// Semua halaman aplikasi. Setiap halaman mengembalikan HTML; aksi ditangani lewat atribut data-act di main.ts.
import { ix, tokenStats, traderStats, priceOf, liquidityOf, isQuote, type TokenStat, type Swap } from './indexer';
import { wallet } from './wallet';
import { settings, follows, watch, myTrades } from './store';
import { esc, short, usd, sUsd, pct, cls, usdPrice, compact, ago } from './format';
import { avatar, nameOf, tokenIcon } from './avatar';
import { icon } from './ui';
import { EXPLORER } from './config';

export const ui = {
  homeTab: 'trend', feedTab: 'follow', trTab: 'rank', period: 3600, tf: 60, tokTab: 'trades', trdTab: 'pos',
  minLiq: 1000, hideRug: true, q: '',
};

/* ---------- komponen ---------- */
const PERIODS: [number, string][] = [[3600, '1J'], [21600, '6J'], [86400, '24J']];
function chips(key: string, cur: string | number, opts: [string | number, string][], disabledAbove?: number) {
  return `<div class="chips">${opts.map(([v, l]) => {
    const dis = disabledAbove !== undefined && +v > disabledAbove;
    return `<button class="chip ${String(v) === String(cur) ? 'on' : ''}" data-act="ui" data-k="${key}" data-v="${v}" ${dis ? 'disabled title="Perbesar rentang data di Profil → Pengaturan"' : ''}>${l}</button>`;
  }).join('')}</div>`;
}
function tabs(key: string, cur: string, opts: [string, string][]) {
  return `<div class="tabs">${opts.map(([v, l]) => `<button class="${v === cur ? 'on' : ''}" data-act="ui" data-k="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
}
const empty = (t: string, sub = '') => `<div class="empty"><p>${t}</p>${sub ? `<small>${sub}</small>` : ''}</div>`;
const windowSec = () => settings.windowH * 3600;

function syncBar(): string {
  if (ix.error) return `<div class="banner err">Gagal memuat data: ${esc(ix.error)} <button class="btn sm" data-act="resync">Coba lagi</button></div>`;
  if (!ix.loaded || ix.progress < 1) {
    const p = Math.round(ix.progress * 100);
    return `<div class="banner"><span>Membaca data on-chain Robinhood Chain… ${p}%</span><div class="bar"><i style="width:${p}%"></i></div></div>`;
  }
  return '';
}

function riskBadges(s: TokenStat): string {
  const b: string[] = [];
  if (s.liq < 100) b.push('<span class="badge red">Likuiditas habis</span>');
  else if (s.liq < 5000) b.push('<span class="badge warn">Likuiditas rendah</span>');
  if (s.created && ix.latestTs - s.created < 3600) b.push('<span class="badge">Baru</span>');
  const same = [...tokenStats().values()].filter((x) => x.token.symbol.toLowerCase() === s.token.symbol.toLowerCase()).length;
  if (same > 1) b.push(`<span class="badge warn" title="Ada ${same} token dengan simbol yang sama — cek alamat kontrak">Simbol ganda</span>`);
  return b.join('');
}

function tokenRow(s: TokenStat, ch: number, sub?: string): string {
  return `<a class="row" data-go="#/token/${s.token.addr}">
    ${tokenIcon(s.token.symbol, s.token.addr)}
    <div class="grow"><div class="t1">${esc(s.token.symbol)} ${s.liq < 100 ? '<span class="badge red">Rug?</span>' : ''}</div>
    <div class="t2">${sub ?? `MC ${usd(s.mcap)} · Lik ${usd(s.liq)}`}</div></div>
    <div class="right"><div class="t1 mono">${usdPrice(s.price)}</div><div class="t2 mono ${cls(ch)}">${isFinite(ch) ? pct(ch) : '–'}</div></div></a>`;
}

function swapRow(s: Swap, opt: { token?: boolean; trader?: boolean; copy?: boolean } = {}): string {
  const t = ix.tokens.get(s.token);
  const sym = esc(t?.symbol || '?');
  const who = s.trader ? `<a data-go="#/trader/${s.trader}" class="who">${esc(nameOf(s.trader))}</a>${s.bot ? ' <span class="badge">bot</span>' : ''}` : '<span class="muted">?</span>';
  return `<div class="row">
    ${opt.trader !== false && s.trader ? `<a data-go="#/trader/${s.trader}">${avatar(s.trader, 36)}</a>` : tokenIcon(t?.symbol || '?', s.token, 36)}
    <div class="grow"><div class="t1">${opt.trader !== false ? who + ' ' : ''}<span class="${s.buy ? 'up' : 'down'}">${s.buy ? 'beli' : 'jual'}</span>
      ${opt.token !== false ? `<a data-go="#/token/${s.token}" class="tok">${compact(s.a)} ${sym}</a>` : `<span class="mono">${compact(s.a)}</span>`}</div>
      <div class="t2"><span class="mono">${usd(s.usd)}</span> · @ ${usdPrice(s.px)} · <a href="${EXPLORER}/tx/${s.tx}" target="_blank" rel="noopener noreferrer">${ago(s.ts)} lalu</a></div></div>
    ${opt.copy && s.buy && !isQuote(s.token) ? `<button class="btn sm" data-act="copytrade" data-t="${s.token}">Salin</button>` : ''}
  </div>`;
}

function followBtn(a: string) {
  const on = !!follows[a];
  return `<button class="btn sm ${on ? '' : 'pri'}" data-act="follow" data-a="${a}">${on ? 'Mengikuti' : 'Ikuti'}</button>`;
}

export function portfolioValue(): { total: number; tokens: number } {
  let tokens = 0;
  for (const [t, a] of wallet.balances) tokens += Math.min(a * priceOf(t), liquidityOf(t) / 2 || Infinity);
  return { total: tokens + wallet.eth * ix.ethUsd, tokens };
}

/* ---------- Beranda ---------- */
export function home(): string {
  const st = [...tokenStats().values()].filter((s) => !isQuote(s.token.addr));
  const ok = (s: TokenStat) => s.liq >= ui.minLiq || (!ui.hideRug && s.liq >= 0);
  let list: TokenStat[] = [], key: keyof TokenStat = 'ch1h';
  if (ui.homeTab === 'trend') list = st.filter((s) => ok(s) && s.tx1h > 0).sort((a, b) => b.vol1h - a.vol1h || b.tx1h - a.tx1h);
  else if (ui.homeTab === 'gain') list = st.filter((s) => ok(s) && s.tx1h >= 3 && isFinite(s.ch1h)).sort((a, b) => b.ch1h - a.ch1h);
  else if (ui.homeTab === 'new') { list = st.filter((s) => s.created && (!ui.hideRug || s.liq >= 100)).sort((a, b) => (b.created || 0) - (a.created || 0)); key = 'ch5m'; }
  else if (ui.homeTab === 'watch') list = watch.map((t) => tokenStats().get(t)).filter((s): s is TokenStat => !!s);
  const top = traderStats(Math.min(ui.period, windowSec())).filter((t) => !t.bot && t.pnl > 0).slice(0, 10);
  const pv = portfolioValue();
  return `${syncBar()}
  <section class="card hero">
    ${wallet.address ? `<div class="muted small">Nilai portofolio</div>
      <div class="big mono">${usd(pv.total)}</div>
      <div class="muted small mono">${wallet.eth.toFixed(4)} ETH · token ${usd(pv.tokens)}</div>
      <div class="hero-act"><button class="btn pri" data-act="deposit">Deposit</button><a class="btn" data-go="#/profile">Aset saya</a></div>`
    : `<div class="big">Trading on-chain di Robinhood Chain</div>
      <p class="muted small">Pantau token yang sedang ramai, ikuti trader terbaik, dan salin trade mereka langsung dari dompet Anda.</p>
      <div class="hero-act"><button class="btn pri" data-act="connect">${icon('wallet', 18)} Hubungkan dompet</button></div>`}
  </section>
  <div class="sec-h"><h3>Top trader</h3><a data-go="#/traders" class="muted small">Lihat semua</a></div>
  <div class="hscroll">${top.length ? top.map((t) => `<a class="tcard" data-go="#/trader/${t.addr}">${avatar(t.addr, 44)}<div class="small ell">${esc(nameOf(t.addr))}</div><b class="mono up">${sUsd(t.pnl)}</b></a>`).join('') : `<div class="muted small pad">${ix.loaded ? 'Belum ada trader dengan profit di periode ini.' : 'Memuat…'}</div>`}</div>
  <div class="sec-h">${chips('homeTab', ui.homeTab, [['trend', 'Tren'], ['gain', 'Naik'], ['new', 'Baru'], ['watch', '★ Pantau']])}
    <button class="iconbtn" data-act="filter" title="Filter">${icon('filter', 18)}</button></div>
  <section class="list">${list.length ? list.slice(0, 60).map((s) => tokenRow(s, s[key] as number)).join('')
    : ui.homeTab === 'watch' ? empty('Belum ada token yang dipantau', 'Tekan ★ di halaman token untuk memantaunya.') : empty(ix.loaded ? 'Tidak ada token yang cocok dengan filter' : 'Memuat token…')}</section>`;
}

/* ---------- Cari ---------- */
export function search(): string {
  const q = ui.q.trim().toLowerCase();
  const isAddr = /^0x[0-9a-f]{40}$/.test(q);
  const st = [...tokenStats().values()].filter((s) => !isQuote(s.token.addr));
  const res = q ? st.filter((s) => s.token.symbol.toLowerCase().includes(q) || s.token.name.toLowerCase().includes(q) || s.token.addr === q)
    .sort((a, b) => b.vol - a.vol) : st.sort((a, b) => b.vol - a.vol);
  return `<div class="searchbar">${icon('search', 18)}<input id="q" type="search" placeholder="Nama token, simbol, atau alamat 0x…" value="${esc(ui.q)}" autocomplete="off" spellcheck="false"></div>
  ${isAddr ? `<section class="card"><div class="small muted">Alamat</div><div class="mono small brk">${q}</div>
    <div class="hero-act"><a class="btn pri" data-go="#/token/${q}">Buka sebagai token</a><a class="btn" data-go="#/trader/${q}">Lihat sebagai trader</a></div></section>` : ''}
  <div class="sec-h"><h3>${q ? 'Hasil' : 'Volume tertinggi'}</h3><span class="muted small">${res.length} token</span></div>
  <section class="list">${res.length ? res.slice(0, 80).map((s) => tokenRow(s, s.ch1h, `${esc(s.token.name)} · Vol ${usd(s.vol)}`)).join('') : empty('Token tidak ditemukan di data yang dimuat', 'Tempel alamat kontrak token untuk membukanya langsung.')}</section>`;
}

/* ---------- Feed ---------- */
export function feed(): string {
  const fl = Object.keys(follows);
  let list: Swap[] = [];
  if (ui.feedTab === 'follow') list = ix.swaps.filter((s) => s.trader && follows[s.trader]);
  else if (ui.feedTab === 'whale') list = ix.swaps.filter((s) => s.usd >= 500 && !isQuote(s.token) && (!settings.hideBots || !s.bot));
  else list = ix.swaps.filter((s) => !isQuote(s.token) && (!settings.hideBots || !s.bot));
  return `${syncBar()}${tabs('feedTab', ui.feedTab, [['follow', `Diikuti (${fl.length})`], ['whale', 'Paus ≥ $500'], ['all', 'Semua']])}
  <section class="list">${list.length ? list.slice(0, 100).map((s) => swapRow(s, { copy: true })).join('')
    : ui.feedTab === 'follow' ? empty(fl.length ? 'Trader yang Anda ikuti belum bertransaksi di periode ini' : 'Anda belum mengikuti trader', 'Buka tab Trader, lalu tekan Ikuti. Setiap mereka membeli, Anda dapat notifikasi dan bisa langsung menyalin.')
    : empty('Belum ada transaksi')}</section>`;
}

/* ---------- Trader ---------- */
export function traders(): string {
  const per = Math.min(ui.period, windowSec());
  const all = traderStats(per);
  let list = all.filter((t) => !settings.hideBots || !t.bot);
  if (ui.trTab === 'follow') list = Object.keys(follows).map((a) => all.find((t) => t.addr === a) || { addr: a, pnl: 0, vol: 0, trades: 0, buys: 0, sells: 0, wins: 0, tokens: 0, bot: false, last: 0 });
  const medal = (i: number) => (i < 3 ? `<span class="medal m${i}">${i + 1}</span>` : `<span class="rank">#${i + 1}</span>`);
  return `${syncBar()}${tabs('trTab', ui.trTab, [['rank', 'Peringkat'], ['follow', `Diikuti (${Object.keys(follows).length})`]])}
  <div class="sec-h">${chips('period', per, PERIODS, windowSec())}
    <label class="toggle small"><input type="checkbox" data-act="hidebots" ${settings.hideBots ? 'checked' : ''}> Sembunyikan bot</label></div>
  ${wallet.address && ui.trTab === 'rank' ? (() => { const i = all.filter((t) => !settings.hideBots || !t.bot).findIndex((t) => t.addr === wallet.address); return `<div class="card row">${avatar(wallet.address, 36)}<div class="grow"><b>${i >= 0 ? '#' + (i + 1) : '–'}</b><div class="t2">Peringkat Anda</div></div></div>`; })() : ''}
  <section class="list">${list.length ? list.slice(0, 100).map((t, i) => `<div class="row">
    ${ui.trTab === 'rank' ? medal(i) : ''}<a data-go="#/trader/${t.addr}">${avatar(t.addr, 40)}</a>
    <a class="grow" data-go="#/trader/${t.addr}"><div class="t1">${esc(nameOf(t.addr))} ${t.bot ? '<span class="badge">bot</span>' : ''}</div>
      <div class="t2">${t.trades} trade · menang ${Math.round(t.wins * 100)}% · vol ${usd(t.vol)}</div></a>
    <div class="right"><div class="t1 mono ${cls(t.pnl)}">${sUsd(t.pnl)}</div>${followBtn(t.addr)}</div></div>`).join('')
    : empty(ui.trTab === 'follow' ? 'Belum mengikuti siapa pun' : 'Belum ada data trader')}</section>
  <p class="note">PnL dihitung dari transaksi on-chain di periode terpilih: hasil jual − modal beli + nilai token yang masih dipegang. Hanya pair Uniswap V2 (ETH/USDG) yang dihitung.</p>`;
}

export const traderBal = new Map<string, Map<string, number>>();
export function trader(addr: string): string {
  const per = Math.min(ui.period, windowSec());
  const s = traderStats(per, addr)[0];
  const mine = ix.swaps.filter((x) => x.trader === addr && !isQuote(x.token));
  const pos = new Map<string, { inU: number; outU: number; b: number; so: number }>();
  for (const x of mine) { if (x.ts < ix.latestTs - per) break; const p = pos.get(x.token) || { inU: 0, outU: 0, b: 0, so: 0 }; if (x.buy) { p.inU += x.usd; p.b += x.a; } else { p.outU += x.usd; p.so += x.a; } pos.set(x.token, p); }
  const bal = traderBal.get(addr);
  const f = follows[addr];
  return `<div class="topbar"><button class="iconbtn" data-act="back">${icon('back')}</button><span>Trader</span><span></span></div>
  <section class="card center">
    ${avatar(addr, 72)}
    <h2>${esc(nameOf(addr))}</h2>
    <div class="mono small muted">${short(addr)} <button class="iconbtn sm" data-act="copyaddr" data-a="${addr}" title="Salin alamat">${icon('copy', 14)}</button>
      <a class="iconbtn sm" href="${EXPLORER}/address/${addr}" target="_blank" rel="noopener noreferrer" title="Explorer">${icon('ext', 14)}</a></div>
    <div class="hero-act">${followBtn(addr)}${f ? `<button class="btn sm" data-act="rename" data-a="${addr}">Ubah nama</button>` : ''}</div>
  </section>
  <div class="sec-h">${chips('period', per, PERIODS, windowSec())}</div>
  <div class="grid4">
    <div class="stat"><span>PnL</span><b class="mono ${cls(s?.pnl || 0)}">${s ? sUsd(s.pnl) : '–'}</b></div>
    <div class="stat"><span>Menang</span><b class="mono">${s ? Math.round(s.wins * 100) + '%' : '–'}</b></div>
    <div class="stat"><span>Trade</span><b class="mono">${s ? `${s.buys}/${s.sells}` : '–'}</b></div>
    <div class="stat"><span>Volume</span><b class="mono">${s ? usd(s.vol) : '–'}</b></div>
  </div>
  ${tabs('trdTab', ui.trdTab, [['pos', 'Posisi'], ['hist', 'Riwayat']])}
  <section class="list">${ui.trdTab === 'pos'
    ? (pos.size ? [...pos.entries()].map(([t, p]) => {
      const tk = ix.tokens.get(t); const px = priceOf(t);
      const held = bal?.get(t);
      const pnl = (p.so > p.b ? p.outU * (p.b / p.so) : p.outU) - p.inU + Math.min(Math.max(0, p.b - p.so) * px, liquidityOf(t) / 2);
      return `<a class="row" data-go="#/token/${t}">${tokenIcon(tk?.symbol || '?', t)}<div class="grow"><div class="t1">${esc(tk?.symbol || '?')}</div>
        <div class="t2">beli ${usd(p.inU)} · jual ${usd(p.outU)}${held !== undefined ? ` · pegang ${compact(held)}` : ''}</div></div>
        <div class="right"><div class="t1 mono ${cls(pnl)}">${p.b ? sUsd(pnl) : '–'}</div><button class="btn sm" data-act="copytrade" data-t="${t}">Salin</button></div></a>`;
    }).join('') : empty('Tidak ada transaksi di periode ini'))
    : (mine.length ? mine.slice(0, 100).map((x) => swapRow(x, { trader: false, copy: true })).join('') : empty('Tidak ada transaksi di data yang dimuat'))}</section>`;
}

/* ---------- Token ---------- */
export function token(addr: string): string {
  const s = tokenStats().get(addr);
  const t = ix.tokens.get(addr);
  if (!t) return `<div class="topbar"><button class="iconbtn" data-act="back">${icon('back')}</button><span>Token</span><span></span></div>${empty('Memuat token…', short(addr))}`;
  const price = s?.price || priceOf(addr), liq = s?.liq ?? liquidityOf(addr);
  const list = ix.swaps.filter((x) => x.token === addr);
  const hasPair = (ix.tokenPairs.get(addr) || []).length > 0;
  const tops = (() => {
    const m = new Map<string, { inU: number; outU: number; b: number; so: number }>();
    for (const x of list) { if (!x.trader || (settings.hideBots && x.bot)) continue; const p = m.get(x.trader) || { inU: 0, outU: 0, b: 0, so: 0 }; if (x.buy) { p.inU += x.usd; p.b += x.a; } else { p.outU += x.usd; p.so += x.a; } m.set(x.trader, p); }
    return [...m.entries()].map(([a, p]) => ({ a, pnl: (p.so > p.b ? p.outU * (p.b / p.so) : p.outU) - p.inU + Math.min(Math.max(0, p.b - p.so) * price, liq / 2), p })).sort((x, y) => y.pnl - x.pnl).slice(0, 30);
  })();
  const bal = wallet.balances.get(addr) || 0;
  const created = s?.created;
  return `<div class="topbar"><button class="iconbtn" data-act="back">${icon('back')}</button><span>${esc(t.symbol)}</span>
    <button class="iconbtn ${watch.includes(addr) ? 'gold' : ''}" data-act="watch" data-t="${addr}" title="Pantau">${icon('star', 20, watch.includes(addr))}</button></div>
  <section class="tok-head">
    ${tokenIcon(t.symbol, addr, 48)}
    <div class="grow"><div class="t1">${esc(t.name)}</div>
      <div class="mono small muted">${short(addr)} <button class="iconbtn sm" data-act="copyaddr" data-a="${addr}">${icon('copy', 14)}</button>
      <a class="iconbtn sm" href="${EXPLORER}/token/${addr}" target="_blank" rel="noopener noreferrer">${icon('ext', 14)}</a></div></div>
  </section>
  <div class="price-line"><span class="big mono">${usdPrice(price)}</span>
    ${s ? `<span class="mono ${cls(s.ch1h)}">${isFinite(s.ch1h) ? pct(s.ch1h) + ' 1j' : ''}</span>` : ''}</div>
  <div class="badges">${s ? riskBadges(s) : ''}${!hasPair ? '<span class="badge red">Tidak ada pair ETH/USDG di Uniswap V2</span>' : ''}</div>
  <div class="chart-box"><canvas id="chart"></canvas></div>
  ${chips('tf', ui.tf, [[60, '1m'], [300, '5m'], [900, '15m'], [3600, '1j']])}
  <div class="grid4">
    <div class="stat"><span>Market cap</span><b class="mono">${usd(price * t.supply)}</b></div>
    <div class="stat"><span>Likuiditas</span><b class="mono">${usd(liq)}</b></div>
    <div class="stat"><span>Volume ${settings.windowH}j</span><b class="mono">${s ? usd(s.vol) : '–'}</b></div>
    <div class="stat"><span>Beli/Jual</span><b class="mono"><span class="up">${s?.buys ?? 0}</span>/<span class="down">${s?.sells ?? 0}</span></b></div>
    <div class="stat"><span>5m</span><b class="mono ${cls(s?.ch5m ?? 0)}">${s && isFinite(s.ch5m) ? pct(s.ch5m) : '–'}</b></div>
    <div class="stat"><span>6j</span><b class="mono ${cls(s?.ch6h ?? 0)}">${s && isFinite(s.ch6h) ? pct(s.ch6h) : '–'}</b></div>
    <div class="stat"><span>Trader</span><b class="mono">${s?.traders ?? 0}</b></div>
    <div class="stat"><span>Umur pair</span><b class="mono">${created ? ago(created) : '> ' + settings.windowH + 'j'}</b></div>
  </div>
  ${bal ? `<div class="card row"><div class="grow"><div class="t2">Saldo Anda</div><div class="t1 mono">${compact(bal)} ${esc(t.symbol)}</div></div><div class="t1 mono">${usd(bal * price)}</div></div>` : ''}
  ${tabs('tokTab', ui.tokTab, [['trades', 'Transaksi'], ['top', 'Top trader']])}
  <section class="list">${ui.tokTab === 'trades'
    ? (list.length ? list.slice(0, 80).map((x) => swapRow(x, { token: false })).join('') : empty('Belum ada transaksi di data yang dimuat'))
    : (tops.length ? tops.map((x, i) => `<div class="row"><span class="rank">#${i + 1}</span><a data-go="#/trader/${x.a}">${avatar(x.a, 36)}</a>
        <a class="grow" data-go="#/trader/${x.a}"><div class="t1">${esc(nameOf(x.a))}</div><div class="t2">beli ${usd(x.p.inU)} · jual ${usd(x.p.outU)}</div></a>
        <div class="right"><div class="t1 mono ${cls(x.pnl)}">${sUsd(x.pnl)}</div>${followBtn(x.a)}</div></div>`).join('') : empty('Belum ada trader'))}</section>
  <div class="spacer"></div>
  <div class="tradebar">${hasPair ? `<button class="btn buy" data-act="trade" data-side="buy" data-t="${addr}">Beli</button><button class="btn sell" data-act="trade" data-side="sell" data-t="${addr}">Jual</button>` : '<span class="muted small">Token ini tidak bisa diperdagangkan di sini</span>'}</div>`;
}

/* ---------- Profil ---------- */
export function profile(): string {
  const pv = portfolioValue();
  const holds = [...wallet.balances.entries()].map(([t, a]) => ({ t, a, v: Math.min(a * priceOf(t), liquidityOf(t) / 2 || Infinity) })).sort((x, y) => y.v - x.v);
  const cost = new Map<string, { inU: number; b: number; outU: number; so: number }>();
  const seen = new Set<string>();
  const addT = (tok: string, buy: boolean, u: number, a: number) => { const c = cost.get(tok) || { inU: 0, b: 0, outU: 0, so: 0 }; if (buy) { c.inU += u; c.b += a; } else { c.outU += u; c.so += a; } cost.set(tok, c); };
  for (const m of myTrades) { seen.add(m.tx); addT(m.token, m.side === 'buy', m.usd, m.amount); }
  for (const s of ix.swaps) if (s.trader === wallet.address && !seen.has(s.tx)) addT(s.token, s.buy, s.usd, s.a);
  const wrong = wallet.address && wallet.chainId !== 4663;
  const acts = wallet.address ? ix.swaps.filter((s) => s.trader === wallet.address).slice(0, 50) : [];
  return `<div class="topbar"><span></span><span>Profil</span><span></span></div>
  ${wallet.address ? `<section class="card center">
      ${avatar(wallet.address, 64)}
      <div class="mono small">${short(wallet.address)} <button class="iconbtn sm" data-act="copyaddr" data-a="${wallet.address}">${icon('copy', 14)}</button>
        <a class="iconbtn sm" href="${EXPLORER}/address/${wallet.address}" target="_blank" rel="noopener noreferrer">${icon('ext', 14)}</a></div>
      <div class="big mono">${usd(pv.total)}</div>
      <div class="muted small">${esc(wallet.current?.info.name || '')} · ${wrong ? '<span class="down">Jaringan salah</span>' : 'Robinhood Chain'}</div>
      <div class="hero-act">${wrong ? '<button class="btn pri" data-act="switch">Pindah ke Robinhood Chain</button>' : ''}<button class="btn pri" data-act="deposit">Deposit</button><button class="btn" data-act="disconnect">Putuskan</button></div>
    </section>
    <div class="sec-h"><h3>Aset</h3><button class="iconbtn" data-act="refreshbal" title="Muat ulang saldo">↻</button></div>
    <section class="list">
      <div class="row"><span class="ti eth" style="width:40px;height:40px">Ξ</span><div class="grow"><div class="t1">ETH</div><div class="t2 mono">${wallet.eth.toFixed(5)}</div></div><div class="right t1 mono">${usd(wallet.eth * ix.ethUsd)}</div></div>
      ${holds.map((h) => {
        const tk = ix.tokens.get(h.t)!; const c = cost.get(h.t);
        // PnL hanya jika modal seluruh saldo diketahui (dibeli dalam data yang dimuat / lewat aplikasi ini)
        const pnl = c && c.b - c.so >= h.a * 0.95 ? h.v + c.outU - c.inU : NaN;
        return `<a class="row" data-go="#/token/${h.t}">${tokenIcon(tk.symbol, h.t)}<div class="grow"><div class="t1">${esc(tk.symbol)}</div><div class="t2 mono">${compact(h.a)}</div></div>
          <div class="right"><div class="t1 mono">${usd(h.v)}</div><div class="t2 mono ${cls(pnl)}">${isFinite(pnl) ? sUsd(pnl) : ''}</div></div></a>`;
      }).join('')}
    </section>
    <div class="sec-h"><h3>Aktivitas</h3></div>
    <section class="list">${acts.length ? acts.map((s) => swapRow(s, { trader: false })).join('') : empty('Belum ada transaksi di data yang dimuat')}</section>`
  : `<section class="card center">${icon('wallet', 40)}<h2>Hubungkan dompet</h2>
      <p class="muted small">Gunakan MetaMask, Rabby, Coinbase Wallet, atau dompet lain yang mendukung Robinhood Chain. Di HP, buka situs ini dari browser di dalam aplikasi dompet.</p>
      <div class="hero-act"><button class="btn pri" data-act="connect">Hubungkan</button></div></section>`}
  <div class="sec-h"><h3>Pengaturan</h3></div>
  <section class="card form">
    <label>Rentang data on-chain ${chips('windowH', settings.windowH, [[1, '1 jam'], [6, '6 jam'], [24, '24 jam']])}</label>
    <label>Slippage maksimal ${chips('slippage', settings.slippage, [[1, '1%'], [3, '3%'], [5, '5%'], [10, '10%'], [20, '20%']])}</label>
    <label>Jumlah cepat beli (ETH, pisahkan koma)<input data-set="presets" value="${settings.presets.join(', ')}" inputmode="decimal"></label>
    <label>Jumlah default saat Salin trade (ETH)<input data-set="copyAmount" value="${settings.copyAmount}" inputmode="decimal"></label>
    <label class="toggle"><input type="checkbox" data-act="setbool" data-k="notify" ${settings.notify ? 'checked' : ''}> ${icon('bell', 16)} Notifikasi saat trader yang diikuti membeli</label>
    <label class="toggle"><input type="checkbox" data-act="setbool" data-k="hideBots" ${settings.hideBots ? 'checked' : ''}> Sembunyikan bot di feed & peringkat</label>
    <label class="toggle"><input type="checkbox" data-act="setbool" data-k="approveMax" ${settings.approveMax ? 'checked' : ''}> Approve tak terbatas saat menjual (lebih praktis, kurang aman)</label>
    <label>RPC Robinhood Chain<input data-set="rpc" value="${esc(settings.rpc)}" spellcheck="false"></label>
  </section>
  <div class="sec-h"><h3>Privasi & keamanan</h3></div>
  <section class="card form">
    <div class="row0">${icon('lock', 18)}<div class="grow">Kunci PIN ${settings.pinHash ? '<span class="badge">aktif</span>' : ''}<div class="t2">Mengunci layar aplikasi ini setelah ${settings.lockMin} menit tidak dipakai.</div></div>
      <button class="btn sm" data-act="${settings.pinHash ? 'pinoff' : 'pinon'}">${settings.pinHash ? 'Matikan' : 'Pasang PIN'}</button></div>
    <div class="row0">${icon('shield', 18)}<div class="grow t2">Tanpa server, tanpa akun, tanpa pelacak. Data (yang diikuti, pantauan, cache) hanya disimpan di browser ini. Aplikasi hanya menghubungi RPC di atas. Transaksi blockchain tetap tercatat publik.</div></div>
    <button class="btn" data-act="wipe">Hapus semua data lokal</button>
  </section>
  <p class="note">Arus bukan produk Robinhood. Memecoin sangat berisiko: banyak token baru adalah penipuan (rug pull/honeypot). Selalu cek alamat kontrak dan likuiditas, dan jangan memakai uang yang tidak siap hilang.</p>`;
}
