// Shareable progress card: a 1080×1350 image (Instagram/WhatsApp friendly) drawn on a canvas.
// Private by default: photos and exact weights are off until you switch them on.
import * as db from '../db.js';
import { $, fmt, fmtDate, today as todayStr, addDays, daysBetween, sheet, toast, downloadBlob } from '../util.js';
import { weightTrend, trendAt, weeklyRate, weekKey } from '../calc.js';
import { photoUrl } from './photos.js';
import { isLocked, requireUnlock } from '../lock.js';

const W = 1080, H = 1350;
const C = { bg: '#F3F2EF', tile: '#FFFFFF', ink: '#141413', ink2: 'rgba(20,20,19,.58)', ink3: 'rgba(20,20,19,.38)', ember: '#FF5A1F', emberSoft: '#FFE9DD', mist: '#E3EAF5', mistInk: '#2E3B52', good: '#1F8A4C' };

async function gather(mode, weekStart) {
  const [profile, weights, foods, workouts, meas, photos] = await Promise.all([
    db.getProfile(), db.list('weight'), db.list('food'), db.list('workout'), db.list('meas'), db.list('photo'),
  ]);
  const t = todayStr();
  const trend = weightTrend(weights);
  const start = mode === 'week' ? weekStart : (profile.startDate || weights[0]?.date || t);
  const end = mode === 'week' ? (addDays(weekStart, 6) < t ? addDays(weekStart, 6) : t) : t;
  const t0 = trendAt(trend, addDays(start, -1)) ?? trend.find(r => r.date >= start)?.trend;
  const t1 = trendAt(trend, end);
  const days = Math.max(1, daysBetween(start, end) + 1);
  const loggedDays = new Set(foods.filter(f => f.date >= start && f.date <= end).map(f => f.date)).size;
  const wk = workouts.filter(w => w.date >= start && w.date <= end).length;
  const mIn = meas.filter(m => m.date >= start && m.date <= end && m.waist);
  const mBefore = meas.filter(m => m.date < start && m.waist).pop() || mIn[0];
  const mLast = mIn[mIn.length - 1];
  const waistChange = mBefore && mLast && mBefore !== mLast ? mLast.waist - mBefore.waist : null;
  const front = photos.filter(p => p.pose === 'front');
  // Before: your first photo (since start) or last week's latest (this week). After: the latest in the period.
  const before = mode === 'week' ? front.filter(p => p.date < start).pop() : front.find(p => p.date <= end);
  const afterP = front.filter(p => p.date >= start && p.date <= end).pop();
  const after = afterP && afterP !== before ? afterP : null;
  return {
    profile, mode, start, end, days, t0, t1, change: t0 != null && t1 != null ? t1 - t0 : null,
    rate: weeklyRate(trend, end), logged: loggedDays, wk, waistChange, before, after,
    dayN: profile.startDate || weights[0]?.date ? daysBetween(profile.startDate || weights[0].date, end) + 1 : null,
  };
}

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

async function loadImg(id) {
  const url = await photoUrl(id); if (!url) return null;
  const im = new Image(); im.src = url;
  try { await im.decode(); return im; } catch { return null; }
}

function drawCover(g, im, x, y, w, h, r) {
  g.save(); rr(g, x, y, w, h, r); g.clip();
  const s = Math.max(w / im.naturalWidth, h / im.naturalHeight);
  g.drawImage(im, x + (w - im.naturalWidth * s) / 2, y + (h - im.naturalHeight * s) / 2, im.naturalWidth * s, im.naturalHeight * s);
  g.restore();
}

