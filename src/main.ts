import './style.css';
import { formatUnits, parseEther, parseUnits, type Address } from 'viem';
import { ix, sync, restore, onUpdate, onFollowedTrade, loadToken, resetIndex, liquidityOf, priceOf, progressOf, ERC20_ABI, focus, type Trade } from './indexer';
import { wallet, discover, connect, disconnect, ensureChain, refreshBalances, onWallet } from './wallet';
import { settings, saveSettings, toggleFollow, toggleWatch, renameFollow, clearAll, sha256, follows, addMyToken } from './store';
import { resetClients, client } from './rpc';
import { idbClear } from './db';
import { quote, buy, sell, venueOf, type Quote } from './trade';
import { ui, home, search, feed, traders, trader, token, profile, traderBal } from './pages';
import { toast, openSheet, closeSheet, sheetOpen, icon } from './ui';
import { esc, short, usd, usdPrice, compact } from './format';
import { tokenIcon, nameOf, avatar } from './avatar';
import { drawCandles } from './chart';
import { EXPLORER } from './config';

const view = document.getElementById('view')!;
const hdr = document.getElementById('hdr')!;
const nav = document.getElementById('nav')!;

/* ================= Router ================= */
function route(): { name: string; arg: string } {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, arg] = h.split('/');
  return { name: name || 'home', arg: (arg || '').toLowerCase() };
}

let lastRoute = '';
function render() {
  const r = route();
  const key = r.name + '/' + r.arg;
  const changed = key !== lastRoute;
  lastRoute = key;
  // keep focus & input value across re-renders
  const ae = document.activeElement as HTMLInputElement | null;
  const keep = ae && view.contains(ae) && ae.id ? { id: ae.id, v: ae.value, s: ae.selectionStart, e: ae.selectionEnd } : null;
  focus.clear();
  let html = '';
  switch (r.name) {
    case 'search': html = search(); break;
    case 'feed': html = feed(); break;
    case 'traders': html = traders(); break;
    case 'profile': html = profile(); break;
    case 'token': focus.add(r.arg); html = token(r.arg); break;
    case 'trader': html = trader(r.arg); break;
    default: html = home();
  }
  view.innerHTML = html;
  const sub = r.name === 'token' || r.name === 'trader';
  hdr.hidden = sub || r.name === 'profile';
  renderHeader();
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.r === (sub ? '' : r.name)));
  if (keep) {
    const el = document.getElementById(keep.id) as HTMLInputElement | null;
    if (el) { el.value = keep.v; el.focus(); try { el.setSelectionRange(keep.s, keep.e); } catch { /* */ } }
  }
  if (r.name === 'token') {
    const cv = document.getElementById('chart') as HTMLCanvasElement | null;
    if (cv) drawCandles(cv, ix.trades.filter((s) => s.token === r.arg), ui.tf);
  }
  if (changed) {
    window.scrollTo(0, 0);
    if (r.name === 'token' && /^0x[0-9a-f]{40}$/.test(r.arg) && !ix.tokens.has(r.arg)) {
      loadToken(r.arg).then((t) => { if (!t) view.innerHTML = `<div class="topbar"><button class="iconbtn" data-act="back">${icon('back')}</button><span>Token</span><span></span></div><div class="empty"><p>This address is not a Pons token on Robinhood Chain</p></div>`; })
        .catch((e) => toast('Could not load token: ' + (e as Error).message, 'err'));
    }
    if (r.name === 'trader' && /^0x[0-9a-f]{40}$/.test(r.arg)) void loadTraderBalances(r.arg);
  }
}
let renderTimer = 0;
function scheduleRender() {
  if (renderTimer) return;
  renderTimer = window.setTimeout(() => { renderTimer = 0; render(); }, 600);
}

function renderHeader() {
  const dot = ix.error ? 'err' : ix.syncing && !ix.loaded ? 'busy' : 'ok';
  hdr.innerHTML = `<div class="brand"><img src="./logo.svg" alt="" width="28" height="28"><b>Arus</b></div>
    <span class="sync ${dot}" title="${ix.error ? esc(ix.error) : 'Live data from Robinhood Chain'}"><i></i>${ix.ethUsd ? 'ETH ' + usd(ix.ethUsd) : 'Robinhood Chain'}</span>
    ${wallet.address ? `<a class="wbtn" data-go="#/profile">${avatar(wallet.address, 22)}<span class="mono">${short(wallet.address)}</span></a>`
    : `<button class="btn sm pri" data-act="connect">Connect</button>`}`;
}

