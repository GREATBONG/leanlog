// Progress: weight trend, calories, true maintenance, body fat and measurements, strength, weekly summary.
import * as db from '../db.js';
import { $, esc, fmt, signed, fmtDate, today as todayStr, addDays, icon } from '../util.js';
import { weightTrend, trendAt, weeklyRate, adaptiveTdee, e1rm, weekKey, estimateTdee } from '../calc.js';
import { chart } from '../charts.js';
import { MEASURES, measureSheet, weightSheet } from './shared.js';

let range = 90;

export default async function progressView(el) {
  const [profile, weights, foods, meas, workouts] = await Promise.all([
    db.getProfile(), db.list('weight'), db.list('food'), db.list('meas'), db.list('workout'),
  ]);
  const rerender = () => progressView(el);
  const to = todayStr();
  const firstDate = [weights[0]?.date, foods[0]?.date, meas[0]?.date].filter(Boolean).sort()[0] || addDays(to, -30);
  const from = range === 0 ? firstDate : addDays(to, -range);

  const trend = weightTrend(weights);
  const tNow = trendAt(trend, to);
  const tFrom = trendAt(trend, from) ?? trend.find(r => r.date >= from)?.trend;
  const rate = weeklyRate(trend, to);
  const kcalBy = {}, proBy = {};
  for (const f of foods) { kcalBy[f.date] = (kcalBy[f.date] || 0) + (f.kcal || 0); proBy[f.date] = (proBy[f.date] || 0) + (f.protein || 0); }
  const tdee = adaptiveTdee(trend, kcalBy, to);
  const guess = estimateTdee(profile, tNow);
  const kcalT = profile.kcalTarget || 2000;

  const loggedInRange = Object.entries(kcalBy).filter(([d, k]) => d >= from && d <= to && k > 0);
  const avgKcal = loggedInRange.length ? loggedInRange.reduce((a, [, k]) => a + k, 0) / loggedInRange.length : null;
  const proInRange = Object.entries(proBy).filter(([d]) => d >= from && kcalBy[d] > 0);
  const avgPro = proInRange.length ? proInRange.reduce((a, [, p]) => a + p, 0) / proInRange.length : null;

  const lastMeas = meas[meas.length - 1], firstMeas = meas[0];
  const bf = m => m ? (m.bfManual ?? m.bfNavy ?? null) : null;

  // Strength: most-logged exercises, best e1RM at first vs latest session.
  const exMap = new Map();
  for (const w of workouts) for (const e of w.exercises || []) {
    if (!e.name) continue;
    const best = Math.max(0, ...(e.sets || []).map(s => e1rm(s.kg, s.reps) || 0));
    if (!best) continue;
    const k = e.name.toLowerCase();
    const cur = exMap.get(k) || { name: e.name, sessions: [] };
    cur.sessions.push({ date: w.date, best });
    exMap.set(k, cur);
  }
  const lifts = [...exMap.values()].filter(x => x.sessions.length >= 1).sort((a, b) => b.sessions.length - a.sessions.length).slice(0, 6);

  // Weekly summary (last 8 weeks).
  const weeks = [];
  for (let i = 0; i < 8; i++) {
    const start = addDays(weekKey(to), -7 * i), end = addDays(start, 6);
    const tEnd = trendAt(trend, end < to ? end : to), tStart = trendAt(trend, addDays(start, -1));
    const kd = Object.entries(kcalBy).filter(([d, k]) => d >= start && d <= end && k > 0);
    const wo = workouts.filter(w => w.date >= start && w.date <= end).length;
    if (!tEnd && !kd.length && !wo) continue;
    weeks.push({ start, trend: tEnd, change: tEnd && tStart ? tEnd - tStart : null, kcal: kd.length ? kd.reduce((a, [, k]) => a + k, 0) / kd.length : null, days: kd.length, wo });
  }

  el.innerHTML = `
    <div class="page-head"><div><h1>Progress</h1><div class="sub">${weights.length ? `Since ${esc(fmtDate(weights[0].date, { day: 'numeric', month: 'short', year: 'numeric' }))}` : 'Log a few days to see trends'}</div></div>
      <div class="seg" id="rng">${[[30, '30d'], [90, '90d'], [365, '1y'], [0, 'All']].map(([v, l]) => `<button data-r="${v}" class="${v === range ? 'on' : ''}">${l}</button>`).join('')}</div></div>

    <div class="desk-grid">
      <div class="col">
        <section class="card">
          <div class="card-head"><h2>Weight</h2><button class="btn sm" id="p-weigh">${icon('plus', 'ic-sm')} Log</button></div>
          <div class="grid3">
            <div class="stat"><div class="label">Trend now</div><div class="v">${tNow ? fmt(tNow, 1) : '–'}</div></div>
            <div class="stat"><div class="label">Change</div><div class="v ${tNow && tFrom ? (tNow - tFrom < 0 ? 'good' : 'bad') : ''}">${tNow && tFrom ? signed(tNow - tFrom, 1) : '–'}</div></div>
            <div class="stat"><div class="label">Per week</div><div class="v">${rate != null ? signed(rate, 2) : '–'}</div></div>
          </div>
          <div id="ch-w" style="margin-top:12px"></div>
          <p class="tiny faint">Dots are daily scale readings. The line is your trend, which smooths out water and food weight.</p>
        </section>

        <section class="card">
          <div class="card-head"><h2>Calories</h2><span class="small muted">${avgKcal ? `avg ${fmt(avgKcal)} kcal · ${fmt(avgPro)} g protein` : ''}</span></div>
          <div id="ch-k"></div>
          <p class="tiny faint">${loggedInRange.length} day${loggedInRange.length === 1 ? '' : 's'} logged in this range. Dashed line is your ${fmt(kcalT)} kcal target.</p>
        </section>

        <section class="card">
          <div class="card-head"><h2>True maintenance</h2></div>
          ${tdee.value ? `
            <div class="grid2">
              <div class="stat"><div class="label">You burn about</div><div class="v">${fmt(Math.round(tdee.value / 10) * 10)} <span class="small muted">kcal/day</span></div></div>
              <div class="stat"><div class="label">Avg deficit</div><div class="v ${tdee.value - tdee.avgIntake > 0 ? 'good' : 'bad'}">${signed(-(tdee.value - tdee.avgIntake), 0)}</div></div>
            </div>
            <p class="small muted" style="margin-top:8px">Worked out from your last 21 days of food logs and weight trend. A ${fmt(500)} kcal/day deficit ≈ 0.45 kg/week loss.</p>`
          : `<p class="small muted">Needs ${tdee.needed} days of food logs in the last 3 weeks plus regular weigh-ins (you have ${tdee.loggedDays}). Then this shows what you really burn, which is more accurate than any online calculator.</p>
            ${guess ? `<p class="small" style="margin-top:6px">Starting estimate from height, age and weight: <b>${fmt(Math.round(guess / 10) * 10)} kcal/day</b>.</p>` : ''}`}
        </section>
      </div>

      <div class="col">
        <section class="card">
          <div class="card-head"><h2>Body fat and measurements</h2><button class="btn sm" id="p-meas">${icon('tape', 'ic-sm')} Measure</button></div>
          ${meas.length ? `
            <div class="grid2">
              <div class="stat"><div class="label">Body fat</div><div class="v">${bf(lastMeas) != null ? fmt(bf(lastMeas), 1) + '%' : '–'}</div>
                <div class="tiny ${bf(lastMeas) != null && bf(firstMeas) != null && bf(lastMeas) - bf(firstMeas) < 0 ? 'good' : 'muted'}">${bf(lastMeas) != null && bf(firstMeas) != null && meas.length > 1 ? signed(bf(lastMeas) - bf(firstMeas), 1) + ' since start' : lastMeas.bfManual != null ? 'from scale/scan' : 'tape estimate'}</div></div>
              <div class="stat"><div class="label">Waist</div><div class="v">${lastMeas.waist ? fmt(lastMeas.waist, 1) : '–'} <span class="small muted">cm</span></div>
                <div class="tiny ${lastMeas.waist && firstMeas.waist && lastMeas.waist < firstMeas.waist ? 'good' : 'muted'}">${lastMeas.waist && firstMeas.waist && meas.length > 1 ? signed(lastMeas.waist - firstMeas.waist, 1) + ' cm since start' : ''}</div></div>
            </div>
            <div id="ch-bf" style="margin-top:12px"></div>
            <table style="width:100%;font-size:13px;margin-top:8px;border-collapse:collapse">
              <tr class="muted"><td></td><td style="text-align:right">Start</td><td style="text-align:right">Latest</td><td style="text-align:right">Change</td></tr>
              ${MEASURES.map(([k, l]) => {
                const a = meas.find(m => m[k] != null)?.[k], b = [...meas].reverse().find(m => m[k] != null)?.[k];
                if (a == null && b == null) return '';
                return `<tr style="border-top:1px solid var(--border)"><td style="padding:6px 0">${l}</td><td class="num" style="text-align:right">${fmt(a, 1)}</td><td class="num" style="text-align:right">${fmt(b, 1)}</td>
                  <td class="num ${b - a < 0 ? 'good' : b - a > 0 ? 'muted' : ''}" style="text-align:right">${a != null && b != null && meas.length > 1 ? signed(b - a, 1) : ''}</td></tr>`;
              }).join('')}
            </table>
            <p class="tiny faint" style="margin-top:6px">Last measured ${esc(fmtDate(lastMeas.date))}.</p>`
          : `<p class="small muted">Measure once a week with a tape: waist, neck and hips give a body-fat estimate. Losing waist while the scale is stuck usually means you're losing fat.</p>`}
        </section>

        <section class="card">
          <div class="card-head"><h2>Strength</h2><span class="tiny faint">Estimated 1-rep max</span></div>
          ${lifts.length ? `<div class="list">${lifts.map(l => {
            const first = l.sessions[0].best, last = l.sessions[l.sessions.length - 1].best, best = Math.max(...l.sessions.map(s => s.best));
            return `<div class="list-item"><div class="grow"><div class="t">${esc(l.name)}</div><div class="s">${l.sessions.length} session${l.sessions.length > 1 ? 's' : ''} · best ${fmt(best, 1)} kg</div></div>
              <div style="text-align:right"><div class="num" style="font-weight:600">${fmt(last, 1)} kg</div>
              <div class="tiny ${last - first >= 0 ? 'good' : 'bad'}">${l.sessions.length > 1 ? signed(last - first, 1) : ''}</div></div></div>`;
          }).join('')}</div>
          <p class="tiny faint" style="margin-top:6px">Holding or gaining strength while cutting means you're keeping muscle.</p>`
          : `<p class="small muted">Log weights and reps in Train to see this.</p>`}
        </section>

        <section class="card">
          <div class="card-head"><h2>Weekly summary</h2></div>
          ${weeks.length ? `<table style="width:100%;font-size:13px;border-collapse:collapse">
            <tr class="muted"><td>Week of</td><td style="text-align:right">Trend</td><td style="text-align:right">Change</td><td style="text-align:right">Avg kcal</td><td style="text-align:right">Workouts</td></tr>
            ${weeks.map(w => `<tr style="border-top:1px solid var(--border)"><td style="padding:6px 0">${esc(fmtDate(w.start))}</td>
              <td class="num" style="text-align:right">${fmt(w.trend, 1)}</td>
              <td class="num ${w.change < 0 ? 'good' : w.change > 0 ? 'bad' : ''}" style="text-align:right">${w.change != null ? signed(w.change, 2) : '–'}</td>
              <td class="num" style="text-align:right">${w.kcal ? fmt(w.kcal) : '–'}${w.days && w.days < 5 ? `<span class="faint">*</span>` : ''}</td>
              <td class="num" style="text-align:right">${w.wo}</td></tr>`).join('')}
          </table><p class="tiny faint" style="margin-top:6px">* fewer than 5 days logged that week.</p>` : `<p class="small muted">Shows up after your first week.</p>`}
        </section>
      </div>
    </div>`;

  // Charts
  const wBy = Object.fromEntries(trend.map(r => [r.date, r]));
  chart($('#ch-w', el), {
    from, to, height: 200, label: 'Weight trend', yMinSpan: 2,
    series: [{ kind: 'dots', pts: weights.map(w => ({ date: w.date, v: w.kg })) }, { kind: 'line', cls: 'trend', pts: trend.map(r => ({ date: r.date, v: r.trend })) }],
    hlines: profile.goalWeight ? [{ v: profile.goalWeight, cls: 'goal', inRange: false }] : [],
    tip: d => { const r = wBy[d]; const t = trendAt(trend, d); return r ? `${fmtDate(d)} · scale ${fmt(r.kg, 1)} kg · trend ${fmt(r.trend, 1)} kg` : t ? `${fmtDate(d)} · trend ${fmt(t, 1)} kg` : fmtDate(d); },
  });
  chart($('#ch-k', el), {
    from, to, height: 160, zero: true, label: 'Daily calories',
    series: [{ kind: 'bars', pts: Object.entries(kcalBy).map(([date, v]) => ({ date, v, over: v > kcalT * 1.05 })) }],
    hlines: [{ v: kcalT, cls: 'target' }],
    tip: d => kcalBy[d] ? `${fmtDate(d)} · ${fmt(kcalBy[d])} kcal · ${fmt(proBy[d])} g protein` : `${fmtDate(d)} · not logged`,
  });
  const bfEl = $('#ch-bf', el);
  if (bfEl) {
    const bfPts = meas.filter(m => bf(m) != null).map(m => ({ date: m.date, v: bf(m) }));
    const waistPts = meas.filter(m => m.waist).map(m => ({ date: m.date, v: m.waist }));
    if (bfPts.length >= 2) chart(bfEl, { from: range === 0 ? bfPts[0].date : from, to, height: 140, label: 'Body fat', series: [{ kind: 'line', cls: 'trend', pts: bfPts }, { kind: 'dots', pts: bfPts }], tip: d => { const m = meas.find(x => x.date === d); return m && bf(m) != null ? `${fmtDate(d)} · ${fmt(bf(m), 1)}% body fat` : fmtDate(d); } });
    else if (waistPts.length >= 2) chart(bfEl, { from: range === 0 ? waistPts[0].date : from, to, height: 140, label: 'Waist', series: [{ kind: 'line', cls: 'trend', pts: waistPts }, { kind: 'dots', pts: waistPts }], tip: d => { const m = meas.find(x => x.date === d); return m?.waist ? `${fmtDate(d)} · waist ${fmt(m.waist, 1)} cm` : fmtDate(d); } });
  }

  $('#rng', el).onclick = e => { const b = e.target.closest('[data-r]'); if (b) { range = +b.dataset.r; rerender(); } };
  $('#p-weigh', el).onclick = () => weightSheet(to, rerender);
  $('#p-meas', el).onclick = () => measureSheet(to, rerender);
}