async function render(canvas, d, opts) {
  await Promise.all([document.fonts.load('700 100px "Bricolage Grotesque"'), document.fonts.load('500 30px "Geist"'), document.fonts.load('400 30px "Geist"')]).catch(() => {});
  const g = canvas.getContext('2d');
  canvas.width = W; canvas.height = H;
  const D = '"Bricolage Grotesque", "Geist", system-ui, sans-serif', B = '"Geist", system-ui, sans-serif';
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);

  // ember glow, top right
  const glow = g.createRadialGradient(W - 120, 120, 0, W - 120, 120, 520);
  glow.addColorStop(0, 'rgba(255,90,31,.55)'); glow.addColorStop(.45, 'rgba(255,154,77,.22)'); glow.addColorStop(1, 'rgba(255,154,77,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);

  // logo
  g.save(); g.translate(72, 64); g.scale(1.1, 1.1);
  g.fillStyle = C.ink; rr(g, 0, 0, 64, 64, 15); g.fill();
  g.strokeStyle = '#F4F3EF'; g.lineWidth = 7; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(19, 15); g.lineTo(19, 37); g.quadraticCurveTo(19, 47, 29, 47); g.lineTo(39, 47); g.stroke();
  g.fillStyle = C.ember; g.beginPath(); g.arc(43, 47, 6, 0, Math.PI * 2); g.fill();
  g.restore();
  g.font = `700 46px ${D}`; g.fillStyle = C.ink; g.textBaseline = 'middle';
  g.fillText('lean', 160, 100); const lw = g.measureText('lean').width; g.fillStyle = C.ember; g.fillText('log', 160 + lw, 100);

  // period label
  const label = d.mode === 'week' ? `Week of ${fmtDate(d.start)}` : d.dayN ? `Day ${d.dayN}` : 'My progress';
  g.font = `500 30px ${B}`; const lbw = g.measureText(label).width + 48;
  g.fillStyle = 'rgba(255,255,255,.85)'; rr(g, W - 72 - lbw, 70, lbw, 60, 30); g.fill();
  g.fillStyle = C.ink; g.textAlign = 'center'; g.fillText(label, W - 72 - lbw / 2, 101); g.textAlign = 'left';

  // hero number
  const lost = d.change != null ? -d.change : null;
  g.textBaseline = 'alphabetic';
  g.fillStyle = C.ink3; g.font = `600 28px ${B}`; g.letterSpacing = '3px';
  g.fillText(lost == null ? 'KEEP GOING' : lost >= 0 ? 'WEIGHT DOWN' : 'WEIGHT CHANGE', 72, 250);
  g.letterSpacing = '0px';
  g.fillStyle = C.ink; g.font = `700 230px ${D}`;
  const heroTxt = lost == null ? '—' : `${lost >= 0 ? '−' : '+'}${fmt(Math.abs(lost), 1)}`;
  g.letterSpacing = '-8px'; g.fillText(heroTxt, 60, 450); const hw = g.measureText(heroTxt).width; g.letterSpacing = '0px';
  g.font = `500 64px ${B}`; g.fillStyle = C.ink2; g.fillText('kg', 60 + hw + 18, 450);
  g.font = `400 32px ${B}`; g.fillStyle = C.ink2;
  const sub = opts.numbers && d.t0 != null && d.t1 != null ? `Trend weight ${fmt(d.t0, 1)} → ${fmt(d.t1, 1)} kg · ${fmt(d.days)} days`
    : `${d.mode === 'week' ? 'This week' : 'Since I started'} · ${fmt(d.days)} days`;
  g.fillText(sub, 72, 510);

  // photos or stat panel
  let y = 570;
  const photoH = 420;
  if (opts.photos && (d.before || d.after)) {
    const [bi, ai] = await Promise.all([d.before ? loadImg(d.before.id) : null, d.after ? loadImg(d.after.id) : null]);
    const pw = (W - 144 - 24) / 2;
    [[bi, d.before, 72], [ai, d.after, 72 + pw + 24]].forEach(([im, p, x]) => {
      if (im) drawCover(g, im, x, y, pw, photoH, 36);
      else { g.fillStyle = C.tile; rr(g, x, y, pw, photoH, 36); g.fill(); }
      if (p) {
        g.font = `500 26px ${B}`; const tw = g.measureText(fmtDate(p.date)).width + 36;
        g.fillStyle = 'rgba(255,255,255,.9)'; rr(g, x + 20, y + photoH - 66, tw, 46, 23); g.fill();
        g.fillStyle = C.ink; g.textBaseline = 'middle'; g.fillText(fmtDate(p.date), x + 38, y + photoH - 43); g.textBaseline = 'alphabetic';
      }
    });
    y += photoH + 28;
  } else {
    // weekly-rate bar panel
    g.fillStyle = C.tile; rr(g, 72, y, W - 144, 300, 40); g.fill();
    g.fillStyle = C.ink3; g.font = `600 26px ${B}`; g.letterSpacing = '3px'; g.fillText('PACE', 112, y + 70); g.letterSpacing = '0px';
    g.fillStyle = C.ink; g.font = `700 110px ${D}`;
    const pace = d.rate != null ? `${d.rate <= 0 ? '−' : '+'}${fmt(Math.abs(d.rate), 2)}` : '—';
    g.fillText(pace, 108, y + 190); const pw2 = g.measureText(pace).width;
    g.font = `500 40px ${B}`; g.fillStyle = C.ink2; g.fillText('kg / week', 108 + pw2 + 16, y + 190);
    g.font = `400 28px ${B}`; g.fillText(d.rate != null && d.rate < 0 ? 'Steady, sustainable fat loss' : 'Building the habit', 112, y + 248);
    y += 300 + 28;
  }

  // stat tiles
  const tiles = [
    { k: 'Days logged', v: `${d.logged}/${d.days}`, bg: C.tile, fg: C.ink },
    { k: 'Workouts', v: String(d.wk), bg: C.ember, fg: '#fff' },
    d.waistChange != null ? { k: 'Waist', v: `${d.waistChange <= 0 ? '−' : '+'}${fmt(Math.abs(d.waistChange), 1)} cm`, bg: C.mist, fg: C.mistInk }
      : { k: opts.photos ? 'Pace' : 'Per week', v: d.rate != null ? `${d.rate <= 0 ? '−' : '+'}${fmt(Math.abs(d.rate), 2)} kg` : '—', bg: C.mist, fg: C.mistInk },
  ];
  const tw = (W - 144 - 48) / 3, th = 200;
  tiles.forEach((t, i) => {
    const x = 72 + i * (tw + 24);
    g.fillStyle = t.bg; rr(g, x, y, tw, th, 32); g.fill();
    g.fillStyle = t.fg; g.globalAlpha = .7; g.font = `600 24px ${B}`; g.letterSpacing = '2px'; g.fillText(t.k.toUpperCase(), x + 30, y + 56); g.letterSpacing = '0px'; g.globalAlpha = 1;
    g.font = `700 ${t.v.length > 7 ? 58 : 72}px ${D}`; g.fillText(t.v, x + 28, y + 150);
  });

  // footer
  g.fillStyle = C.ink3; g.font = `400 26px ${B}`;
  g.fillText('Tracked with LeanLog', 72, H - 64);
  g.fillStyle = C.ember; g.beginPath(); g.arc(W - 86, H - 74, 10, 0, Math.PI * 2); g.fill();
}

