// Deterministic avatar and nickname from a wallet address (no external service).
import { follows, settings } from './store';
import { ix } from './indexer';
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

const ADJ = ['Swift', 'Calm', 'Bold', 'Nimble', 'Clever', 'Wild', 'Patient', 'Quick', 'Silent', 'Fierce', 'Sharp', 'Chill', 'Lucky', 'Steady', 'Keen', 'Sly'];
const ANI = ['Falcon', 'Shark', 'Whale', 'Tiger', 'Fox', 'Otter', 'Dragon', 'Bull', 'Bear', 'Raven', 'Panther', 'Dolphin', 'Rhino', 'Wolf', 'Lynx', 'Hawk'];
export function nameOf(addr: string): string {
  const f = follows[addr.toLowerCase()];
  if (f?.name) return f.name;
  const b = hash(addr);
  return ADJ[b[4] % ADJ.length] + ' ' + ANI[b[3] % ANI.length];
}
export function traderLabel(addr: string): string {
  return `<b>${esc(nameOf(addr))}</b> <span class="muted mono">${short(addr)}</span>`;
}

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})((?:\/[^?#\s]*)?)$/;
const badLogo = new Set<string>(); // URLs that failed to load this session
const goodLogo = new Set<string>(); // URLs already loaded, shown at once on re-render

/**
 * Turn a creator-supplied logo link into a safe image URL, or '' when we won't load it.
 * IPFS content (ipfs://, bare CIDs, any …/ipfs/<cid> gateway link) goes through the one gateway
 * set in Settings; other links must be plain https on a public host; data: only for raster images.
 */
export function logoUrl(raw: string | undefined): string {
  if (!raw || settings.logos === 'off') return '';
  const s = raw.trim();
  let cid = '';
  if (/^ipfs:\/\//i.test(s)) cid = s.replace(/^ipfs:\/\/(ipfs\/)?/i, '');
  else if (CID.test(s)) cid = s;
  else { const m = s.match(/^https?:\/\/[^/]+\/ipfs\/([^?#\s]+)/i); if (m && CID.test(m[1])) cid = m[1]; }
  let url = '';
  if (cid && CID.test(cid)) {
    const gw = settings.ipfsGateway.endsWith('/') ? settings.ipfsGateway : settings.ipfsGateway + '/';
    url = gw + cid;
  } else if (settings.logos === 'all') {
    if (/^data:image\/(png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(s) && s.length < 150_000) return s;
    try {
      const u = new URL(s);
      const h = u.hostname;
      const privateHost = h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^[\d.]+$/.test(h) || h.includes(':');
      if (u.protocol === 'https:' && !privateHost && !u.username && !u.password) url = u.href;
    } catch { /* not a URL */ }
  }
  return url && !badLogo.has(url) ? url : '';
}

// A logo stays invisible until it has loaded, so the letter icon shows meanwhile; broken ones are
// removed. CSP blocks inline onload/onerror, so listen globally in the capture phase.
document.addEventListener('load', (e) => {
  const el = e.target as HTMLElement;
  if (el instanceof HTMLImageElement && el.classList.contains('tlogo')) { goodLogo.add(el.getAttribute('src')!); el.classList.add('ok'); }
}, true);
document.addEventListener('error', (e) => {
  const el = e.target as HTMLElement;
  if (el instanceof HTMLImageElement && el.classList.contains('tlogo')) { badLogo.add(el.getAttribute('src')!); el.remove(); }
}, true);

export function tokenIcon(symbol: string, addr: string, size = 40): string {
  const b = hash(addr);
  const hue = (b[5] * 360) / 256;
  const t = esc((symbol || '?').replace(/^\$/, '').slice(0, 2).toUpperCase());
  const src = logoUrl(ix.tokens.get(addr.toLowerCase())?.logo);
  const img = src ? `<img class="tlogo${goodLogo.has(src) ? ' ok' : ''}" src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '';
  return `<span class="ti" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px;background:linear-gradient(135deg,hsl(${hue},65%,50%),hsl(${(hue + 50) % 360},70%,35%))">${t}${img}</span>`;
}
