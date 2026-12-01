// Small shared helpers: dates, formatting, escaping, toast and bottom-sheet modals.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function uid(prefix = '') {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return prefix + Date.now().toString(36) + r[0].toString(36) + r[1].toString(36).slice(0, 4);
}

// ---------- dates (local, YYYY-MM-DD) ----------
const pad = n => String(n).padStart(2, '0');
export function dateStr(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export const today = () => dateStr();
export function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return dateStr(d); }
export function daysBetween(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
export function fmtDate(s, opts = { day: 'numeric', month: 'short' }) { return parseDate(s).toLocaleDateString('en-IN', opts); }
export function fmtDay(s) {
  const t = today();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  if (s === addDays(t, 1)) return 'Tomorrow';
  return parseDate(s).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

// ---------- numbers ----------
export function r1(n) { return n == null || isNaN(n) ? null : Math.round(n * 10) / 10; }
export function r0(n) { return n == null || isNaN(n) ? null : Math.round(n); }
export function fmt(n, dp = 0) {
  if (n == null || isNaN(n)) return '–';
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
export function signed(n, dp = 1) { if (n == null || isNaN(n)) return '–'; const v = fmt(Math.abs(n), dp); return (n > 0 ? '+' : n < 0 ? '−' : '±') + v; }
export function num(v) { if (v === '' || v == null) return null; const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; }

export function icon(name, cls = '') { return `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`; }

// ---------- theme ----------
/** 'auto' (follow the phone), 'light' or 'dark'. Saved on this device only. */
export function getTheme() {
  try { const t = localStorage.getItem('ll-theme'); return t === 'light' || t === 'dark' ? t : 'auto'; } catch { return 'auto'; }
}
export function setTheme(t) {
  try { if (t === 'auto') localStorage.removeItem('ll-theme'); else localStorage.setItem('ll-theme', t); } catch {}
  const root = document.documentElement;
  if (t === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t);
  // Browser/status bar colour: forced themes override both, auto restores the per-scheme values.
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  metas.forEach(m => {
    const isDarkMeta = (m.getAttribute('media') || '').includes('dark');
    m.setAttribute('content', t === 'dark' ? '#0F0F0E' : t === 'light' ? '#F3F2EF' : isDarkMeta ? '#0F0F0E' : '#F3F2EF');
  });
}

/** Counts numbers marked data-count up from zero (first open only). Skipped for reduced motion. */
export function countUp(root, ms = 650) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.querySelectorAll('[data-count]').forEach(el => {
    const target = parseFloat(el.dataset.count), dp = +(el.dataset.dp || 0);
    if (!isFinite(target) || target === 0) return;
    const t0 = performance.now();
    const step = now => {
      const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(target * e, dp);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------- toast ----------
let toastTimer;
export function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------- sheet (modal) ----------
/**
 * Opens a bottom sheet. `render(body, close)` fills it. Returns a promise resolving to the value passed to close().
 */
export function sheet({ title, full = false, render }) {
  return new Promise(resolve => {
    const root = $('#sheet-root');
    const back = document.createElement('div');
    back.className = 'sheet-backdrop';
    back.innerHTML = `<div class="sheet ${full ? 'full' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-head"><h2>${esc(title)}</h2><button class="btn ghost icon" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="sheet-body"></div></div>`;
    root.appendChild(back);
    const prevFocus = document.activeElement;
    let done = false;
    const close = (val) => {
      if (done) return; done = true;
      back.remove();
      document.removeEventListener('keydown', onKey);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(val);
    };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('click', e => { if (e.target === back || e.target.closest('[data-close]')) close(); });
    render($('.sheet-body', back), close, $('.sheet', back));
    const first = back.querySelector('input:not([type=hidden]), select, textarea');
    if (first && window.matchMedia('(min-width: 700px)').matches) first.focus();
  });
}

export function confirmSheet(message, { ok = 'Delete', danger = true } = {}) {
  return sheet({
    title: 'Are you sure?',
    render(body, close) {
      body.innerHTML = `<p class="muted" style="margin-bottom:16px">${esc(message)}</p>
        <div class="row"><button class="btn grow" data-close>Cancel</button><button class="btn grow ${danger ? 'danger' : 'primary'}" id="cf-ok">${esc(ok)}</button></div>`;
      $('#cf-ok', body).onclick = () => close(true);
    },
  });
}

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
