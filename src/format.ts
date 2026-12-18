export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
export const short = (a: string) => a.slice(0, 6) + '…' + a.slice(-4);

const SUB = '₀₁₂₃₄₅₆₇₈₉';
/** Compact notation for tiny prices: 0.00000123 -> 0.0₅123 */
export function price(v: number): string {
  if (!isFinite(v) || v <= 0) return '–';
  if (v >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (v >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  if (v >= 0.001) return v.toPrecision(4).replace(/0+$/, '');
  const zeros = Math.floor(-Math.log10(v)) - 1;
  const sig = Math.round(v * 10 ** (zeros + 4)).toString().slice(0, 4).replace(/0+$/, '');
  return '0.0' + String(zeros).split('').map((d) => SUB[+d]).join('') + sig;
}
export const usdPrice = (v: number) => (isFinite(v) && v > 0 ? '$' + price(v) : '–');

export function compact(v: number, digits = 2): string {
  if (!isFinite(v)) return '–';
  const a = Math.abs(v), s = v < 0 ? '-' : '';
  if (a >= 1e9) return s + (a / 1e9).toFixed(digits) + 'B';
  if (a >= 1e6) return s + (a / 1e6).toFixed(digits) + 'M';
  if (a >= 1e3) return s + (a / 1e3).toFixed(digits) + 'K';
  if (a >= 1) return s + a.toFixed(digits);
  if (a === 0) return '0';
  return s + price(a);
}
export const usd = (v: number) => (isFinite(v) ? (v < 0 ? '-$' : '$') + compact(Math.abs(v)) : '–');
export const sUsd = (v: number) => (v > 0 ? '+' : '') + usd(v);
export const pct = (v: number) => (isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(Math.abs(v) >= 100 ? 0 : 2) + '%' : '–');
export const cls = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');

export function ago(ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}
