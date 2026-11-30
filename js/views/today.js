// Today: the daily dashboard — weight, food totals, photo, workout, quick actions.
import * as db from '../db.js';
import { esc, fmt, signed, fmtDay, today as todayStr, daysBetween, icon, addDays } from '../util.js';
import { weightTrend, trendAt, weeklyRate, sumNutrients } from '../calc.js';
import { dateNav, weightSheet, measureSheet } from './shared.js';
import { photoUrl } from './photos.js';
import * as sync from '../sync.js';
import { ago } from './settings.js';
import { lastReviewWeek } from './review.js';

let unsubSync = null;

export default async function todayView(el, { arg }) {
  const date = arg && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : todayStr();
  const [profile, weights, foods, workouts, photos, meas] = await Promise.all([
    db.getProfile(), db.list('weight'), db.list('food', date, date), db.list('workout', date, date),
    db.list('photo', date, date), db.list('meas'),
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

  const bar = (v, t) => `<div class="bar ${v > t * 1.02 ? 'over' : ''}"><i style="width:${Math.min(100, t ? (v / t) * 100 : 0)}%"></i></div>`;
  const macro = (label, v, t, color) => `<div class="macro-row"><span class="muted">${label}</span>
    <div class="bar"><i style="width:${t ? Math.min(100, (v / t) * 100) : 0}%;background:${color}"></i></div>
    <span class="num">${fmt(v)}${t ? ` / ${fmt(t)}` : ''} g</span></div>`;

  const photoThumbs = await Promise.all(photos.map(async p => ({ p, url: await photoUrl(p.id) })));
  // Weekly check-in banner: the last finished week has weigh-ins and hasn't been opened on this device.
  const rw = lastReviewWeek();
  const showReview = date === todayStr() && (await db.kvGet('reviewSeen')) !== rw && weights.some(w => w.date >= rw && w.date <= addDays(rw, 6));

  el.innerHTML = `
    <div class="page-head">
      <div><h1>${date === todayStr() ? 'Today' : esc(fmtDay(date))}</h1>
        <div class="sub row wrap" style="gap:6px">${dayN && dayN > 0 ? `Day ${dayN}` : 'Welcome'}${streak > 1 ? ` · ${streak}-day weigh-in streak` : ''}
          <button class="pill" id="t-sync" hidden><span class="sync-dot"></span><span></span></button></div></div>
      ${dateNav(date, 'today')}
    </div>

    ${!profile.heightCm || !profile.goalWeight ? `
      <a class="card tap" href="#/settings" style="display:block;text-decoration:none;color:inherit;margin-bottom:12px;border-color:var(--accent)">
        <div class="row between"><div><h3>Set up your profile</h3><p class="muted small">Height, goal weight and calorie target. It takes a minute.</p></div>${icon('right')}</div>
      </a>` : ''}
    ${showReview ? `
      <a class="card tap" href="#/review/${rw}" style="display:block;text-decoration:none;color:inherit;margin-bottom:12px;background:var(--accent-bg);border-color:transparent">
        <div class="row between" style="color:var(--accent-text)"><div><h3>Your weekly check-in is ready</h3><p class="small">How last week went, with tips and a check on your calorie target.</p></div>${icon('right')}</div>
      </a>` : ''}

    <div class="desk-grid">
      <div class="col">
        <section class="card">
          <div class="card-head"><h2>${icon('scale')} Weight</h2>
            <button class="btn sm ${wToday ? '' : 'primary'}" id="t-weigh">${wToday ? 'Edit' : 'Log weight'}</button></div>
          <div class="row between" style="align-items:flex-end">
            <div><div class="label">Trend weight</div><div class="big">${tNow ? fmt(tNow, 1) : '–'} <span class="mid muted">kg</span></div>
              <div class="small muted" style="margin-top:2px">${wToday ? `Scale today: ${fmt(wToday.kg, 1)} kg` : 'Not weighed yet'}</div></div>
            <div style="text-align:right"><div class="label">Per week</div>
              <div class="mid ${rate == null ? '' : rate < 0 ? 'good' : rate > 0.1 ? 'bad' : ''}">${rate == null ? '–' : signed(rate, 2)}</div></div>
          </div>
          ${goalLine ? `<div class="pill accent" style="margin-top:10px">${esc(goalLine)}</div>` : ''}
        </section>

        <a class="card tap" href="#/food/${date}" style="display:block;text-decoration:none;color:inherit">
          <div class="card-head"><h2>${icon('food')} Food</h2><span class="small ${left < 0 ? 'bad' : 'muted'}">${left >= 0 ? `${fmt(left)} kcal left` : `${fmt(-left)} kcal over`}</span></div>
          <div class="row between"><span class="mid num">${fmt(tot.kcal)} <span class="small muted">/ ${fmt(kcalT)} kcal</span></span></div>
          <div style="margin-top:8px">${bar(tot.kcal, kcalT)}</div>
          ${macro('Protein', tot.protein, profile.proteinTarget, 'var(--protein)')}
          ${macro('Carbs', tot.carbs, profile.carbsTarget, 'var(--carbs)')}
          ${macro('Fat', tot.fat, profile.fatTarget, 'var(--fat)')}
        </a>
      </div>

      <div class="col">
        <section class="card">
          <div class="card-head"><h2>${icon('camera')} Daily photo</h2>
            <a class="btn sm ${photos.length ? '' : 'primary'}" href="#/photos/camera?date=${date}">${photos.length ? 'Add another' : 'Take photo'}</a></div>
          ${photos.length ? `<div class="row wrap">${photoThumbs.map(({ p, url }) =>
            `<a href="#/photos/${p.id}"><img class="thumb" src="${url || ''}" alt="${esc(p.pose)} photo"></a>`).join('')}
            <span class="small muted">${photos.map(p => p.pose).join(', ')}</span></div>`
          : `<p class="small muted">Same spot, same light, same time each day. The camera shows a faint copy of your last photo to line up with.</p>`}
        </section>

        <section class="card">
          <div class="card-head"><h2>${icon('dumbbell')} Workout</h2>
            <a class="btn sm ${workouts.length ? '' : 'primary'}" href="#/train/new?date=${date}">${workouts.length ? 'Add' : 'Start workout'}</a></div>
          ${workouts.length ? `<div class="list">${workouts.map(w => `
            <a class="list-item tap" href="#/train/${w.id}" style="text-decoration:none;color:inherit">
              <div class="grow"><div class="t">${esc(w.title || 'Workout')}</div>
              <div class="s ellipsis">${esc(summarizeWorkout(w))}</div></div>${icon('right', 'ic-sm')}</a>`).join('')}</div>`
          : `<p class="small muted">Rest day? That's fine too. Log a walk or a session when you do one.</p>`}
        </section>

        <section class="card">
          <div class="card-head"><h2>${icon('tape')} Measurements</h2>
            <button class="btn sm" id="t-meas">${lastMeas && lastMeas.date === date ? 'Edit' : 'Measure'}</button></div>
          ${lastMeas ? `<p class="small muted">Last: ${esc(fmtDay(lastMeas.date))}${lastMeas.waist ? ` · waist ${fmt(lastMeas.waist, 1)} cm` : ''}${(lastMeas.bfManual ?? lastMeas.bfNavy) ? ` · body fat ${fmt(lastMeas.bfManual ?? lastMeas.bfNavy, 1)}%` : ''}</p>` : ''}
          ${measDue ? `<p class="small ${lastMeas ? 'warn' : 'muted'}" style="margin-top:4px">${lastMeas ? 'Due this week.' : 'Measure once a week. It often shows fat loss when the scale is stuck.'}</p>` : ''}
        </section>
      </div>
    </div>`;

  el.querySelector('#t-weigh').onclick = () => weightSheet(date, rerender);
  el.querySelector('#t-meas').onclick = () => measureSheet(date, rerender);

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