async function loadTraderBalances(addr: string) {
  const toks = [...new Set(ix.trades.filter((s) => s.trader === addr).map((s) => s.token))].filter((t) => ix.tokens.has(t)).slice(0, 200);
  if (!toks.length) return;
  try {
    const r = await client().multicall({ contracts: toks.map((t) => ({ address: t as Address, abi: ERC20_ABI, functionName: 'balanceOf' as const, args: [addr as Address] as const })), allowFailure: true });
    const m = new Map<string, number>();
    toks.forEach((t, i) => { const x = r[i]; if (x.status === 'success') m.set(t, Number(formatUnits(x.result as bigint, ix.tokens.get(t)!.decimals))); });
    traderBal.set(addr, m); scheduleRender();
  } catch { /* ignore */ }
}

/* ================= Sheet: buy / sell ================= */
const sw = { token: '', side: 'buy' as 'buy' | 'sell', amt: '', raw: null as bigint | null, q: null as Quote | null, err: '', busy: false, status: '', hash: '', seq: 0 };
let quoteTimer = 0, quoteIv = 0;

export function openTrade(tokenAddr: string, side: 'buy' | 'sell', amt = '') {
  Object.assign(sw, { token: tokenAddr, side, amt, raw: null, q: null, err: '', busy: false, status: '', hash: '' });
  addMyToken(tokenAddr);
  renderTradeSheet();
  if (amt) requote();
  clearInterval(quoteIv);
  quoteIv = window.setInterval(() => { if (sheetOpen() && sw.amt && !sw.busy) requote(); }, 10_000);
}

function renderTradeSheet() {
  const t = ix.tokens.get(sw.token)!;
  const buyS = sw.side === 'buy';
  const presets = buyS ? settings.presets.map((p) => `<button class="chip" data-act="amt" data-v="${p}">${p} ETH</button>`).join('')
    : [25, 50, 75, 100].map((p) => `<button class="chip" data-act="pct" data-v="${p}">${p === 100 ? 'Max' : p + '%'}</button>`).join('');
  openSheet(`<div class="sw">
    <div class="sw-head">${tokenIcon(t.symbol, sw.token, 36)}<div class="grow"><b>${esc(t.symbol)}</b><div class="t2 mono">${usdPrice(priceOf(sw.token))} · ${t.graduated ? 'Liq ' + usd(liquidityOf(sw.token)) : Math.round(progressOf(sw.token) * 100) + '% bonded'}</div></div>
      <button class="iconbtn" data-act="close-sheet">✕</button></div>
    <div class="seg"><button class="${buyS ? 'on buy' : ''}" data-act="side" data-v="buy">Buy</button><button class="${!buyS ? 'on sell' : ''}" data-act="side" data-v="sell">Sell</button></div>
    <label class="amt"><input id="sw-amt" inputmode="decimal" placeholder="0.0" value="${esc(sw.amt)}" autocomplete="off"><span>${buyS ? 'ETH' : esc(t.symbol)}</span></label>
    <div class="t2" id="sw-bal"></div>
    <div class="chips">${presets}</div>
    <div class="quote" id="sw-quote"></div>
    <button class="btn big ${buyS ? 'buy' : 'sell'}" id="sw-go" data-act="go">${buyS ? 'Buy' : 'Sell'} ${esc(t.symbol)}</button>
    <div class="t2 center" id="sw-status"></div>
  </div>`, () => clearInterval(quoteIv));
  updateTradeSheet();
}

