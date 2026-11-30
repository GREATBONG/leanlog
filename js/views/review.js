// Weekly check-in: an automatic report for one Monday–Sunday week, with coaching tips,
// a suggested calorie target from your real maintenance, photo vs last week, and a weekly note.
import * as db from '../db.js';
import { $, esc, fmt, signed, fmtDate, today as todayStr, addDays, icon, toast, debounce } from '../util.js';
import { weightTrend, trendAt, adaptiveTdee, e1rm, weekKey, targetForRate, bestLiftsBefore } from '../calc.js';
import { photoUrl } from './photos.js';

/** Monday of the most recent fully finished week (or the current week from Sunday on). */
export function lastReviewWeek() {
  const t = todayStr();
  const thisWeek = weekKey(t);
  return addDays(t, 0) === addDays(thisWeek, 6) ? thisWeek : addDays(thisWeek, -7);
}

export default async function reviewView(el, { arg }) {
  const start = arg && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? weekKey(arg) : lastReviewWeek();
  const end = addDays(start, 6);
  const prevStart = addDays(start, -7);
  const [profile, weights, foods, workouts, meas, photos, note] = await Promise.all([
    db.getProfile(), db.list('weight'), db.list('food', addDays(start, -28), end), db.list('workout'),
    db.list('meas'), db.list('photo', prevStart, end), db.get('wn-' + start),
  ]);
  await db.kvSet('reviewSeen', start);

  const trend = weightTrend(weights);
  const tEnd = trendAt(trend, end), tStart = trendAt(trend, addDays(start, -1));
  const change = tEnd != null && tStart != null ? tEnd - tStart : null;
  const goalRate = profile.goalRate || 0.5;
  const pctBw = change != null && tEnd ? (-change / tEnd) * 100 : null;

  const kcalBy = {}, proBy = {};
  for (const f of foods) { kcalBy[f.date] = (kcalBy[f.date] || 0) + (f.kcal || 0); proBy[f.date] = (proBy[f.date] || 0) + (f.protein || 0); }
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const logged = days.filter(d => kcalBy[d] > 300);
  const avgKcal = logged.length ? logged.reduce((a, d) => a + kcalBy[d], 0) / logged.length : null;
  const avgPro = logged.length ? logged.reduce((a, d) => a + proBy[d], 0) / logged.length : null;
  const kcalT = profile.kcalTarget || 2000, proT = profile.proteinTarget;
  const onTarget = logged.filter(d => Math.abs(kcalBy[d] - kcalT) <= kcalT * 0.1).length;
  const proHit = proT ? logged.filter(d => proBy[d] >= proT * 0.9).length : null;
  const weighIns = weights.filter(w => w.date >= start && w.date <= end).length;

  const wk = workouts.filter(w => w.date >= start && w.date <= end);
  const sets = wk.reduce((a, w) => a + (w.exercises || []).reduce((b, e) => b + (e.sets || []).filter(s => s.reps || s.min).length, 0), 0);
  const prevBest = bestLiftsBefore(workouts, start);
  const prs = [];
  for (const w of wk) for (const e of w.exercises || []) {
    const k = (e.name || '').toLowerCase(); if (!k || !prevBest[k]) continue;
    const best = Math.max(0, ...(e.sets || []).map(s => e1rm(s.kg, s.reps) || 0));
    if (best > prevBest[k] + 0.01 && !prs.find(p => p.k === k)) prs.push({ k, name: e.name, best, gain: best - prevBest[k] });
  }

  const mThis = meas.filter(m => m.date >= start && m.date <= end).pop();
  const mPrev = mThis ? meas.filter(m => m.date < start).pop() : null;
  const bf = m => (m ? m.bfManual ?? m.bfNavy ?? null : null);

  const tdee = adaptiveTdee(trend, kcalBy, end);
  const suggested = tdee.value ? targetForRate(tdee.value, goalRate) : null;

  const photoOf = (from, to) => photos.filter(p => p.pose === 'front' && p.date >= from && p.date <= to).pop()
    || photos.filter(p => p.date >= from && p.date <= to).pop();
  const pNow = photoOf(start, end), pPrev = pNow ? photos.filter(p => p.pose === pNow.pose && p.date >= prevStart && p.date < start).pop() : null;
  const [uNow, uPrev] = await Promise.all([pNow ? photoUrl(pNow.id) : null, pPrev ? photoUrl(pPrev.id) : null]);

  // ---- verdict + tips (rule-based) ----
  let verdict = 'Not enough weigh-ins to judge this week.', vcls = '';
  if (change != null) {
    const lost = -change;
    if (lost >= goalRate * 0.75 && pctBw <= 1.2) { verdict = `On track: down ${fmt(lost, 2)} kg against a ${goalRate} kg goal.`; vcls = 'good'; }
    else if (pctBw > 1.2) { verdict = `Down ${fmt(lost, 2)} kg. That's faster than 1% of body weight a week, so you risk losing muscle.`; vcls = 'warn'; }
    else if (lost > 0.05) { verdict = `Down ${fmt(lost, 2)} kg, a bit slower than your ${goalRate} kg goal.`; vcls = 'warn'; }
    else { verdict = `Trend ${change > 0 ? 'up' : 'flat'} (${signed(change, 2)} kg). One week can be noise, so look at next week too.`; vcls = 'bad'; }
  }
  const tips = [];
  if (weighIns < 4) tips.push(`You weighed in ${weighIns} time${weighIns === 1 ? '' : 's'}. Aim for 5 or more: the trend gets much more accurate.`);
  if (logged.length < 5) tips.push(`Food was logged on ${logged.length} of 7 days. Unlogged days are usually the high ones, so log even rough guesses.`);
  if (proT && avgPro != null && avgPro < proT * 0.85) tips.push(`Protein averaged ${fmt(avgPro)} g against ${fmt(proT)} g. Add an easy source: curd, paneer, eggs, dal, soya chunks or whey.`);
  if (pctBw != null && pctBw > 1.2) tips.push(`You're losing fast. Add about 150–200 kcal a day to protect muscle and energy.`);
  if (suggested && Math.abs(suggested - kcalT) >= 100) tips.push(`Your real maintenance is about ${fmt(Math.round(tdee.value / 10) * 10)} kcal. For ${goalRate} kg a week, a target of ${fmt(suggested)} kcal fits better than ${fmt(kcalT)}.`);
  if (!wk.length) tips.push('No workouts logged. Strength training while cutting is what keeps the weight you lose coming from fat, not muscle.');
  if (prs.length) tips.push(`New best on ${prs.map(p => p.name).join(', ')}. Strength going up during a cut is a great sign.`);
  if (!tips.length) tips.push('Solid week: consistent logging, on pace. Keep doing exactly this.');

  const stat = (label, v, sub = '', cls = '') => `<div class="stat"><div class="label">${label}</div><div class="v ${cls}">${v}</div>${sub ? `<div class="tiny muted">${sub}</div>` : ''}</div>`;
  const isCurrent = start === weekKey(todayStr());

  el.innerHTML = `
    <div class="page-head">
      <div><h1>Weekly check-in</h1><div class="sub">${esc(fmtDate(start))} – ${esc(fmtDate(end, { day: 'numeric', month: 'short', year: 'numeric' }))}${isCurrent ? ' · in progress' : ''}</div></div>
      <div class="date-nav">
        <a class="btn ghost icon sm" href="#/review/${addDays(start, -7)}" aria-label="Previous week">${icon('left')}</a>
        ${start < weekKey(todayStr()) ? `<a class="btn ghost icon sm" href="#/review/${addDays(start, 7)}" aria-label="Next week">${icon('right')}</a>` : '<span class="btn ghost icon sm" style="visibility:hidden"></span>'}
      </div>
    </div>
    <div class="desk-grid">
      <div class="col">
        <section class="card">
          <p class="${vcls}" style="font-weight:600;font-size:16px">${esc(verdict)}</p>
          <div class="grid3" style="margin-top:12px">
            ${stat('Trend weight', tEnd ? fmt(tEnd, 1) : '–', 'kg')}
            ${stat('Change', change != null ? signed(change, 2) : '–', 'kg this week', change != null ? (change < 0 ? 'good' : 'bad') : '')}
            ${stat('Weigh-ins', weighIns + '/7')}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><h2>${icon('food')} Eating</h2></div>
          <div class="grid2">
            ${stat('Avg calories', avgKcal ? fmt(avgKcal) : '–', `target ${fmt(kcalT)}`)}
            ${stat('Avg protein', avgPro ? fmt(avgPro) + ' g' : '–', proT ? `target ${fmt(proT)} g` : '')}
            ${stat('Days logged', logged.length + '/7')}
            ${stat('Within 10% of target', logged.length ? `${onTarget}/${logged.length}` : '–', proHit != null && logged.length ? `protein hit ${proHit}/${logged.length} days` : '')}
          </div>
          <div class="row" style="gap:4px;margin-top:12px;align-items:flex-end;height:60px">
            ${days.map(d => { const k = kcalBy[d] || 0; const h = Math.min(100, (k / (kcalT * 1.4)) * 100); return `<div style="flex:1;text-align:center"><div style="height:44px;display:flex;align-items:flex-end"><div style="width:100%;height:${h}%;background:${k > kcalT * 1.1 ? 'var(--bad)' : 'var(--accent)'};border-radius:3px;opacity:${k ? 0.85 : 0.15};min-height:3px"></div></div><div class="tiny faint">${'MTWTFSS'[days.indexOf(d)]}</div></div>`; }).join('')}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><h2>Coach's notes</h2></div>
          <ul style="margin:0;padding-left:18px" class="small">${tips.slice(0, 5).map(t => `<li style="margin-bottom:6px">${esc(t)}</li>`).join('')}</ul>
          ${suggested && Math.abs(suggested - kcalT) >= 50 ? `<button class="btn primary block" id="rv-apply" style="margin-top:10px">Set my target to ${fmt(suggested)} kcal</button>` : ''}
          ${!tdee.value ? `<p class="tiny faint" style="margin-top:6px">A suggested target based on your real maintenance appears after ${tdee.needed} days of food logs in 3 weeks (you have ${tdee.loggedDays}).</p>` : ''}
        </section>
      </div>
      <div class="col">
        <section class="card">
          <div class="card-head"><h2>${icon('dumbbell')} Training</h2></div>
          <div class="grid2">${stat('Workouts', wk.length)}${stat('Sets logged', sets)}</div>
          ${prs.length ? `<div class="list" style="margin-top:8px">${prs.map(p => `<div class="list-item"><span class="pill good">Best</span><div class="grow">${esc(p.name)}</div><span class="num small">${fmt(p.best, 1)} kg <span class="good">${signed(p.gain, 1)}</span></span></div>`).join('')}</div>` : ''}
        </section>
        ${mThis ? `<section class="card"><div class="card-head"><h2>${icon('tape')} Measurements</h2></div>
          <div class="grid2">
            ${stat('Waist', mThis.waist ? fmt(mThis.waist, 1) + ' cm' : '–', mPrev?.waist && mThis.waist ? signed(mThis.waist - mPrev.waist, 1) + ' cm vs last time' : '')}
            ${stat('Body fat', bf(mThis) != null ? fmt(bf(mThis), 1) + '%' : '–', bf(mPrev) != null && bf(mThis) != null ? signed(bf(mThis) - bf(mPrev), 1) + ' vs last time' : '')}
          </div></section>` : ''}
        <section class="card">
          <div class="card-head"><h2>${icon('camera')} This week vs last week</h2></div>
          ${uNow ? `<div class="side-by-side">
            <figure>${uPrev ? `<img src="${uPrev}" alt="Last week">` : `<div class="empty small" style="aspect-ratio:3/4;display:flex;align-items:center;justify-content:center;background:var(--surface-2);border-radius:8px">No photo last week</div>`}<figcaption>${pPrev ? esc(fmtDate(pPrev.date)) : 'Last week'}</figcaption></figure>
            <figure><img src="${uNow}" alt="This week"><figcaption>${esc(fmtDate(pNow.date))}</figcaption></figure></div>`
          : `<p class="small muted">No photo this week. <a href="#/photos/camera">Take one</a>.</p>`}
        </section>
        <section class="card">
          <label class="field"><span>Your note for the week: what worked, what didn't, the plan for next week</span>
            <textarea id="rv-note" rows="4" placeholder="Hit protein most days. Weekend dinner out went over. Next week: prep lunches on Sunday.">${esc(note?.text || '')}</textarea></label>
        </section>
      </div>
    </div>`;

  const apply = $('#rv-apply', el);
  if (apply) apply.onclick = async () => {
    await db.saveProfile({ ...profile, kcalTarget: suggested });
    toast(`Calorie target set to ${fmt(suggested)} kcal`);
    reviewView(el, { arg: start });
  };
  const saveNote = debounce(v => db.put({ id: 'wn-' + start, type: 'wnote', date: start, text: v }), 500);
  $('#rv-note', el).oninput = e => saveNote(e.target.value);
}
