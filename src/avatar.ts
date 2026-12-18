// Avatar & nama samaran deterministik dari alamat dompet (tanpa layanan luar).
import { follows } from './store';
import { esc, short } from './format';

function hash(s: string): number[] {
  const h = s.toLowerCase().replace(/^0x/, '');
  const out: number[] = [];
  for (let i = 0; i < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16) || 0);
  return out.length ? out : [7, 42, 99, 3];
}

let uid = 0;
export function avatar(addr: string, size = 40): string {
  const b = hash(addr);
  const h1 = (b[0] * 360) / 256, h2 = (h1 + 60 + (b[1] % 120)) % 360;
  const id = 'g' + addr.slice(2, 10) + '-' + (++uid);
  let cells = '';
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    if (b[2 + y * 3 + x] % 2) {
      cells += `<rect x="${x * 6 + 1}" y="${y * 6 + 1}" width="6" height="6"/>`;
      if (x < 2) cells += `<rect x="${(4 - x) * 6 + 1}" y="${y * 6 + 1}" width="6" height="6"/>`;
    }
  }
  return `<svg class="av" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h1},70%,55%)"/><stop offset="1" stop-color="hsl(${h2},70%,45%)"/></linearGradient></defs><rect width="32" height="32" rx="16" fill="url(#${id})"/><g fill="#fff" fill-opacity=".85" transform="translate(1 1)">${cells}</g></svg>`;
}

const ADJ = ['Cepat', 'Tenang', 'Berani', 'Lincah', 'Cerdik', 'Liar', 'Sabar', 'Gesit', 'Senyap', 'Garang', 'Jeli', 'Santai', 'Kilat', 'Hoki', 'Teguh', 'Tajam'];
const ANI = ['Elang', 'Hiu', 'Paus', 'Harimau', 'Rubah', 'Kancil', 'Komodo', 'Gajah', 'Banteng', 'Merak', 'Cendrawasih', 'Lumba', 'Badak', 'Orangutan', 'Kerbau', 'Musang'];
export function nameOf(addr: string): string {
  const f = follows[addr.toLowerCase()];
  if (f?.name) return f.name;
  const b = hash(addr);
  return ANI[b[3] % ANI.length] + ' ' + ADJ[b[4] % ADJ.length];
}
export function traderLabel(addr: string): string {
  return `<b>${esc(nameOf(addr))}</b> <span class="muted mono">${short(addr)}</span>`;
}

export function tokenIcon(symbol: string, addr: string, size = 40): string {
  const b = hash(addr);
  const hue = (b[5] * 360) / 256;
  const t = esc((symbol || '?').replace(/^\$/, '').slice(0, 2).toUpperCase());
  return `<span class="ti" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px;background:linear-gradient(135deg,hsl(${hue},65%,50%),hsl(${(hue + 50) % 360},70%,35%))">${t}</span>`;
}