function updateTradeSheet() {
  if (!sheetOpen() || !document.getElementById('sw-amt')) return;
  const t = ix.tokens.get(sw.token)!;
  const bal = document.getElementById('sw-bal')!;
  bal.textContent = !wallet.address ? 'Wallet not connected'
    : sw.side === 'buy' ? `Balance: ${wallet.eth.toFixed(5)} ETH` : `Balance: ${compact(wallet.balances.get(sw.token) || 0)} ${t.symbol}`;
  const qd = document.getElementById('sw-quote')!;
  const q = sw.q;
  if (sw.err) qd.innerHTML = `<div class="down">${esc(sw.err)}</div>`;
  else if (q) {
    const outSym = sw.side === 'buy' ? t.symbol : 'ETH';
    const outUsd = sw.side === 'buy' ? q.outF * priceOf(sw.token) : q.outF * ix.ethUsd;
    qd.innerHTML = `<div class="kv"><span>You receive ≈</span><b class="mono">${compact(q.outF)} ${esc(outSym)} <span class="muted">(${usd(outUsd)})</span></b></div>
      <div class="kv"><span>Minimum (slippage ${settings.slippage}%)</span><b class="mono">${compact(q.minF)} ${esc(outSym)}</b></div>
      <div class="kv"><span>Price impact</span><b class="mono ${q.impact > 5 ? 'down' : ''}">${q.impact.toFixed(2)}%</b></div>
      <div class="kv"><span>Venue</span><b>${q.venue === 'curve' ? 'Pons bonding curve' : 'Uniswap V4 (graduated)'}</b></div>
      <div class="kv"><span>Fee</span><b>${q.venue === 'curve' ? '1%' : 'pool fee + hook'}</b></div>`;
  } else qd.innerHTML = `<div class="muted">Enter an amount to see a quote</div>`;
  const go = document.getElementById('sw-go') as HTMLButtonElement;
  go.disabled = sw.busy;
  go.textContent = sw.busy ? 'Working…' : !wallet.address ? 'Connect wallet' : (sw.side === 'buy' ? 'Buy ' : 'Sell ') + t.symbol;
  const st = document.getElementById('sw-status')!;
  st.innerHTML = sw.hash ? `<span class="up">Done!</span> <a href="${EXPLORER}/tx/${sw.hash}" target="_blank" rel="noopener noreferrer">View transaction ↗</a>` : esc(sw.status);
}

function amountIn(): bigint | null {
  const dec = sw.side === 'buy' ? 18 : ix.tokens.get(sw.token)!.decimals;
  if (sw.raw !== null) return sw.raw;
  const v = sw.amt.replace(',', '.').trim();
  if (!/^\d*\.?\d+$/.test(v)) return null;
  const [i, f = ''] = v.split('.');
  try { return sw.side === 'buy' ? parseEther(i + '.' + (f || '0').slice(0, 18)) : parseUnits(i + '.' + (f || '0').slice(0, dec), dec); } catch { return null; }
}

function requote() {
  clearTimeout(quoteTimer);
  quoteTimer = window.setTimeout(async () => {
    const a = amountIn(); const my = ++sw.seq;
    sw.err = ''; sw.hash = '';
    if (!a || a <= 0n) { sw.q = null; updateTradeSheet(); return; }
    try { const q = await quote(sw.token, sw.side, a); if (my === sw.seq) sw.q = q; }
    catch (e) { if (my === sw.seq) { sw.q = null; sw.err = 'Could not get a quote: ' + String((e as { shortMessage?: string }).shortMessage || (e as Error).message).slice(0, 120); } }
    updateTradeSheet();
  }, 350);
}

async function execTrade() {
  if (!wallet.address) return openConnect();
  const a = amountIn();
  if (!a || a <= 0n) { sw.err = 'Enter an amount'; return updateTradeSheet(); }
  const liq = liquidityOf(sw.token);
  const grad = venueOf(sw.token) === 'v4';
  const warn: string[] = [];
  if (grad && liq < 1000) warn.push(`very low liquidity (${usd(liq)})`);
  if (sw.q && sw.q.impact > 15) warn.push(`price impact of ${sw.q.impact.toFixed(1)}%`);
  if (warn.length && !confirm(`Warning: ${warn.join(' and ')}. You could lose most of this trade. Continue?`)) return;
  sw.busy = true; sw.err = ''; sw.hash = ''; updateTradeSheet();
  const step = (m: string) => { sw.status = m; updateTradeSheet(); };
  try {
    const h = sw.side === 'buy' ? await buy(sw.token, a, step) : await sell(sw.token, a, step);
    sw.hash = h; sw.status = ''; sw.amt = ''; sw.raw = null; sw.q = null;
    (document.getElementById('sw-amt') as HTMLInputElement | null)?.setAttribute('value', '');
    const inp = document.getElementById('sw-amt') as HTMLInputElement | null; if (inp) inp.value = '';
    toast(sw.side === 'buy' ? 'Buy confirmed' : 'Sell confirmed', 'ok', { label: 'Explorer', run: () => window.open(`${EXPLORER}/tx/${h}`, '_blank', 'noopener') });
  } catch (e) {
    sw.status = ''; sw.err = (e as Error).message;
  } finally { sw.busy = false; updateTradeSheet(); }
}

