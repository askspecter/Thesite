// Semua data pengguna disimpan lokal di browser — tidak ada server.
import { DEFAULT_RPC } from './config';

export interface Settings {
  rpc: string;
  windowH: number; // berapa jam data on-chain yang dimuat
  slippage: number; // persen
  hideBots: boolean;
  presets: number[]; // jumlah ETH cepat untuk beli
  copyAmount: number; // ETH default saat menyalin trade
  notify: boolean;
  pinHash: string;
  lockMin: number;
  approveMax: boolean; // izin tak terbatas (lebih praktis, kurang aman)
}

const DEF: Settings = {
  rpc: DEFAULT_RPC, windowH: 6, slippage: 5, hideBots: true,
  presets: [0.005, 0.01, 0.05, 0.1], copyAmount: 0.01, notify: true, pinHash: '', lockMin: 5, approveMax: false,
};

function read<T>(k: string, d: T): T {
  try { const v = localStorage.getItem('arus:' + k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; }
}
function readRaw<T>(k: string, d: T): T {
  try { const v = localStorage.getItem('arus:' + k); return v ? JSON.parse(v) : d; } catch { return d; }
}
function write(k: string, v: unknown) { try { localStorage.setItem('arus:' + k, JSON.stringify(v)); } catch { /* penuh */ } }

export const settings: Settings = read('settings', DEF);
export function saveSettings(p: Partial<Settings>) { Object.assign(settings, p); write('settings', settings); }

/** Trader yang diikuti: alamat -> nama panggilan */
export const follows: Record<string, { name: string; at: number }> = readRaw('follows', {});
export function toggleFollow(a: string, name = ''): boolean {
  a = a.toLowerCase();
  if (follows[a]) delete follows[a]; else follows[a] = { name, at: Date.now() };
  write('follows', follows); return !!follows[a];
}
export function renameFollow(a: string, name: string) { a = a.toLowerCase(); if (follows[a]) { follows[a].name = name; write('follows', follows); } }

export const watch: string[] = readRaw('watch', []);
export function toggleWatch(t: string): boolean {
  t = t.toLowerCase(); const i = watch.indexOf(t);
  if (i >= 0) watch.splice(i, 1); else watch.unshift(t);
  write('watch', watch); return i < 0;
}

/** Token yang pernah dilihat/diperdagangkan, agar saldonya selalu dicek */
export const myTokens: string[] = readRaw('mytokens', []);
export function addMyToken(t: string) { t = t.toLowerCase(); if (!myTokens.includes(t)) { myTokens.push(t); write('mytokens', myTokens); } }

/** Catatan transaksi lewat aplikasi ini, untuk menghitung modal (cost basis) */
export interface MyTrade { tx: string; ts: number; token: string; side: 'buy' | 'sell'; eth: number; amount: number; usd: number }
export const myTrades: MyTrade[] = readRaw('mytrades', []);
export function addMyTrade(t: MyTrade) { myTrades.unshift(t); if (myTrades.length > 1000) myTrades.length = 1000; write('mytrades', myTrades); }

export function clearAll() {
  Object.keys(localStorage).filter((k) => k.startsWith('arus:')).forEach((k) => localStorage.removeItem(k));
}

export async function sha256(s: string): Promise<string> {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
