// All user data is stored locally in the browser — there is no server.
import { DEFAULT_RPC } from './config';

export interface Settings {
  rpc: string;
  windowH: number; // hours of on-chain history to load
  slippage: number; // percent
  hideBots: boolean;
  presets: number[]; // quick-buy ETH amounts
  copyAmount: number; // default ETH when copying a trade
  notify: boolean;
  pinHash: string;
  lockMin: number;
  approveMax: boolean; // unlimited approvals (convenient, less safe)
  logos: 'all' | 'ipfs' | 'off'; // which token logos to load (each load contacts the image host)
  ipfsGateway: string; // gateway used for every IPFS logo
}

const DEF: Settings = {
  rpc: DEFAULT_RPC, windowH: 6, slippage: 5, hideBots: true,
  presets: [0.005, 0.01, 0.05, 0.1], copyAmount: 0.01, notify: true, pinHash: '', lockMin: 5, approveMax: false,
  logos: 'all', ipfsGateway: 'https://gateway.pinata.cloud/ipfs/',
};

function read<T>(k: string, d: T): T {
  try { const v = localStorage.getItem('arus:' + k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; }
}
function readRaw<T>(k: string, d: T): T {
  try { const v = localStorage.getItem('arus:' + k); return v ? JSON.parse(v) : d; } catch { return d; }
}
function write(k: string, v: unknown) { try { localStorage.setItem('arus:' + k, JSON.stringify(v)); } catch { /* storage full */ } }

export const settings: Settings = read('settings', DEF);
export function saveSettings(p: Partial<Settings>) { Object.assign(settings, p); write('settings', settings); }

/** Followed traders: address -> nickname */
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

/** Tokens viewed/traded, so their balances are always checked */
export const myTokens: string[] = readRaw('mytokens', []);
export function addMyToken(t: string) { t = t.toLowerCase(); if (!myTokens.includes(t)) { myTokens.push(t); write('mytokens', myTokens); } }

/** Trades made through this app, used for cost basis */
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
