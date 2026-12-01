// Weekly check-in: an automatic report for one Monday–Sunday week, with coaching tips,
// a suggested calorie target from your real maintenance, photo vs last week, and a weekly note.
import * as db from '../db.js';
import { $, esc, fmt, signed, fmtDate, today as todayStr, addDays, icon, toast, debounce } from '../util.js';
import { weightTrend, trendAt, adaptiveTdee, e1rm, weekKey, targetForRate, bestLiftsBefore } from '../calc.js';
import { photoUrl } from './photos.js';
import * as AI from '../ai.js';
import { isLocked, requireUnlock } from '../lock.js';
import { shareSheet } from './share.js';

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
  const [profile, weights, foods, workouts, meas, photos, note, dailies] = await Promise.all([
    db.getProfile(), db.list('weight'), db.list('food', addDays(start, -28), end), db.list('workout'),
    db.list('meas'), db.list('photo', prevStart, end), db.get('wn-' + start), db.list('daily', start, end),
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

  const stepDays = dailies.filter(d => d.steps > 0), waterDays = dailies.filter(d => d.water > 0);
  const avgSteps = stepDays.length ? stepDays.reduce((a, d) => a + d.steps, 0) / stepDays.length : null;
  const avgWater = waterDays.length ? waterDays.reduce((a, d) => a + d.water, 0) / waterDays.length : null;
  const mThis = meas.filter(m => m.date >= start && m.date <= end).pop();
  const mPrev = mThis ? meas.filter(m => m.date < start).pop() : null;
  const bf = m => (m ? m.bfManual ?? m.bfNavy ?? null : null);

  const tdee = adaptiveTdee(trend, kcalBy, end);
  const suggested = tdee.value ? targetForRate(tdee.value, goalRate) : null;

  const photoOf = (from, to) => photos.filter(p => p.pose === 'front' && p.date >= from && p.date <= to).pop()
    || photos.filter(p => p.date >= from && p.date <= to).pop();
  const pNow = photoOf(start, end), pPrev = pNow ? photos.filter(p => p.pose === pNow.pose && p.date >= prevStart && p.date < start).pop() : null;
  const photosLocked = await isLocked();
  const [uNow, uPrev] = photosLocked ? [null, null] : await Promise.all([pNow ? photoUrl(pNow.id) : null, pPrev ? photoUrl(pPrev.id) : null]);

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
  if (avgSteps && avgSteps < (profile.stepsTarget || 8000) * 0.7) tips.push(`Steps averaged ${fmt(Math.round(avgSteps / 100) * 100)} a day. A 20-minute walk after one meal adds about 2,500 and helps fat loss without eating less.`);
  if (!wk.length) tips.push('No workouts logged. Strength training while cutting is what keeps the weight you lose coming from fat, not muscle.');
  if (prs.length) tips.push(`New best on ${prs.map(p => p.name).join(', ')}. Strength going up during a cut is a great sign.`);
  if (!tips.length) tips.push('Solid week: consistent logging, on pace. Keep doing exactly this.');

  const stat = (label, v, sub = '', cls = '') => `<div class="stat"><div class="label">${label}</div><div class="v ${cls}">${v}</div>${sub ? `<div class="tiny muted">${sub}</div>` : ''}</div>`;
  const isCurrent = start === weekKey(todayStr());

  el.innerHTML = `
    <div class="page-head">
      <div><h1>Weekly check-in</h1><div class="sub">${esc(fmtDate(start))} – ${esc(fmtDate(end, { day: 'numeric', month: 'short', year: 'numeric' }))}${isCurrent ? ' · in progress' : ''}</div></div>
      <div class="date-nav">
        <button class="btn sm" id="rv-share">Share</button>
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
        <section class="card" id="rv-ai"></section>
        <section class="card">
          <div class="card-head"><h2>${icon('dumbbell')} Training</h2></div>
          <div class="grid2">${stat('Workouts', wk.length)}${stat('Sets logged', sets)}
            ${avgSteps ? stat('Avg steps', fmt(Math.round(avgSteps / 100) * 100), `${stepDays.length} day${stepDays.length > 1 ? 's' : ''} logged`) : ''}
            ${avgWater ? stat('Avg water', fmt(avgWater, 1) + ' glasses', `${fmt(avgWater * 0.25, 1)} L a day`) : ''}</div>
          ${prs.length ? `<div class="list" style="margin-top:8px">${prs.map(p => `<div class="list-item"><span class="pill good">Best</span><div class="grow">${esc(p.name)}</div><span class="num small">${fmt(p.best, 1)} kg <span class="good">${signed(p.gain, 1)}</span></span></div>`).join('')}</div>` : ''}
        </section>
        ${mThis ? `<section class="card"><div class="card-head"><h2>${icon('tape')} Measurements</h2></div>
          <div class="grid2">
            ${stat('Waist', mThis.waist ? fmt(mThis.waist, 1) + ' cm' : '–', mPrev?.waist && mThis.waist ? signed(mThis.waist - mPrev.waist, 1) + ' cm vs last time' : '')}
            ${stat('Body fat', bf(mThis) != null ? fmt(bf(mThis), 1) + '%' : '–', bf(mPrev) != null && bf(mThis) != null ? signed(bf(mThis) - bf(mPrev), 1) + ' vs last time' : '')}
          </div></section>` : ''}
        <section class="card">
          <div class="card-head"><h2>${icon('camera')} This week vs last week</h2></div>
          ${photosLocked && pNow ? `<div class="row between"><span class="small muted">Photos are locked.</span><button class="btn sm" id="rv-unlock">Unlock</button></div>` : uNow ? `<div class="side-by-side">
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

  $('#rv-share', el).onclick = () => shareSheet({ mode: 'week', weekStart: start });
  const ul = $('#rv-unlock', el);
  if (ul) ul.onclick = async () => { if (await requireUnlock()) reviewView(el, { arg: start }); };
  const apply = $('#rv-apply', el);
  if (apply) apply.onclick = async () => {
    await db.saveProfile({ ...profile, kcalTarget: suggested });
    toast(`Calorie target set to ${fmt(suggested)} kcal`);
    reviewView(el, { arg: start });
  };
  // One record per week holds both your note and the AI coach's reply.
  const noteRec = { id: 'wn-' + start, type: 'wnote', date: start, text: note?.text || '', ai: note?.ai || '', aiAt: note?.aiAt || null };
  const saveNote = debounce(() => db.put(noteRec), 500);
  $('#rv-note', el).oninput = e => { noteRec.text = e.target.value; saveNote(); };

  // ---- AI coach ----
  const aiSet = await AI.getAiSettings();
  const copyMode = aiSet.provider === 'copy';
  const summary = () => weekSummary({ profile, start, end, days, kcalBy, proBy, kcalT, proT, tEnd, tStart, change, weighIns, trend, wk, prs, mThis, mPrev, bf, tdee, suggested, goalRate, foods, workouts, avgSteps, avgWater, noteText: noteRec.text });
  const box = $('#rv-ai', el);
  const drawAi = (msg = '', cls = 'muted') => {
    box.innerHTML = `<div class="card-head"><h2>${icon('star')} AI coach</h2>${noteRec.ai ? `<span class="tiny faint">${noteRec.aiAt ? esc(fmtDate(new Date(noteRec.aiAt).toISOString().slice(0, 10))) : ''}</span>` : ''}</div>
      ${noteRec.ai ? `<div class="small">${AI.renderAiText(noteRec.ai, esc)}</div><div class="divider"></div>` : `<p class="small muted" style="margin-bottom:10px">A personal review of this week from an AI coach, based on your numbers and your note.</p>`}
      ${copyMode ? `
        <ol class="small" style="padding-left:18px;margin:0;line-height:1.7">
          <li><button class="btn sm" id="ai-copy">${icon('copy', 'ic-sm')} Copy coach prompt</button> <span class="tiny faint">(add your note first)</span></li>
          <li>Paste it into Claude, ChatGPT or Gemini</li>
          <li>Paste the reply here to keep it with this week:</li>
        </ol>
        <textarea id="ai-reply" rows="4" style="margin-top:6px" placeholder="Paste the coach's reply"></textarea>
        <button class="btn block" id="ai-keep" style="margin-top:8px">Save reply</button>
        <p class="tiny faint" style="margin-top:6px">Copy-and-paste mode. Set up one-tap coaching in Settings → AI assistant.</p>`
      : `<button class="btn ${noteRec.ai ? '' : 'primary'} block" id="ai-go">${noteRec.ai ? 'Ask again' : 'Get AI coaching'}</button>`}
      <p class="small ${cls}" id="ai-msg" style="margin-top:6px">${esc(msg)}</p>`;
    const go = $('#ai-go', box);
    if (go) go.onclick = async () => {
      go.disabled = true; go.textContent = 'Thinking… (10–40 s)';
      try {
        noteRec.ai = await AI.coachWeek(summary()); noteRec.aiAt = Date.now();
        await db.put(noteRec); drawAi();
      } catch (e) { drawAi(e.message, 'err'); }
    };
    const cp = $('#ai-copy', box);
    if (cp) cp.onclick = async () => {
      const text = AI.coachCopyPrompt(summary());
      try { await navigator.clipboard.writeText(text); toast('Coach prompt copied. Paste it into your AI app.'); }
      catch { $('#ai-reply', box).value = text; toast("Couldn't copy automatically. The prompt is in the box: copy it from there, then replace it with the reply."); }
    };
    const keep = $('#ai-keep', box);
    if (keep) keep.onclick = async () => {
      const v = $('#ai-reply', box).value.trim();
      if (!v) { drawAi('Paste the reply first.', 'err'); return; }
      if (v.startsWith('You are a supportive')) { drawAi("That's the prompt, not the reply. Paste the AI's answer instead.", 'err'); return; }
      noteRec.ai = v.slice(0, 6000); noteRec.aiAt = Date.now(); await db.put(noteRec); drawAi('Saved.', 'good');
    };
  };
  drawAi();
}

/** Plain-text summary of the week for the AI coach. No names, photos or anything identifying. */
function weekSummary(d) {
  const p = d.profile;
  const age = p.birthYear ? new Date().getFullYear() - p.birthYear : null;
  const lines = [];
  lines.push(`WEEK: ${d.start} to ${d.end}`);
  lines.push(`PROFILE: ${p.sex || 'unknown sex'}${age ? `, age ${age}` : ''}${p.heightCm ? `, height ${p.heightCm} cm` : ''}${p.goalWeight ? `, goal weight ${p.goalWeight} kg` : ''}, goal pace ${d.goalRate} kg/week.`);
  lines.push(`TARGETS: ${d.kcalT} kcal/day${d.proT ? `, protein ${d.proT} g/day` : ''}.`);
  lines.push(`WEIGHT: trend ${d.tStart ? d.tStart.toFixed(1) : '?'} → ${d.tEnd ? d.tEnd.toFixed(1) : '?'} kg (${d.change != null ? (d.change > 0 ? '+' : '') + d.change.toFixed(2) + ' kg' : 'not enough data'}), ${d.weighIns}/7 weigh-ins. (Trend = smoothed average of daily scale weight.)`);
  const prevWeeks = [1, 2, 3, 4].map(i => {
    const s = addDays(d.start, -7 * i), e = addDays(s, 6);
    const a = trendAt(d.trend, addDays(s, -1)), b = trendAt(d.trend, e);
    return a != null && b != null ? `${s}: ${(b - a > 0 ? '+' : '') + (b - a).toFixed(2)} kg` : null;
  }).filter(Boolean);
  if (prevWeeks.length) lines.push(`PREVIOUS WEEKS (trend change): ${prevWeeks.join('; ')}.`);
  lines.push('FOOD BY DAY:');
  for (const day of d.days) {
    const k = d.kcalBy[day];
    lines.push(`- ${day}: ${k > 300 ? `${Math.round(k)} kcal, ${Math.round(d.proBy[day] || 0)} g protein` : 'not logged'}`);
  }
  const weekFoods = d.foods.filter(f => f.date >= d.start && f.date <= d.end);
  const freq = {};
  for (const f of weekFoods) freq[f.name] = (freq[f.name] || 0) + 1;
  const top = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n, c]) => `${n}${c > 1 ? ` ×${c}` : ''}`);
  if (top.length) lines.push(`COMMON FOODS: ${top.join(', ')}.`);
  if (d.tdee.value) lines.push(`ESTIMATED MAINTENANCE (from 3 weeks of logs and weight trend): ${Math.round(d.tdee.value)} kcal/day.${d.suggested ? ` Target for goal pace would be ${d.suggested} kcal.` : ''}`);
  if (d.avgSteps) lines.push(`STEPS: about ${Math.round(d.avgSteps)} a day on logged days (target ${d.profile.stepsTarget || 8000}).`);
  if (d.avgWater) lines.push(`WATER: about ${d.avgWater.toFixed(1)} glasses (250 ml) a day on logged days.`);
  lines.push(`TRAINING: ${d.wk.length} workout${d.wk.length === 1 ? '' : 's'}.`);
  for (const w of d.wk) {
    const ex = (w.exercises || []).filter(e => e.name).map(e => {
      const sets = (e.sets || []).filter(s => s.reps || s.kg || s.min);
      return `${e.name} ${sets.map(s => s.min ? `${s.min} min${s.km ? ` ${s.km} km` : ''}` : `${s.kg ? s.kg + 'kg×' : ''}${s.reps || '?'}`).join(', ')}`;
    });
    lines.push(`- ${w.date} ${w.title || 'Workout'}${w.durationMin ? ` (${w.durationMin} min)` : ''}: ${ex.join('; ') || 'no exercises logged'}${w.notes ? `. Notes: ${w.notes.slice(0, 200)}` : ''}`);
  }
  if (d.prs.length) lines.push(`NEW BESTS (estimated 1-rep max): ${d.prs.map(x => `${x.name} ${x.best.toFixed(1)} kg`).join(', ')}.`);
  if (d.mThis) lines.push(`MEASUREMENTS ${d.mThis.date}: ${['waist', 'neck', 'hips', 'chest', 'arm', 'thigh'].filter(k => d.mThis[k]).map(k => `${k} ${d.mThis[k]} cm${d.mPrev?.[k] ? ` (was ${d.mPrev[k]})` : ''}`).join(', ')}${d.bf(d.mThis) != null ? `, body fat ${d.bf(d.mThis)}%` : ''}.`);
  lines.push(`CLIENT'S NOTE: ${d.noteText?.trim() ? d.noteText.trim().slice(0, 800) : '(none)'}`);
  return lines.join('\n');
}
