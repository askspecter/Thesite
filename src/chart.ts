// Grafik candlestick dari transaksi swap on-chain.
import type { Swap } from './indexer';
import { price } from './format';

export function drawCandles(cv: HTMLCanvasElement, swaps: Swap[], tf: number) {
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const asc = swaps.filter((s) => s.px > 0).slice().reverse();
  ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.fillStyle = '#6b7689'; ctx.textBaseline = 'middle';
  if (asc.length < 2) { ctx.textAlign = 'center'; ctx.fillText('Belum cukup transaksi untuk grafik', W / 2, H / 2); return; }
  type C = { t: number; o: number; h: number; l: number; c: number; v: number };
  const cs: C[] = [];
  for (const s of asc) {
    const t = Math.floor(s.ts / tf) * tf, last = cs[cs.length - 1];
    if (last && last.t === t) { last.h = Math.max(last.h, s.px); last.l = Math.min(last.l, s.px); last.c = s.px; last.v += s.usd; }
    else { const o = last ? last.c : s.px; cs.push({ t, o, h: Math.max(o, s.px), l: Math.min(o, s.px), c: s.px, v: s.usd }); }
  }
  const padR = 64, padB = 18, padT = 8, plotW = W - padR, plotH = H - padB - padT, volH = plotH * 0.18;
  const cw = Math.max(3, Math.min(14, plotW / Math.max(cs.length, 30)));
  const vis = cs.slice(-Math.floor(plotW / cw));
  // skala log agar lonjakan memecoin tetap terbaca
  let hi = -Infinity, lo = Infinity, vmax = 0;
  for (const c of vis) { hi = Math.max(hi, c.h); lo = Math.min(lo, c.l); vmax = Math.max(vmax, c.v); }
  const useLog = hi / lo > 20;
  const f = (p: number) => (useLog ? Math.log(p) : p);
  const fh = f(hi) + (f(hi) - f(lo)) * 0.06 || f(hi) * 1.01, fl = f(lo) - (f(hi) - f(lo)) * 0.06 || f(lo) * 0.99;
  const Y = (p: number) => padT + ((fh - f(p)) / (fh - fl)) * (plotH - volH - 6);
  const X = (i: number) => plotW - (vis.length - i - 0.5) * cw - 4;
  ctx.strokeStyle = '#1a2130'; ctx.lineWidth = 1; ctx.textAlign = 'left';
  for (let k = 0; k <= 4; k++) {
    const y = padT + (k / 4) * (plotH - volH - 6);
    const p = useLog ? Math.exp(fh - (k / 4) * (fh - fl)) : fh - (k / 4) * (fh - fl);
    ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(plotW, Math.round(y) + 0.5); ctx.stroke();
    ctx.fillText('$' + price(p), plotW + 6, y);
  }
  const bw = Math.max(1, Math.floor(cw * 0.7));
  vis.forEach((c, i) => {
    const up = c.c >= c.o, col = up ? '#2fd17c' : '#ff5a6a', x = X(i);
    ctx.fillStyle = col; ctx.globalAlpha = 0.25;
    const vh = vmax ? (c.v / vmax) * volH : 0;
    ctx.fillRect(Math.round(x - bw / 2), padT + plotH - vh, bw, vh);
    ctx.globalAlpha = 1; ctx.strokeStyle = col;
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, Y(c.h)); ctx.lineTo(Math.round(x) + 0.5, Y(c.l)); ctx.stroke();
    const y1 = Y(Math.max(c.o, c.c)), y2 = Y(Math.min(c.o, c.c));
    ctx.fillRect(Math.round(x - bw / 2), Math.round(y1), bw, Math.max(1, Math.round(y2 - y1)));
  });
  ctx.fillStyle = '#6b7689'; ctx.textAlign = 'center';
  const step = Math.max(1, Math.ceil(70 / cw));
  vis.forEach((c, i) => {
    if (i % step || X(i) < 22) return;
    const d = new Date(c.t * 1000);
    ctx.fillText(String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'), X(i), H - padB / 2);
  });
}
