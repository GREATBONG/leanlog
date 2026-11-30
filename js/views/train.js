// Workout journal: list of sessions, and an editor with exercises, sets, "last time" hints and notes.
import * as db from '../db.js';
import { $$, esc, fmt, fmtDay, today as todayStr, addDays, icon, uid, num, debounce, toast, confirmSheet } from '../util.js';
import { summarizeWorkout } from './today.js';
import { e1rm } from '../calc.js';

export const CARDIO = ['Walking', 'Running', 'Treadmill walk (incline)', 'Cycling', 'Stationary bike', 'Elliptical', 'Rowing machine', 'Stair climber', 'Skipping rope', 'Swimming', 'Badminton', 'Football', 'Cricket', 'Yoga', 'Sports'];
export const STRENGTH = [
  'Bench press', 'Incline bench press', 'Dumbbell bench press', 'Incline dumbbell press', 'Chest fly (machine)', 'Cable crossover', 'Push-ups', 'Dips',
  'Overhead press', 'Dumbbell shoulder press', 'Lateral raise', 'Rear delt fly', 'Face pull',
  'Pull-ups', 'Chin-ups', 'Lat pulldown', 'Seated cable row', 'Barbell row', 'Dumbbell row', 'T-bar row', 'Deadlift', 'Romanian deadlift',
  'Squat', 'Front squat', 'Leg press', 'Hack squat', 'Bulgarian split squat', 'Lunges', 'Leg extension', 'Leg curl', 'Hip thrust', 'Calf raise',
  'Barbell curl', 'Dumbbell curl', 'Hammer curl', 'Preacher curl', 'Tricep pushdown', 'Overhead tricep extension', 'Skull crushers',
  'Plank', 'Hanging leg raise', 'Cable crunch', 'Russian twist', 'Ab wheel',
];
const isCardio = name => CARDIO.some(c => c.toLowerCase() === String(name).toLowerCase());