/* ================= Other sheets ================= */
function openConnect() {
  const safeIcon = (s: string) => (/^data:image\/(png|svg\+xml|jpeg|webp|gif);/.test(s) ? `<img src="${esc(s)}" width="32" height="32" alt="">` : icon('wallet', 28));
  openSheet(`<h3>Connect a wallet</h3>
    ${wallet.providers.length ? `<div class="list">${wallet.providers.map((p, i) => `<button class="row wide" data-act="connectwith" data-i="${i}">${safeIcon(p.info.icon)}<span class="grow t1">${esc(p.info.name)}</span></button>`).join('')}</div>`
    : `<p class="muted">No wallet detected in this browser.</p>
      <p class="small muted">On desktop, install a wallet extension such as MetaMask or Rabby. On mobile, open this site from the browser inside your wallet app.</p>`}
    <p class="small muted">${icon('shield', 14)} Arus never asks for or stores your seed phrase or private key.</p>`);
}

function openDeposit() {
  openSheet(`<h3>Deposit on Robinhood Chain</h3>
    <p class="small muted">Send <b>ETH on Robinhood Chain</b> to your wallet address below. ETH is used to buy Pons tokens and to pay gas.</p>
    <div class="card mono brk center">${wallet.address}</div>
    <button class="btn pri wide" data-act="copyaddr" data-a="${wallet.address}">Copy address</button>
    <p class="small muted">Coming from another network (e.g. Ethereum or Arbitrum)? Move your ETH with the official Robinhood Chain bridge first. Don't withdraw from an exchange that doesn't support Robinhood Chain to this address.</p>`);
}

function openFilter() {
  openSheet(`<h3>Token filter</h3>
    <label class="small muted">Minimum liquidity / ETH raised</label>
    <div class="chips">${[[0, 'Any'], [100, '$100'], [1000, '$1K'], [5000, '$5K'], [20000, '$20K']].map(([v, l]) => `<button class="chip ${ui.minLiq === v ? 'on' : ''}" data-act="minliq" data-v="${v}">${l}</button>`).join('')}</div>
    <label class="toggle"><input type="checkbox" data-act="hidedead" ${ui.hideDead ? 'checked' : ''}> Apply the minimum (hide dead and emptied tokens)</label>
    <button class="btn pri wide" data-act="close-sheet">Done</button>`);
}

function pinSheet(mode: 'set' | 'off') {
  openSheet(`<h3>${mode === 'set' ? 'Set PIN' : 'Turn off PIN'}</h3>
    <p class="small muted">${mode === 'set' ? 'A 4–8 digit PIN locks this app on this device. It cannot be recovered; if you forget it, clear this site\'s data in your browser.' : 'Enter your current PIN.'}</p>
    <input id="pin1" class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="PIN" autocomplete="off">
    ${mode === 'set' ? '<input id="pin2" class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="Repeat PIN" autocomplete="off">' : ''}
    <button class="btn pri wide" data-act="${mode === 'set' ? 'pinsave' : 'pinremove'}">Save</button>`);
  setTimeout(() => document.getElementById('pin1')?.focus(), 50);
}

/* ================= PIN lock ================= */
const lockEl = document.getElementById('lock')!;
function lock() {
  if (!settings.pinHash) return;
  lockEl.hidden = false;
  lockEl.innerHTML = `<div class="lockbox"><img src="./logo.svg" width="56" height="56" alt=""><h2>Arus is locked</h2>
    <input id="unlock" class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="Enter PIN" autocomplete="off">
    <button class="btn pri wide" data-act="unlock">Unlock</button><div class="t2 down" id="lockerr"></div></div>`;
  setTimeout(() => document.getElementById('unlock')?.focus(), 50);
}
async function tryUnlock() {
  const v = (document.getElementById('unlock') as HTMLInputElement).value;
  if ((await sha256('arus-pin:' + v)) === settings.pinHash) { lockEl.hidden = true; lockEl.innerHTML = ''; }
  else document.getElementById('lockerr')!.textContent = 'Wrong PIN';
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else {
    if (settings.pinHash && hiddenAt && Date.now() - hiddenAt > settings.lockMin * 60_000) lock();
    void sync();
  }
});