export async function shareSheet({ mode = 'all', weekStart = weekKey(todayStr()) } = {}) {
  const d = await gather(mode, weekStart);
  const opts = { photos: false, numbers: false };
  await sheet({
    title: 'Share progress',
    full: true,
    render(body) {
      body.innerHTML = `
        <div class="seg" id="sh-mode" style="margin-bottom:12px"><button data-m="all" class="${mode === 'all' ? 'on' : ''}">Since start</button><button data-m="week" class="${mode === 'week' ? 'on' : ''}">This week</button></div>
        <canvas id="sh-c" style="width:100%;max-width:420px;display:block;margin:0 auto;border-radius:18px;box-shadow:var(--shadow);aspect-ratio:1080/1350;background:var(--surface-2)"></canvas>
        <label class="row" style="margin-top:14px;gap:10px"><input type="checkbox" id="sh-photos" style="width:20px;min-height:0"> <span class="small">Include before/after photos</span></label>
        <label class="row" style="margin-top:8px;gap:10px"><input type="checkbox" id="sh-num" style="width:20px;min-height:0"> <span class="small">Show my exact weight</span></label>
        <p class="tiny faint" style="margin-top:6px">Both are off by default, so the card only shows kilos lost and habits.</p>
        <div class="row" style="margin-top:14px"><button class="btn grow" id="sh-save">Save image</button><button class="btn primary grow" id="sh-share">Share</button></div>`;
      const canvas = $('#sh-c', body);
      let data = d;
      const redraw = () => render(canvas, data, opts);
      redraw();
      $('#sh-mode', body).onclick = async e => {
        const b = e.target.closest('[data-m]'); if (!b) return;
        mode = b.dataset.m; body.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b));
        data = await gather(mode, weekStart); redraw();
      };
      $('#sh-photos', body).onchange = async e => {
        if (e.target.checked && (await isLocked()) && !(await requireUnlock('Unlock to add your photos to the card.'))) { e.target.checked = false; return; }
        opts.photos = e.target.checked; redraw();
      };
      $('#sh-num', body).onchange = e => { opts.numbers = e.target.checked; redraw(); };
      const blob = () => new Promise(r => canvas.toBlob(r, 'image/png'));
      const name = () => `leanlog-progress-${todayStr()}.png`;
      $('#sh-save', body).onclick = async () => { downloadBlob(await blob(), name()); toast('Image saved to your downloads'); };
      $('#sh-share', body).onclick = async () => {
        const file = new File([await blob()], name(), { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast("Couldn't share. Try Save image."); }
        } else { downloadBlob(file, name()); toast("Sharing isn't supported here, so the image was saved instead."); }
      };
    },
  });
}