export default async function trainView(el, { arg, params }) {
  if (arg) return editor(el, arg, params);
  const workouts = (await db.list('workout')).reverse();
  const titles = [...new Map(workouts.filter(w => w.title).map(w => [w.title.toLowerCase(), w])).values()].slice(0, 8);
  const last30 = workouts.filter(w => w.date >= addDaysLocal(todayStr(), -30)).length;

  el.innerHTML = `
    <div class="page-head"><div><h1>Train</h1><div class="sub">${last30} session${last30 === 1 ? '' : 's'} in the last 30 days</div></div>
      <a class="btn primary" href="#/train/new">${icon('plus', 'ic-sm')} Start workout</a></div>
    ${titles.length ? `<section class="card" style="margin-bottom:12px"><div class="card-head"><h3>Repeat a workout</h3></div>
      <div class="chips">${titles.map(w => `<a class="pill accent" href="#/train/new?from=${w.id}" style="text-decoration:none">${esc(w.title)}</a>`).join('')}</div></section>` : ''}
    <section class="card">
      ${workouts.length ? `<div class="list">${workouts.slice(0, 100).map(w => `
        <a class="list-item tap" href="#/train/${w.id}" style="text-decoration:none;color:inherit">
          <div style="width:52px;flex:none"><div class="small" style="font-weight:600">${esc(fmtDay(w.date).replace(/^\w+, /, ''))}</div></div>
          <div class="grow"><div class="t">${esc(w.title || 'Workout')}${w.durationMin ? ` <span class="small muted">· ${w.durationMin} min</span>` : ''}</div>
          <div class="s ellipsis">${esc(summarizeWorkout(w))}</div></div>${icon('right', 'ic-sm')}</a>`).join('')}</div>`
      : `<div class="empty">${icon('dumbbell')}<p>No workouts yet. Start one and log your sets. Next time, you'll see what you did last time.</p></div>`}
    </section>`;
}

const addDaysLocal = addDays;

async function editor(el, id, params) {
  let w;
  if (id === 'new') {
    const date = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : todayStr();
    w = { id: uid('wo-'), type: 'workout', date, title: '', exercises: [], notes: '', durationMin: null };
    if (params.from) {
      const src = await db.get(params.from);
      if (src) {
        w.title = src.title;
        // Carry over exercises with the same number of sets, values blank but shown as "last time".
        w.exercises = (src.exercises || []).map(e => ({ name: e.name, sets: (e.sets || []).map(() => ({})) }));
      }
    }
    await db.put(w);
    history.replaceState(null, '', `#/train/${w.id}`);
  } else {
    w = await db.get(id);
    if (!w) { el.innerHTML = `<div class="card empty"><p>Workout not found.</p><a class="btn" href="#/train">Back</a></div>`; return; }
  }

  const all = await db.list('workout');
  const history_ = all.filter(x => x.id !== w.id && x.date <= w.date).reverse();
  const lastFor = name => {
    const key = name.toLowerCase();
    for (const h of history_) { const e = (h.exercises || []).find(x => x.name.toLowerCase() === key); if (e && e.sets?.some(s => s.kg || s.reps || s.min)) return { date: h.date, sets: e.sets }; }
    return null;
  };
  const used = [...new Set(all.flatMap(x => (x.exercises || []).map(e => e.name)).filter(Boolean))];
  const exerciseNames = [...new Set([...used, ...STRENGTH, ...CARDIO])];

  const save = debounce(async () => { await db.put(w); }, 400);

  const setText = (e, s) => isCardio(e.name) ? `${s.min || '?'} min${s.km ? ` · ${s.km} km` : ''}` : `${s.kg ? fmt(s.kg, s.kg % 1 ? 1 : 0) + '×' : ''}${s.reps || '?'}`;

  const exHtml = (e, i) => {
    const cardio = isCardio(e.name);
    const last = e.name ? lastFor(e.name) : null;
    const best = !cardio ? Math.max(0, ...(e.sets || []).map(s => e1rm(s.kg, s.reps) || 0)) : 0;
    return `<div class="ex" data-ex="${i}">
      <div class="row"><input class="grow" list="ex-names" data-f="name" value="${esc(e.name)}" placeholder="Exercise (bench press, walking…)" style="font-weight:600">
        <button class="btn ghost sm icon" data-del-ex="${i}" aria-label="Remove exercise">${icon('trash', 'ic-sm')}</button></div>
      ${last ? `<div class="row between" style="margin-top:6px;align-items:flex-start"><div class="prev">Last time (${esc(fmtDay(last.date))}): ${last.sets.filter(s => s.kg || s.reps || s.min).map(s => setText(e, s)).join(', ')}</div>
        ${(e.sets || []).some(s => s.kg || s.reps || s.min || s.km) ? '' : `<button class="btn sm" data-fill="${i}" style="flex:none">Fill from last</button>`}</div>` : ''}
      <div class="set-row" style="margin-top:8px"><span></span><span class="tiny faint" style="text-align:center">${cardio ? 'Minutes' : 'kg'}</span><span class="tiny faint" style="text-align:center">${cardio ? 'km (optional)' : 'Reps'}</span><span></span></div>
      ${(e.sets || []).map((s, j) => {
        const ls = last?.sets?.[j] || {};
        return `<div class="set-row" data-set="${j}"><span class="n">${j + 1}</span>
          ${cardio
            ? `<input type="number" inputmode="decimal" data-s="min" value="${s.min ?? ''}" placeholder="${ls.min ?? ''}"><input type="number" inputmode="decimal" data-s="km" value="${s.km ?? ''}" placeholder="${ls.km ?? ''}">`
            : `<input type="number" inputmode="decimal" data-s="kg" value="${s.kg ?? ''}" placeholder="${ls.kg ?? ''}"><input type="number" inputmode="numeric" data-s="reps" value="${s.reps ?? ''}" placeholder="${ls.reps ?? ''}">`}
          <button class="btn ghost sm icon" data-del-set="${j}" aria-label="Remove set">${icon('x', 'ic-sm')}</button></div>`;
      }).join('')}
      <div class="row between" style="margin-top:8px"><button class="btn sm" data-add-set="${i}">${icon('plus', 'ic-sm')} ${cardio ? 'Add entry' : 'Add set'}</button>
        ${best ? `<span class="tiny faint">Best est. 1-rep max ${fmt(best, 1)} kg</span>` : ''}</div>
    </div>`;
  };

  const draw = () => {
    el.innerHTML = `
      <div class="page-head"><a class="btn ghost sm" href="#/train">${icon('left', 'ic-sm')} Workouts</a>
        <button class="btn ghost sm danger" id="wo-del">${icon('trash', 'ic-sm')} Delete</button></div>
      <section class="card">
        <div class="form-grid">
          <label class="field full"><span>Workout name</span><input id="wo-title" value="${esc(w.title)}" placeholder="Push day, legs, morning walk…" list="wo-titles"></label>
          <label class="field"><span>Date</span><input id="wo-date" type="date" value="${w.date}" max="${todayStr()}"></label>
          <label class="field"><span>Duration (min)</span><input id="wo-dur" type="number" inputmode="numeric" value="${w.durationMin ?? ''}"></label>
        </div>
      </section>
      <div id="wo-ex" style="margin-top:12px">${w.exercises.map(exHtml).join('')}</div>
      <button class="btn block" id="wo-add-ex" style="margin-top:12px">${icon('plus', 'ic-sm')} Add exercise</button>
      <section class="card" style="margin-top:12px">
        <label class="field"><span>Journal: how did it feel? Energy, sleep, pain, PRs…</span>
          <textarea id="wo-notes" rows="4" placeholder="Felt strong today. Left shoulder a bit tight on overhead press.">${esc(w.notes || '')}</textarea></label>
      </section>
      <p class="tiny faint" style="text-align:center;margin-top:10px">Saves automatically.</p>
      <datalist id="ex-names">${exerciseNames.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <datalist id="wo-titles">${[...new Set(all.map(x => x.title).filter(Boolean))].map(n => `<option value="${esc(n)}">`).join('')}</datalist>`;
  };
  draw();

  el.oninput = e => {
    const t = e.target;
    if (t.id === 'wo-title') w.title = t.value;
    else if (t.id === 'wo-dur') w.durationMin = num(t.value);
    else if (t.id === 'wo-notes') w.notes = t.value;
    else if (t.id === 'wo-date') { if (t.value) w.date = t.value; }
    else {
      const exEl = t.closest('[data-ex]'); if (!exEl) return;
      const ex = w.exercises[+exEl.dataset.ex];
      if (t.dataset.f === 'name') ex.name = t.value;
      const setEl = t.closest('[data-set]');
      if (setEl && t.dataset.s) ex.sets[+setEl.dataset.set][t.dataset.s] = num(t.value);
    }
    save();
  };
  // Re-render an exercise when its name changes (to show "last time" and switch cardio/strength fields).
  el.onchange = e => {
    if (e.target.dataset.f === 'name') { db.put(w); const y = window.scrollY; draw(); window.scrollTo(0, y); }
  };
  el.onclick = async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'wo-add-ex') {
      w.exercises.push({ name: '', sets: [{}] });
      await db.put(w); draw();
      const inputs = $$('[data-f="name"]', el); inputs[inputs.length - 1].focus();
      return;
    }
    if (t.id === 'wo-del') {
      if (await confirmSheet('Delete this workout?')) { await db.remove(w.id); toast('Workout deleted'); location.hash = '#/train'; }
      return;
    }
    const exEl = t.closest('[data-ex]');
    if (!exEl) return;
    const i = +exEl.dataset.ex, ex = w.exercises[i];
    if (t.dataset.fill != null) {
      const last = lastFor(ex.name);
      if (last) ex.sets = last.sets.filter(s => s.kg || s.reps || s.min || s.km).map(s => ({ ...s }));
    } else if (t.dataset.addSet != null) {
      const prev = ex.sets[ex.sets.length - 1] || {};
      ex.sets.push({ ...prev }); // copy previous set's weight and reps; adjust if different
    } else if (t.dataset.delSet != null) {
      ex.sets.splice(+t.dataset.delSet, 1);
    } else if (t.dataset.delEx != null) {
      if (ex.name && ex.sets.some(s => s.kg || s.reps || s.min) && !(await confirmSheet(`Remove ${ex.name}?`, { ok: 'Remove' }))) return;
      w.exercises.splice(i, 1);
    } else return;
    await db.put(w);
    const y = window.scrollY; draw(); window.scrollTo(0, y);
  };

  // Clean up empty workouts when leaving the screen.
  return async () => {
    el.oninput = null; el.onclick = null;
    const empty = !w.notes?.trim() && !w.exercises.some(e => e.sets?.some(s => s.kg || s.reps || s.min || s.km));
    if (empty && !w.title?.trim()) await db.remove(w.id);
    else await db.put(w);
  };
}