/* ================= Actions ================= */
document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-go]');
  if (!el) return;
  if (el.dataset.go) { e.preventDefault(); if (sheetOpen()) closeSheet(); location.hash = el.dataset.go; return; }
  const d = el.dataset;
  switch (d.act) {
    case 'ui': {
      if (d.k === 'windowH' || d.k === 'slippage') break; // handled by the settings listener below
      const k = d.k as keyof typeof ui; const cur = ui[k];
      (ui as Record<string, unknown>)[k] = typeof cur === 'number' ? Number(d.v) : d.v;
      render(); break;
    }
    case 'back': if (history.length > 1) history.back(); else location.hash = '#/'; break;
    case 'connect': openConnect(); break;
    case 'connectwith':
      try { await connect(wallet.providers[Number(d.i)]); closeSheet(); toast('Wallet connected', 'ok'); }
      catch (err) { toast(String((err as Error).message).slice(0, 160), 'err'); }
      break;
    case 'disconnect': disconnect(); toast('Wallet disconnected from the app'); break;
    case 'switch': try { await ensureChain(); } catch (err) { toast((err as Error).message, 'err'); } break;
    case 'deposit': if (wallet.address) openDeposit(); else openConnect(); break;
    case 'refreshbal': void refreshBalances(); break;
    case 'filter': openFilter(); break;
    case 'minliq': ui.minLiq = Number(d.v); openFilter(); render(); break;
    case 'close-sheet': closeSheet(); break;
    case 'logos': saveSettings({ logos: d.v as 'all' | 'ipfs' | 'off' }); render(); break;
    case 'resync': void sync(); break;
    case 'follow': {
      const on = toggleFollow(d.a!);
      toast(on ? `Following ${nameOf(d.a!)}` : `Unfollowed ${nameOf(d.a!)}`, on ? 'ok' : '');
      render(); break;
    }
    case 'rename': {
      const n = prompt('Name for this trader', follows[d.a!]?.name || nameOf(d.a!));
      if (n !== null) { renameFollow(d.a!, n.trim().slice(0, 24)); render(); }
      break;
    }
    case 'watch': toast(toggleWatch(d.t!) ? 'Added to watchlist' : 'Removed from watchlist'); render(); break;
    case 'copyaddr':
      try { await navigator.clipboard.writeText(d.a!); toast('Address copied', 'ok'); } catch { prompt('Copy address:', d.a!); }
      break;
    case 'trade': openTrade(d.t!, d.side as 'buy' | 'sell'); break;
    case 'copytrade': openTrade(d.t!, 'buy', String(settings.copyAmount)); break;
    case 'side': sw.side = d.v as 'buy' | 'sell'; sw.amt = ''; sw.raw = null; sw.q = null; sw.err = ''; renderTradeSheet(); break;
    case 'amt': sw.amt = d.v!; sw.raw = null; (document.getElementById('sw-amt') as HTMLInputElement).value = d.v!; requote(); break;
    case 'pct': {
      const raw = wallet.raw.get(sw.token) || 0n;
      const part = Number(d.v) === 100 ? raw : (raw * BigInt(d.v!)) / 100n;
      sw.raw = part; sw.amt = formatUnits(part, ix.tokens.get(sw.token)!.decimals);
      (document.getElementById('sw-amt') as HTMLInputElement).value = sw.amt; requote(); break;
    }
    case 'go': void execTrade(); break;
    case 'pinon': pinSheet('set'); break;
    case 'pinoff': pinSheet('off'); break;
    case 'pinsave': {
      const a = (document.getElementById('pin1') as HTMLInputElement).value, b = (document.getElementById('pin2') as HTMLInputElement).value;
      if (!/^\d{4,8}$/.test(a)) return toast('PIN must be 4–8 digits', 'err');
      if (a !== b) return toast("PINs don't match", 'err');
      saveSettings({ pinHash: await sha256('arus-pin:' + a) }); closeSheet(); toast('PIN set', 'ok'); render(); break;
    }
    case 'pinremove': {
      const a = (document.getElementById('pin1') as HTMLInputElement).value;
      if ((await sha256('arus-pin:' + a)) !== settings.pinHash) return toast('Wrong PIN', 'err');
      saveSettings({ pinHash: '' }); closeSheet(); toast('PIN turned off'); render(); break;
    }
    case 'unlock': void tryUnlock(); break;
    case 'wipe':
      if (!confirm('Delete all local data (follows, watchlist, cache, settings)?')) break;
      clearAll(); await idbClear(); location.reload(); break;
  }
});

