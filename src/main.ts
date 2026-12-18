import './style.css';
import { formatUnits, parseEther, parseUnits, type Address } from 'viem';
import { ix, sync, restore, onUpdate, onFollowedTrade, loadToken, resetIndex, liquidityOf, priceOf, ERC20_ABI, focus, type Swap } from './indexer';
import { wallet, discover, connect, disconnect, ensureChain, refreshBalances, onWallet } from './wallet';
import { settings, saveSettings, toggleFollow, toggleWatch, renameFollow, clearAll, sha256, follows, addMyToken } from './store';
import { resetClients, client } from './rpc';
import { idbClear } from './db';
import { quote, buy, sell, type Quote } from './trade';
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
  // pertahankan fokus & isi input saat render ulang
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
    if (cv) drawCandles(cv, ix.swaps.filter((s) => s.token === r.arg), ui.tf);
  }
  if (changed) {
    window.scrollTo(0, 0);
    if (r.name === 'token' && /^0x[0-9a-f]{40}$/.test(r.arg) && (!ix.tokens.has(r.arg) || !(ix.tokenPairs.get(r.arg) || []).length)) {
      loadToken(r.arg).then((t) => { if (!t) view.innerHTML = `<div class="topbar"><button class="iconbtn" data-act="back">${icon('back')}</button><span>Token</span><span></span></div><div class="empty"><p>Alamat ini bukan token ERC-20 di Robinhood Chain</p></div>`; })
        .catch((e) => toast('Gagal memuat token: ' + (e as Error).message, 'err'));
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
    <span class="sync ${dot}" title="${ix.error ? esc(ix.error) : 'Data langsung dari Robinhood Chain'}"><i></i>${ix.ethUsd ? 'ETH ' + usd(ix.ethUsd) : 'Robinhood Chain'}</span>
    ${wallet.address ? `<a class="wbtn" data-go="#/profile">${avatar(wallet.address, 22)}<span class="mono">${short(wallet.address)}</span></a>`
    : `<button class="btn sm pri" data-act="connect">Hubungkan</button>`}`;
}

async function loadTraderBalances(addr: string) {
  const toks = [...new Set(ix.swaps.filter((s) => s.trader === addr).map((s) => s.token))].filter((t) => ix.tokens.has(t)).slice(0, 200);
  if (!toks.length) return;
  try {
    const r = await client().multicall({ contracts: toks.map((t) => ({ address: t as Address, abi: ERC20_ABI, functionName: 'balanceOf' as const, args: [addr as Address] as const })), allowFailure: true });
    const m = new Map<string, number>();
    toks.forEach((t, i) => { const x = r[i]; if (x.status === 'success') m.set(t, Number(formatUnits(x.result as bigint, ix.tokens.get(t)!.decimals))); });
    traderBal.set(addr, m); scheduleRender();
  } catch { /* abaikan */ }
}

/* ================= Sheet: beli / jual ================= */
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
    : [25, 50, 75, 100].map((p) => `<button class="chip" data-act="pct" data-v="${p}">${p === 100 ? 'Semua' : p + '%'}</button>`).join('');
  openSheet(`<div class="sw">
    <div class="sw-head">${tokenIcon(t.symbol, sw.token, 36)}<div class="grow"><b>${esc(t.symbol)}</b><div class="t2 mono">${usdPrice(priceOf(sw.token))} · Lik ${usd(liquidityOf(sw.token))}</div></div>
      <button class="iconbtn" data-act="close-sheet">✕</button></div>
    <div class="seg"><button class="${buyS ? 'on buy' : ''}" data-act="side" data-v="buy">Beli</button><button class="${!buyS ? 'on sell' : ''}" data-act="side" data-v="sell">Jual</button></div>
    <label class="amt"><input id="sw-amt" inputmode="decimal" placeholder="0.0" value="${esc(sw.amt)}" autocomplete="off"><span>${buyS ? 'ETH' : esc(t.symbol)}</span></label>
    <div class="t2" id="sw-bal"></div>
    <div class="chips">${presets}</div>
    <div class="quote" id="sw-quote"></div>
    <button class="btn big ${buyS ? 'buy' : 'sell'}" id="sw-go" data-act="go">${buyS ? 'Beli' : 'Jual'} ${esc(t.symbol)}</button>
    <div class="t2 center" id="sw-status"></div>
  </div>`, () => clearInterval(quoteIv));
  updateTradeSheet();
}

function updateTradeSheet() {
  if (!sheetOpen() || !document.getElementById('sw-amt')) return;
  const t = ix.tokens.get(sw.token)!;
  const bal = document.getElementById('sw-bal')!;
  bal.textContent = !wallet.address ? 'Dompet belum terhubung'
    : sw.side === 'buy' ? `Saldo: ${wallet.eth.toFixed(5)} ETH` : `Saldo: ${compact(wallet.balances.get(sw.token) || 0)} ${t.symbol}`;
  const qd = document.getElementById('sw-quote')!;
  const q = sw.q;
  if (sw.err) qd.innerHTML = `<div class="down">${esc(sw.err)}</div>`;
  else if (q) {
    const outSym = sw.side === 'buy' ? t.symbol : 'ETH';
    const outUsd = sw.side === 'buy' ? q.outF * priceOf(sw.token) : q.outF * ix.ethUsd;
    qd.innerHTML = `<div class="kv"><span>Anda terima ≈</span><b class="mono">${compact(q.outF)} ${esc(outSym)} <span class="muted">(${usd(outUsd)})</span></b></div>
      <div class="kv"><span>Minimal (slippage ${settings.slippage}%)</span><b class="mono">${compact(q.minF)} ${esc(outSym)}</b></div>
      <div class="kv"><span>Dampak harga</span><b class="mono ${q.impact > 5 ? 'down' : ''}">${q.impact.toFixed(2)}%</b></div>
      <div class="kv"><span>Rute</span><b>${q.path.length === 3 ? 'ETH ⇄ USDG ⇄ ' + esc(t.symbol) : 'ETH ⇄ ' + esc(t.symbol)} · Uniswap V2</b></div>`;
  } else qd.innerHTML = `<div class="muted">Masukkan jumlah untuk melihat perkiraan</div>`;
  const go = document.getElementById('sw-go') as HTMLButtonElement;
  go.disabled = sw.busy;
  go.textContent = sw.busy ? 'Memproses…' : !wallet.address ? 'Hubungkan dompet' : (sw.side === 'buy' ? 'Beli ' : 'Jual ') + t.symbol;
  const st = document.getElementById('sw-status')!;
  st.innerHTML = sw.hash ? `<span class="up">Berhasil!</span> <a href="${EXPLORER}/tx/${sw.hash}" target="_blank" rel="noopener noreferrer">Lihat transaksi ↗</a>` : esc(sw.status);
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
    catch (e) { if (my === sw.seq) { sw.q = null; sw.err = 'Tidak bisa menghitung harga: ' + String((e as { shortMessage?: string }).shortMessage || (e as Error).message).slice(0, 120); } }
    updateTradeSheet();
  }, 350);
}

async function execTrade() {
  if (!wallet.address) return openConnect();
  const a = amountIn();
  if (!a || a <= 0n) { sw.err = 'Masukkan jumlah'; return updateTradeSheet(); }
  const liq = liquidityOf(sw.token);
  const warn: string[] = [];
  if (liq < 1000) warn.push(`likuiditas sangat rendah (${usd(liq)})`);
  if (sw.q && sw.q.impact > 15) warn.push(`dampak harga ${sw.q.impact.toFixed(1)}%`);
  if (warn.length && !confirm(`Peringatan: ${warn.join(' dan ')}. Anda bisa kehilangan sebagian besar dana. Lanjutkan?`)) return;
  sw.busy = true; sw.err = ''; sw.hash = ''; updateTradeSheet();
  const step = (m: string) => { sw.status = m; updateTradeSheet(); };
  try {
    const h = sw.side === 'buy' ? await buy(sw.token, formatUnits(a, 18), step) : await sell(sw.token, a, step);
    sw.hash = h; sw.status = ''; sw.amt = ''; sw.raw = null; sw.q = null;
    (document.getElementById('sw-amt') as HTMLInputElement | null)?.setAttribute('value', '');
    const inp = document.getElementById('sw-amt') as HTMLInputElement | null; if (inp) inp.value = '';
    toast(sw.side === 'buy' ? 'Pembelian berhasil' : 'Penjualan berhasil', 'ok', { label: 'Explorer', run: () => window.open(`${EXPLORER}/tx/${h}`, '_blank', 'noopener') });
  } catch (e) {
    sw.status = ''; sw.err = (e as Error).message;
  } finally { sw.busy = false; updateTradeSheet(); }
}

/* ================= Sheet lain ================= */
function openConnect() {
  const safeIcon = (s: string) => (/^data:image\/(png|svg\+xml|jpeg|webp|gif);/.test(s) ? `<img src="${esc(s)}" width="32" height="32" alt="">` : icon('wallet', 28));
  openSheet(`<h3>Hubungkan dompet</h3>
    ${wallet.providers.length ? `<div class="list">${wallet.providers.map((p, i) => `<button class="row wide" data-act="connectwith" data-i="${i}">${safeIcon(p.info.icon)}<span class="grow t1">${esc(p.info.name)}</span></button>`).join('')}</div>`
    : `<p class="muted">Tidak ada dompet yang terdeteksi di browser ini.</p>
      <p class="small muted">Di komputer: pasang ekstensi dompet seperti MetaMask atau Rabby. Di HP: buka alamat situs ini dari browser yang ada di dalam aplikasi dompet Anda.</p>`}
    <p class="small muted">${icon('shield', 14)} Arus tidak pernah meminta atau menyimpan seed phrase / kunci privat Anda.</p>`);
}

function openDeposit() {
  openSheet(`<h3>Deposit ke Robinhood Chain</h3>
    <p class="small muted">Kirim <b>ETH di jaringan Robinhood Chain</b> ke alamat dompet Anda di bawah. ETH dipakai untuk membeli token dan membayar gas.</p>
    <div class="card mono brk center">${wallet.address}</div>
    <button class="btn pri wide" data-act="copyaddr" data-a="${wallet.address}">Salin alamat</button>
    <p class="small muted">Dari jaringan lain (mis. Ethereum atau Arbitrum), pindahkan dulu ETH Anda dengan bridge resmi Robinhood Chain. Jangan kirim dari jaringan lain langsung ke alamat ini lewat bursa yang tidak mendukung Robinhood Chain.</p>`);
}

function openFilter() {
  openSheet(`<h3>Filter token</h3>
    <label class="small muted">Likuiditas minimal</label>
    <div class="chips">${[[0, 'Semua'], [1000, '$1K'], [5000, '$5K'], [20000, '$20K'], [100000, '$100K']].map(([v, l]) => `<button class="chip ${ui.minLiq === v ? 'on' : ''}" data-act="minliq" data-v="${v}">${l}</button>`).join('')}</div>
    <label class="toggle"><input type="checkbox" data-act="hiderug" ${ui.hideRug ? 'checked' : ''}> Sembunyikan token yang likuiditasnya sudah habis (rug)</label>
    <button class="btn pri wide" data-act="close-sheet">Selesai</button>`);
}

function pinSheet(mode: 'set' | 'off') {
  openSheet(`<h3>${mode === 'set' ? 'Pasang PIN' : 'Matikan PIN'}</h3>
    <p class="small muted">${mode === 'set' ? 'PIN 4–8 angka untuk mengunci layar aplikasi ini di perangkat ini. PIN tidak bisa dipulihkan; jika lupa, hapus data situs di browser.' : 'Masukkan PIN saat ini.'}</p>
    <input id="pin1" class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="PIN" autocomplete="off">
    ${mode === 'set' ? '<input id="pin2" class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="Ulangi PIN" autocomplete="off">' : ''}
    <button class="btn pri wide" data-act="${mode === 'set' ? 'pinsave' : 'pinremove'}">Simpan</button>`);
  setTimeout(() => document.getElementById('pin1')?.focus(), 50);
}

/* ================= Kunci PIN ================= */
const lockEl = document.getElementById('lock')!;
function lock() {
  if (!settings.pinHash) return;
  lockEl.hidden = false;
  lockEl.innerHTML = `<div class="lockbox"><img src="./logo.svg" width="56" height="56" alt=""><h2>Arus terkunci</h2>
    <input id="unlock" class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="Masukkan PIN" autocomplete="off">
    <button class="btn pri wide" data-act="unlock">Buka</button><div class="t2 down" id="lockerr"></div></div>`;
  setTimeout(() => document.getElementById('unlock')?.focus(), 50);
}
async function tryUnlock() {
  const v = (document.getElementById('unlock') as HTMLInputElement).value;
  if ((await sha256('arus-pin:' + v)) === settings.pinHash) { lockEl.hidden = true; lockEl.innerHTML = ''; }
  else document.getElementById('lockerr')!.textContent = 'PIN salah';
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else {
    if (settings.pinHash && hiddenAt && Date.now() - hiddenAt > settings.lockMin * 60_000) lock();
    void sync();
  }
});

/* ================= Aksi ================= */
document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-go]');
  if (!el) return;
  if (el.dataset.go) { e.preventDefault(); if (sheetOpen()) closeSheet(); location.hash = el.dataset.go; return; }
  const d = el.dataset;
  switch (d.act) {
    case 'ui': {
      if (d.k === 'windowH' || d.k === 'slippage') break; // ditangani listener pengaturan di bawah
      const k = d.k as keyof typeof ui; const cur = ui[k];
      (ui as Record<string, unknown>)[k] = typeof cur === 'number' ? Number(d.v) : d.v;
      render(); break;
    }
    case 'back': if (history.length > 1) history.back(); else location.hash = '#/'; break;
    case 'connect': openConnect(); break;
    case 'connectwith':
      try { await connect(wallet.providers[Number(d.i)]); closeSheet(); toast('Dompet terhubung', 'ok'); }
      catch (err) { toast(String((err as Error).message).slice(0, 160), 'err'); }
      break;
    case 'disconnect': disconnect(); toast('Dompet diputus dari aplikasi'); break;
    case 'switch': try { await ensureChain(); } catch (err) { toast((err as Error).message, 'err'); } break;
    case 'deposit': if (wallet.address) openDeposit(); else openConnect(); break;
    case 'refreshbal': void refreshBalances(); break;
    case 'filter': openFilter(); break;
    case 'minliq': ui.minLiq = Number(d.v); openFilter(); render(); break;
    case 'close-sheet': closeSheet(); break;
    case 'resync': void sync(); break;
    case 'follow': {
      const on = toggleFollow(d.a!);
      toast(on ? `Mengikuti ${nameOf(d.a!)}` : `Berhenti mengikuti ${nameOf(d.a!)}`, on ? 'ok' : '');
      render(); break;
    }
    case 'rename': {
      const n = prompt('Nama untuk trader ini', follows[d.a!]?.name || nameOf(d.a!));
      if (n !== null) { renameFollow(d.a!, n.trim().slice(0, 24)); render(); }
      break;
    }
    case 'watch': toast(toggleWatch(d.t!) ? 'Ditambahkan ke Pantau' : 'Dihapus dari Pantau'); render(); break;
    case 'copyaddr':
      try { await navigator.clipboard.writeText(d.a!); toast('Alamat disalin', 'ok'); } catch { prompt('Salin alamat:', d.a!); }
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
      if (!/^\d{4,8}$/.test(a)) return toast('PIN harus 4–8 angka', 'err');
      if (a !== b) return toast('PIN tidak sama', 'err');
      saveSettings({ pinHash: await sha256('arus-pin:' + a) }); closeSheet(); toast('PIN dipasang', 'ok'); render(); break;
    }
    case 'pinremove': {
      const a = (document.getElementById('pin1') as HTMLInputElement).value;
      if ((await sha256('arus-pin:' + a)) !== settings.pinHash) return toast('PIN salah', 'err');
      saveSettings({ pinHash: '' }); closeSheet(); toast('PIN dimatikan'); render(); break;
    }
    case 'unlock': void tryUnlock(); break;
    case 'wipe':
      if (!confirm('Hapus semua data lokal (yang diikuti, pantauan, cache, pengaturan)?')) break;
      clearAll(); await idbClear(); location.reload(); break;
  }
});

// chip pengaturan yang mengubah settings
document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act="ui"]');
  if (!el) return;
  const k = el.dataset.k!, v = Number(el.dataset.v);
  if (k === 'windowH') { saveSettings({ windowH: v }); toast(`Memuat data ${v} jam terakhir…`); render(); void sync(); }
  else if (k === 'slippage') { saveSettings({ slippage: v }); render(); }
});

document.addEventListener('change', async (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.act === 'hidebots' || (el.dataset.act === 'setbool')) {
    const k = (el.dataset.k || 'hideBots') as 'hideBots' | 'notify' | 'approveMax';
    saveSettings({ [k]: el.checked });
    if (k === 'notify' && el.checked && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
    render();
  } else if (el.dataset.act === 'hiderug') { ui.hideRug = el.checked; render(); }
  else if (el.dataset.set) {
    const k = el.dataset.set;
    if (k === 'presets') {
      const p = el.value.split(/[,\s]+/).map(Number).filter((x) => x > 0 && x < 1000).slice(0, 6);
      if (p.length) saveSettings({ presets: p });
    } else if (k === 'copyAmount') { const v = Number(el.value.replace(',', '.')); if (v > 0) saveSettings({ copyAmount: v }); }
    else if (k === 'rpc') {
      const v = el.value.trim();
      if (!/^https:\/\/[^\s]+$/.test(v)) { toast('RPC harus berupa URL https://', 'err'); return; }
      saveSettings({ rpc: v }); resetClients(); resetIndex(); await restore(); void sync(); toast('RPC diganti', 'ok');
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

/* ================= Notifikasi copy-trade ================= */
onFollowedTrade((s: Swap) => {
  if (!s.buy || !settings.notify) return;
  const t = ix.tokens.get(s.token);
  const msg = `${nameOf(s.trader!)} membeli ${t?.symbol || 'token'} senilai ${usd(s.usd)}`;
  toast(msg, 'ok', { label: 'Salin', run: () => openTrade(s.token, 'buy', String(settings.copyAmount)) }, 8000);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification('Arus · trader yang Anda ikuti', { body: msg, tag: s.tx });
    n.onclick = () => { window.focus(); location.hash = '#/token/' + s.token; };
  }
});

/* ================= Mulai ================= */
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
