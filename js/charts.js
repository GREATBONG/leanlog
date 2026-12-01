// Tiny SVG charts (no library). Dates on x, values on y. Hover/tap shows a readout.
import { parseDate, fmtDate, daysBetween, fmt, esc } from './util.js';

const PAD = { l: 36, r: 10, t: 10, b: 22 };

function niceTicks(min, max, n = 4) {
  const span = max - min || 1;
  const step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) || step0;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

/**
 * opts: { from, to, height, series: [{ pts:[{date, v}], kind:'line'|'dots'|'bars', cls }], hlines:[{v, cls}],
 *         yPad, yMinSpan, tip:(date)=>string }
 */
export function chart(container, opts) {
  // Draw at the real pixel width so text isn't stretched; redraw if the width changes.
  const W = Math.max(280, Math.round(container.clientWidth || 600));
  if (!container._ro) {
    container._ro = new ResizeObserver(() => {
      const w = Math.round(container.clientWidth);
      if (w && Math.abs(w - (container._w || 0)) > 8) chart(container, container._opts);
    });
    container._ro.observe(container);
  }
  container._opts = opts; container._w = W;
  const H = opts.height || 180;
  const from = opts.from, to = opts.to;
  const days = Math.max(1, daysBetween(from, to));
  const all = opts.series.flatMap(s => s.pts.map(p => p.v)).concat((opts.hlines || []).filter(h => h.inRange !== false).map(h => h.v)).filter(v => v != null && isFinite(v));
  if (!all.length) { container.innerHTML = `<div class="empty small">No data in this range yet.</div>`; return; }
  let ymin = Math.min(...all), ymax = Math.max(...all);
  if (opts.zero) ymin = 0;
  const minSpan = opts.yMinSpan || 1;
  if (ymax - ymin < minSpan) { const c = (ymax + ymin) / 2; ymin = opts.zero ? 0 : c - minSpan / 2; ymax = opts.zero ? Math.max(ymax, minSpan) : c + minSpan / 2; }
  const pad = (ymax - ymin) * (opts.yPad ?? 0.08);
  if (!opts.zero) ymin -= pad;
  ymax += pad;
  const ticks = niceTicks(ymin, ymax);
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const x = d => PAD.l + (daysBetween(from, d) / days) * iw;
  const y = v => PAD.t + (1 - (v - ymin) / (ymax - ymin)) * ih;

  // x labels: ~5 evenly spaced dates
  const xl = [];
  const nx = Math.min(W < 420 ? 4 : 6, days + 1);
  for (let i = 0; i < nx; i++) {
    const d = new Date(parseDate(from).getTime() + (days * i / Math.max(1, nx - 1)) * 86400000);
    const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    xl.push(`<text x="${x(ds)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === nx - 1 ? 'end' : 'middle'}">${esc(fmtDate(ds))}</text>`);
  }

  const barW = Math.max(2, Math.min(18, (iw / (days + 1)) * 0.7));
  const body = opts.series.map(s => {
    const pts = s.pts.filter(p => p.v != null && p.date >= from && p.date <= to);
    if (s.kind === 'bars') return pts.map(p => `<rect class="barc ${p.over ? 'over' : ''}" x="${x(p.date) - barW / 2}" y="${y(p.v)}" width="${barW}" height="${Math.max(0, y(opts.zero ? 0 : ymin) - y(p.v))}" rx="2"/>`).join('');
    if (s.kind === 'dots') return pts.map(p => `<circle class="${s.cls || 'raw'}" cx="${x(p.date)}" cy="${y(p.v)}" r="${days > 120 ? 1.6 : 2.6}"/>`).join('');
    if (pts.length < 2) return pts.map(p => `<circle class="${s.cls}" cx="${x(p.date)}" cy="${y(p.v)}" r="3" style="fill:var(--accent)"/>`).join('');
    const last = pts[pts.length - 1];
    return `<polyline class="${s.cls || 'trend'}" points="${pts.map(p => `${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}"/>`
      + ((s.cls || 'trend') === 'trend' ? `<circle class="enddot" cx="${x(last.date).toFixed(1)}" cy="${y(last.v).toFixed(1)}" r="4.5"/>` : '');
  }).join('');
  const hl = (opts.hlines || []).filter(h => h.v >= ymin && h.v <= ymax).map(h => `<line class="${h.cls}" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(h.v)}" y2="${y(h.v)}"/>`).join('');

  container.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" style="height:${H}px" role="img" aria-label="${esc(opts.label || 'Chart')}">
    <g class="grid">${ticks.map(t => `<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(t)}" y2="${y(t)}"/>`).join('')}</g>
    <g class="axis">${ticks.map(t => `<text x="${PAD.l - 6}" y="${y(t) + 4}" text-anchor="end">${fmt(t, opts.yDp ?? (ymax - ymin < 5 ? 1 : 0))}</text>`).join('')}${xl.join('')}</g>
    ${hl}${body}<line class="hover-line" id="hl" y1="${PAD.t}" y2="${H - PAD.b}" style="display:none"/>
  </svg><div class="chart-tip"></div>`;

  const svg = container.querySelector('svg');

  if (opts.tip) {
    const tipEl = container.querySelector('.chart-tip'), line = svg.querySelector('#hl');
    const move = e => {
      const b = svg.getBoundingClientRect();
      const px = ((e.touches ? e.touches[0].clientX : e.clientX) - b.left) / b.width * W;
      const di = Math.round(((px - PAD.l) / iw) * days);
      if (di < 0 || di > days) return;
      const d = new Date(parseDate(from).getTime() + di * 86400000);
      const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      line.setAttribute('x1', x(ds)); line.setAttribute('x2', x(ds)); line.style.display = '';
      tipEl.textContent = opts.tip(ds);
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', () => { line.style.display = 'none'; });
  }
}