// setting chips that change persisted settings
document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act="ui"]');
  if (!el) return;
  const k = el.dataset.k!, v = Number(el.dataset.v);
  if (k === 'windowH') { saveSettings({ windowH: v }); toast(`Loading the last ${v}h of data…`); render(); void sync(); }
  else if (k === 'slippage') { saveSettings({ slippage: v }); render(); }
});

document.addEventListener('change', async (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.act === 'hidebots' || (el.dataset.act === 'setbool')) {
    const k = (el.dataset.k || 'hideBots') as 'hideBots' | 'notify' | 'approveMax';
    saveSettings({ [k]: el.checked });
    if (k === 'notify' && el.checked && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
    render();
  } else if (el.dataset.act === 'hidedead') { ui.hideDead = el.checked; render(); }
  else if (el.dataset.set) {
    const k = el.dataset.set;
    if (k === 'presets') {
      const p = el.value.split(/[,\s]+/).map(Number).filter((x) => x > 0 && x < 1000).slice(0, 6);
      if (p.length) saveSettings({ presets: p });
    } else if (k === 'copyAmount') { const v = Number(el.value.replace(',', '.')); if (v > 0) saveSettings({ copyAmount: v }); }
    else if (k === 'ipfsGateway') {
      const v = el.value.trim();
      if (!/^https:\/\/[^\s?#]+\/$/.test(v)) { toast('Gateway must be an https:// URL ending in /', 'err'); return; }
      saveSettings({ ipfsGateway: v });
    } else if (k === 'rpc') {
      const v = el.value.trim();
      if (!/^https:\/\/[^\s]+$/.test(v)) { toast('RPC must be an https:// URL', 'err'); return; }
      saveSettings({ rpc: v }); resetClients(); resetIndex(); await restore(); void sync(); toast('RPC changed', 'ok');
    }
    render();
  }
});

document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === 'q') { ui.q = el.value; render(); }
  else if (el.id === 'sw-amt') { sw.amt = el.value; sw.raw = null; requote(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sheetOpen()) closeSheet();
  if (e.key === 'Enter' && (e.target as HTMLElement).id === 'unlock') void tryUnlock();
});

/* ================= Copy-trade alerts ================= */
onFollowedTrade((s: Trade) => {
  if (!s.buy || !settings.notify) return;
  const t = ix.tokens.get(s.token);
  const msg = `${nameOf(s.trader!)} bought ${usd(s.usd)} of ${t?.symbol || 'a token'}`;
  toast(msg, 'ok', { label: 'Copy', run: () => openTrade(s.token, 'buy', String(settings.copyAmount)) }, 8000);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification('Arus · a trader you follow', { body: msg, tag: s.tx });
    n.onclick = () => { window.focus(); location.hash = '#/token/' + s.token; };
  }
});

/* ================= Start ================= */
onUpdate(() => { scheduleRender(); if (sheetOpen()) updateTradeSheet(); });
onWallet(() => { scheduleRender(); if (sheetOpen()) updateTradeSheet(); });
window.addEventListener('hashchange', () => { if (sheetOpen()) closeSheet(); render(); });
window.addEventListener('resize', () => { if (route().name === 'token') scheduleRender(); });

if (settings.pinHash) lock();
render();
discover();
await restore();
render();
void sync();
setInterval(() => { if (!document.hidden) void sync(); }, 12_000);
setInterval(() => { if (!document.hidden && wallet.address) void refreshBalances(); }, 30_000);
