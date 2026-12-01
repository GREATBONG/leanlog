// Today: the daily dashboard — weight, food totals, photo, workout, quick actions.
import * as db from '../db.js';
import { esc, fmt, fmtDay, today as todayStr, daysBetween, icon, addDays, parseDate, countUp, sheet, num, toast } from '../util.js';
import { weightTrend, trendAt, weeklyRate, sumNutrients } from '../calc.js';
import { dateNav, weightSheet, measureSheet } from './shared.js';
import { photoUrl } from './photos.js';
import * as sync from '../sync.js';
import { ago } from './settings.js';
import { lastReviewWeek } from './review.js';
import { isLocked } from '../lock.js';

let unsubSync = null;
let countedOnce = false;

export default async function todayView(el, { arg }) {
  const date = arg && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : todayStr();
  const [profile, weights, foods, workouts, photos, meas, daily] = await Promise.all([
    db.getProfile(), db.list('weight'), db.list('food', date, date), db.list('workout', date, date),
    db.list('photo', date, date), db.list('meas'), db.get('d-' + date),
  ]);
  const rerender = () => todayView(el, { arg: date });

  const trend = weightTrend(weights);
  const wToday = weights.find(w => w.date === date);
  const tNow = trendAt(trend, date);
  const rate = weeklyRate(trend, date);
  const tot = sumNutrients(foods);
  const kcalT = profile.kcalTarget || 2000;
  const left = kcalT - tot.kcal;
  const startDate = profile.startDate || weights[0]?.date;
  const dayN = startDate ? daysBetween(startDate, date) + 1 : null;
  const streak = loggingStreak(weights, date);
  const lastMeas = meas.filter(m => m.date <= date).pop();
  const measDue = !lastMeas || daysBetween(lastMeas.date, date) >= 7;

  let goalLine = '';
  if (profile.goalWeight && tNow) {
    const toGo = tNow - profile.goalWeight;
    goalLine = toGo > 0 ? `${fmt(toGo, 1)} kg to goal` : 'Goal reached';
    if (toGo > 0 && rate && rate < -0.05) goalLine += ` · about ${Math.ceil(toGo / -rate)} weeks at this pace`;
  }

  const pct = (v, t) => (t ? Math.min(100, (v / t) * 100) : 0);
  const macro = (label, v, t, color) => `<div class="macro"><span>${label}</span>
    <div class="bar"><i style="width:${pct(v, t)}%;background:${color}"></i></div>
    <b>${fmt(v)}${t ? `<span class="faint"> / ${fmt(t)}</span>` : ''} g</b></div>`;

  const photoThumbs = await Promise.all(photos.map(async p => ({ p, url: await photoUrl(p.id) })));
  // Weekly check-in banner: the last finished week has weigh-ins and hasn't been opened on this device.
  const rw = lastReviewWeek();
  const showReview = date === todayStr() && (await db.kvGet('reviewSeen')) !== rw && weights.some(w => w.date >= rw && w.date <= addDays(rw, 6));

  const isToday = date === todayStr();
  const water = daily?.water || 0, steps = daily?.steps || 0;
  const waterT = profile.waterTarget || 8, stepsT = profile.stepsTarget || 8000;
  const h = new Date().getHours();
  const hello = !isToday ? (dayN > 0 ? `Day ${dayN}` : 'Looking back') : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const title = isToday ? parseDate(date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' }) : fmtDay(date);

  // Sparkline: last 30 days of trend weight.
  const sp = trend.filter(r => r.date > addDays(date, -30) && r.date <= date);
  let spark = '';
  if (sp.length >= 2) {
    const vs = sp.map(r => r.trend), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
    spark = `<svg class="spark" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true"><polyline points="${sp.map((r, i) => `${(i / (sp.length - 1) * 100).toFixed(1)},${(4 + (1 - (r.trend - lo) / span) * 28).toFixed(1)}`).join(' ')}"/></svg>`;
  }
  // Week strip: last 7 days, filled where you weighed in.
  const wset = new Set(weights.map(w => w.date));
  const week = [...Array(7)].map((_, i) => addDays(date, i - 6));
  const photosLocked = await isLocked();
  const mainPhoto = photoThumbs.find(x => x.p.pose === 'front') || photoThumbs[0];
  const w0 = workouts[0];

  el.innerHTML = `
    <div class="page-head">
      <div style="min-width:0"><div class="hello">${esc(hello)}</div><h1>${esc(title)}</h1></div>
      <div class="row" style="gap:2px;flex:none">
        <button class="pill" id="t-sync" hidden><span class="sync-dot"></span><span></span></button>
        ${dateNav(date, 'today', { compact: true })}
        <a class="btn icon round ghost hide-desk" href="#/settings" aria-label="Settings">${icon('settings')}</a>
      </div>
    </div>

    ${!profile.heightCm || !profile.goalWeight ? `
      <a class="card tap ink tile-link" href="#/settings" style="margin-bottom:12px">
        <div class="grow"><h3>Set up your profile</h3><p class="small" style="opacity:.7">Height, goal weight and calorie target. It takes a minute.</p></div>${icon('right')}
      </a>` : ''}

    <div class="bento">
      <a class="card tap hero-tile span2" href="#/food/${date}" style="color:inherit;text-decoration:none">
        <div class="orb" style="width:170px;height:170px;right:-40px;top:-50px;opacity:.75"></div>
        <div class="row between"><span class="eyebrow">${left >= 0 ? 'Calories left' : 'Over target'}</span>${dayN > 0 ? `<span class="pill accent">Day ${dayN}</span>` : ''}</div>
        <div class="hero ${left < 0 ? 'bad' : ''}" style="margin-top:14px" data-count="${Math.abs(Math.round(left))}">${fmt(Math.abs(left))}</div>
        <div class="small muted" style="margin-top:6px">of ${fmt(kcalT)} kcal · ${fmt(tot.kcal)} eaten</div>
        <div class="macros">
          ${macro('Protein', tot.protein, profile.proteinTarget, 'var(--protein)')}
          ${macro('Carbs', tot.carbs, profile.carbsTarget, 'var(--carbs)')}
          ${macro('Fat', tot.fat, profile.fatTarget, 'var(--fat)')}
        </div>
      </a>

      <button class="card tap" id="t-weigh" style="text-align:left;font:inherit;color:inherit;cursor:pointer">
        <div class="row between"><span class="eyebrow">Weight</span>${icon(wToday ? 'edit' : 'plus', 'ic-sm')}</div>
        <div class="mid" style="margin-top:12px">${tNow ? `<span data-count="${tNow}" data-dp="1">${fmt(tNow, 1)}</span><span class="unit">kg</span>` : '–'}</div>
        ${spark}
        <div style="margin-top:10px">${rate != null ? `<span class="pill ${rate < -0.02 ? 'good' : rate > 0.1 ? 'bad' : ''}">${rate < 0 ? '↓' : rate > 0 ? '↑' : ''} ${fmt(Math.abs(rate), 2)} kg/wk</span>` : `<span class="small muted">${wToday ? `Scale: ${fmt(wToday.kg, 1)} kg` : 'Tap to weigh in'}</span>`}</div>
        ${goalLine ? `<div class="tiny muted" style="margin-top:8px">${esc(goalLine)}</div>` : ''}
      </button>

      <div class="card">
        <span class="eyebrow">Streak</span>
        <div class="mid" style="margin-top:12px"><span data-count="${streak}">${streak}</span><span class="unit">day${streak === 1 ? '' : 's'}</span></div>
        <div class="small" style="opacity:.72">${streak ? 'weighed in daily' : 'weigh in to start one'}</div>
        <div class="week-strip">${week.map(d => `<b class="${wset.has(d) ? 'on' : ''}">${parseDate(d).toLocaleDateString('en-IN', { weekday: 'narrow' })}</b>`).join('')}</div>
      </div>

      <div class="card mist" id="t-water">
        <div class="row between"><span class="eyebrow">Water</span><span class="tiny" style="opacity:.7">${water * 250 >= 1000 ? fmt(water * 0.25, 2) + ' L' : fmt(water * 250) + ' ml'}</span></div>
        <div class="mid" style="margin-top:12px">${water}<span class="unit">/ ${waterT} glasses</span></div>
        <div class="drops" aria-hidden="true">${[...Array(Math.max(waterT, water))].map((_, i) => `<i class="${i < water ? 'on' : ''}"></i>`).join('')}</div>
        <div class="row" style="gap:8px;margin-top:12px">
          <button class="btn sm icon round" data-water="-1" aria-label="Remove a glass" style="background:transparent;box-shadow:inset 0 0 0 1px currentColor;color:inherit">−</button>
          <button class="btn sm grow" data-water="1" style="background:var(--mist-text);color:var(--mist);box-shadow:none">${icon('plus', 'ic-sm')} Glass</button>
        </div>
      </div>

      <button class="card tap" id="t-steps" style="text-align:left;font:inherit;color:inherit;cursor:pointer">
        <div class="row between"><span class="eyebrow">Steps</span>${icon(steps ? 'edit' : 'plus', 'ic-sm')}</div>
        <div class="mid" style="margin-top:12px">${steps ? fmt(steps) : '–'}<span class="unit">/ ${fmt(stepsT)}</span></div>
        <div class="bar" style="margin-top:14px"><i style="width:${Math.min(100, steps / stepsT * 100)}%"></i></div>
        <div class="small muted" style="margin-top:10px">${steps >= stepsT ? 'Goal done' : steps ? `${fmt(stepsT - steps)} to go` : 'Copy from your phone\'s step counter'}</div>
      </button>

      <a class="card tap ${w0 ? 'ember' : ''}" href="${w0 ? `#/train/${w0.id}` : `#/train/new?date=${date}`}" style="color:${w0 ? '#fff' : 'inherit'};text-decoration:none">
        <div class="row between"><span class="eyebrow">Workout</span>${icon(w0 ? 'right' : 'plus', 'ic-sm')}</div>
        <div class="mid" style="margin-top:12px">${esc(w0 ? (w0.title || 'Workout') : 'Rest day?')}</div>
        <div class="small ${w0 ? '' : 'muted'}" style="margin-top:6px;${w0 ? 'opacity:.85' : ''}">${esc(w0 ? (w0.durationMin ? w0.durationMin + ' min · ' : '') + summarizeWorkout(w0) : 'Tap to log a session')}${workouts.length > 1 ? ` · +${workouts.length - 1} more` : ''}</div>
      </a>

      <a class="card tap photo-tile" href="${mainPhoto ? `#/photos/${mainPhoto.p.id}` : `#/photos/camera?date=${date}`}">
        ${photosLocked && mainPhoto ? `<div class="empty-photo">${icon('photo')}<span>Photo taken · locked</span></div>` : mainPhoto?.url ? `<img src="${mainPhoto.url}" alt="${esc(mainPhoto.p.pose)} photo">` : `<div class="empty-photo">${icon('camera')}<span>Take today's photo</span></div>`}
        ${mainPhoto && !photosLocked ? `<span class="pill">${photos.length} photo${photos.length > 1 ? 's' : ''} · done</span>` : ''}
      </a>

      ${isToday && left > 0 ? `<a class="card tap tile-link span2" href="#/food/${date}?ideas=1">
        <div class="icon-chip">${icon('star')}</div>
        <div class="grow"><div style="font-weight:600">What can I eat?</div><div class="small muted">Ideas that fit your ${fmt(left)} kcal left</div></div>${icon('right', 'ic-sm')}
      </a>` : ''}

      ${showReview ? `<a class="card tap tile-link span2" href="#/review/${rw}">
        <div class="icon-chip">${icon('chart')}</div>
        <div class="grow"><div style="font-weight:600">Your weekly check-in is ready</div><div class="small muted">How last week went, with tips and a target check</div></div>${icon('right', 'ic-sm')}
      </a>` : ''}

      <div class="card tile-link span2">
        <div class="icon-chip" style="background:var(--mist);color:var(--mist-text)">${icon('tape')}</div>
        <div class="grow"><div style="font-weight:600">Measurements</div>
          <div class="small ${measDue && lastMeas ? 'warn' : 'muted'}">${lastMeas ? `${esc(fmtDay(lastMeas.date))}${lastMeas.waist ? ` · waist ${fmt(lastMeas.waist, 1)} cm` : ''}${(lastMeas.bfManual ?? lastMeas.bfNavy) ? ` · ${fmt(lastMeas.bfManual ?? lastMeas.bfNavy, 1)}% fat` : ''}${measDue ? ' · due' : ''}` : 'Weekly tape check: waist, neck, hips'}</div></div>
        <button class="btn sm" id="t-meas">${lastMeas && lastMeas.date === date ? 'Edit' : 'Measure'}</button>
      </div>
    </div>`;

  el.querySelector('#t-weigh').onclick = () => weightSheet(date, rerender);
  el.querySelector('#t-meas').onclick = () => measureSheet(date, rerender);
  el.querySelectorAll('[data-water]').forEach(b => b.onclick = async () => {
    const d = (await db.get('d-' + date)) || { id: 'd-' + date, type: 'daily', date };
    d.water = Math.max(0, (d.water || 0) + +b.dataset.water);
    await db.put(d); rerender();
  });
  el.querySelector('#t-steps').onclick = () => stepsSheet(date, rerender);
  if (!countedOnce) {
    countedOnce = true;
    const sp = document.getElementById('splash');
    if (sp && !sp.classList.contains('done')) window.addEventListener('splashdone', () => countUp(el), { once: true });
    else countUp(el);
  }

  // Sync status chip: shows when Drive is connected; tap to sync (re-signs in if the hour-long token expired).
  if (unsubSync) unsubSync();
  const chip = el.querySelector('#t-sync');
  unsubSync = sync.onStatus(s => {
    if (!chip.isConnected) return;
    chip.hidden = s.state === 'off';
    chip.querySelector('.sync-dot').className = 'sync-dot ' + ({ ok: 'ok', busy: 'busy', err: 'err' }[s.state] || '');
    chip.querySelector('span:last-child').textContent = s.state === 'busy' ? 'Syncing…' : s.state === 'auth' ? 'Tap to sync' : s.state === 'err' ? 'Sync failed' : s.last ? 'Synced ' + ago(s.last) : 'Sync';
  });
  chip.onclick = () => sync.syncNow().catch(e => { import('../util.js').then(u => u.toast(e.message, 3500)); });
}

export function summarizeWorkout(w) {
  const ex = (w.exercises || []).filter(e => e.name);
  if (!ex.length) return w.notes ? w.notes.slice(0, 80) : 'No exercises yet';
  return ex.map(e => {
    const sets = (e.sets || []).filter(s => s.reps || s.kg);
    if (!sets.length) return e.name;
    const top = sets.reduce((a, s) => ((s.kg || 0) > (a.kg || 0) ? s : a), sets[0]);
    return `${e.name} ${sets.length}×${top.reps || '?'}${top.kg ? ` @${fmt(top.kg, top.kg % 1 ? 1 : 0)}` : ''}`;
  }).join(' · ');
}

function loggingStreak(weights, date) {
  const set = new Set(weights.map(w => w.date));
  let d = set.has(date) ? date : addDays(date, -1), n = 0;
  while (set.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

function stepsSheet(date, onSave) {
  return sheet({
    title: `Steps · ${fmtDay(date)}`,
    async render(body, close) {
      const d = (await db.get('d-' + date)) || { id: 'd-' + date, type: 'daily', date };
      body.innerHTML = `<p class="muted small" style="margin-bottom:12px">Copy today's count from your phone's step counter (Google Fit, Samsung Health or your watch).</p>
        <input class="big-input" id="st-n" type="number" inputmode="numeric" min="0" max="100000" value="${d.steps ?? ''}" placeholder="8000">
        <button class="btn primary block" id="st-save" style="margin-top:12px">Save</button>`;
      const inp = body.querySelector('#st-n');
      setTimeout(() => inp.focus(), 50);
      const save = async () => {
        const n = Math.round(num(inp.value) ?? -1);
        if (n < 0 || n > 100000) { toast('Enter a number of steps'); return; }
        await db.put({ ...d, steps: n }); toast('Steps saved'); close(true); onSave();
      };
      body.querySelector('#st-save').onclick = save;
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    },
  });
}
