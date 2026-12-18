// Komponen kecil yang dipakai bersama: toast, sheet, ikon.
import { esc } from './format';

export function toast(msg: string, type: '' | 'ok' | 'err' = '', action?: { label: string; run: () => void }, ms = 4500) {
  const box = document.getElementById('toasts')!;
  const d = document.createElement('div');
  d.className = 'toast ' + type;
  d.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button'); b.className = 'btn sm pri'; b.textContent = action.label;
    b.onclick = () => { action.run(); d.remove(); };
    d.appendChild(b);
  }
  box.appendChild(d);
  setTimeout(() => d.remove(), action ? ms * 2 : ms);
}

export function openSheet(html: string, onClose?: () => void) {
  const s = document.getElementById('sheet')!;
  s.innerHTML = `<div class="sheet-bg" data-act="close-sheet"></div><div class="sheet-card" role="dialog"><div class="grab"></div>${html}</div>`;
  s.hidden = false;
  document.body.classList.add('noscroll');
  sheetClose = onClose || null;
}
let sheetClose: (() => void) | null = null;
export function closeSheet() {
  const s = document.getElementById('sheet')!;
  s.hidden = true; s.innerHTML = '';
  document.body.classList.remove('noscroll');
  const f = sheetClose; sheetClose = null; f?.();
}
export const sheetOpen = () => !document.getElementById('sheet')!.hidden;

const P: Record<string, string> = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  feed: '<circle cx="12" cy="12" r="2.5"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.5a5 5 0 0 1 5.5 5.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  filter: '<path d="M4 5h16l-6 8v6l-4-2v-4z"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
};
export function icon(n: string, size = 20, fill = false) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;
}
