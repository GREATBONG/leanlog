// Sheets reused across screens: log weight, log measurements, date navigation.
import * as db from '../db.js';
import { $, esc, sheet, toast, num, fmt, fmtDay, addDays, today, icon, confirmSheet } from '../util.js';
import { navyBodyFat } from '../calc.js';

export function dateNav(date, base, { compact = false } = {}) {
  const next = addDays(date, 1);
  const isFuture = next > today();
  if (compact && isFuture) {
    return `<div class="date-nav"><a class="btn ghost icon sm round" href="#/${base}/${addDays(date, -1)}" aria-label="Previous day">${icon('left')}</a></div>`;
  }
  return `<div class="date-nav">
    <a class="btn ghost icon sm" href="#/${base}/${addDays(date, -1)}" aria-label="Previous day">${icon('left')}</a>
    ${compact ? '' : `<span class="lbl">${esc(fmtDay(date))}</span>`}
    ${isFuture ? `<span class="btn ghost icon sm" style="visibility:hidden"></span>` : `<a class="btn ghost icon sm" href="#/${base}/${next}" aria-label="Next day">${icon('right')}</a>`}
  </div>`;
}

export async function weightSheet(date, onSave) {
  const existing = await db.get('w-' + date);
  const all = await db.list('weight');
  const last = existing || all.filter(w => w.date < date).pop();
  return sheet({
    title: `Weight · ${fmtDay(date)}`,
    render(body, close) {
      body.innerHTML = `
        <p class="muted small" style="margin-bottom:12px">Best: same time each morning, after the bathroom, before food or water.</p>
        <div class="input-suffix"><input class="big-input" id="w-kg" type="number" inputmode="decimal" step="0.1" min="20" max="400" placeholder="${last ? fmt(last.kg, 1) : '75.0'}" value="${existing ? existing.kg : ''}"><em>kg</em></div>
        <p class="err" id="w-err" style="margin-top:6px"></p>
        <div class="row" style="margin-top:12px">
          ${existing ? `<button class="btn danger" id="w-del">${icon('trash')} Delete</button>` : ''}
          <button class="btn primary grow" id="w-save">Save</button>
        </div>`;
      const inp = $('#w-kg', body);
      setTimeout(() => inp.focus(), 50);
      const save = async () => {
        const kg = num(inp.value);
        if (kg == null || kg < 20 || kg > 400) { $('#w-err', body).textContent = 'Enter a weight between 20 and 400 kg'; return; }
        await db.put({ id: 'w-' + date, type: 'weight', date, kg: Math.round(kg * 10) / 10 });
        toast('Weight saved');
        close(true); onSave && onSave();
      };
      inp.addEventListener('input', () => { $('#w-err', body).textContent = ''; });
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
      $('#w-save', body).onclick = save;
      const del = $('#w-del', body);
      if (del) del.onclick = async () => { await db.remove('w-' + date); toast('Weight deleted'); close(true); onSave && onSave(); };
    },
  });
}

export const MEASURES = [
  ['waist', 'Waist', 'At the navel (men) or narrowest point (women)'],
  ['neck', 'Neck', 'Just below the Adam’s apple'],
  ['hips', 'Hips', 'Widest point of the hips/glutes'],
  ['chest', 'Chest', 'Across the nipples, relaxed'],
  ['arm', 'Arm', 'Flexed bicep, widest point'],
  ['thigh', 'Thigh', 'Widest point, standing'],
];

export async function measureSheet(date, onSave) {
  const profile = await db.getProfile();
  const id = 'm-' + date;
  const existing = await db.get(id);
  const prev = (await db.list('meas')).filter(m => m.date < date).pop();
  return sheet({
    title: `Measurements · ${fmtDay(date)}`,
    render(body, close) {
      const field = ([k, label, hint]) => `<label class="field"><span>${label}</span>
        <div class="input-suffix"><input type="number" inputmode="decimal" step="0.1" data-k="${k}" value="${existing?.[k] ?? ''}" placeholder="${prev?.[k] ?? ''}"><em>cm</em></div>
        <span class="hint">${hint}</span></label>`;
      body.innerHTML = `
        ${!profile.heightCm ? `<div class="notice" style="margin-bottom:12px">Add your height in Settings to get a body-fat estimate.</div>` : ''}
        <div class="form-grid">${MEASURES.map(field).join('')}
          <label class="field full"><span>Body fat from a scale or scan (optional)</span>
            <div class="input-suffix"><input type="number" inputmode="decimal" step="0.1" data-k="bfManual" value="${existing?.bfManual ?? ''}"><em>%</em></div></label>
        </div>
        <div class="stat" style="margin-top:12px"><div class="label">Tape-measure body fat (US Navy method)</div><div class="v" id="m-bf">–</div></div>
        <div class="row" style="margin-top:14px">
          ${existing ? `<button class="btn danger" id="m-del">${icon('trash')}</button>` : ''}
          <button class="btn primary grow" id="m-save">Save</button></div>`;
      const read = () => {
        const o = {};
        body.querySelectorAll('[data-k]').forEach(i => { o[i.dataset.k] = num(i.value); });
        return o;
      };
      const update = () => {
        const v = read();
        const bf = navyBodyFat({ sex: profile.sex, heightCm: profile.heightCm, waist: v.waist, neck: v.neck, hips: v.hips });
        $('#m-bf', body).textContent = bf ? fmt(bf, 1) + '%' : (profile.sex === 'female' ? 'Needs waist, neck, hips and height' : 'Needs waist, neck and height');
      };
      body.addEventListener('input', update);
      update();
      $('#m-save', body).onclick = async () => {
        const v = read();
        if (!Object.values(v).some(x => x != null)) { toast('Enter at least one measurement'); return; }
        const bf = navyBodyFat({ sex: profile.sex, heightCm: profile.heightCm, waist: v.waist, neck: v.neck, hips: v.hips });
        await db.put({ id, type: 'meas', date, ...v, bfNavy: bf ? Math.round(bf * 10) / 10 : null });
        toast('Measurements saved');
        close(true); onSave && onSave();
      };
      const del = $('#m-del', body);
      if (del) del.onclick = async () => {
        if (await confirmSheet('Delete these measurements?')) { await db.remove(id); onSave && onSave(); }
        close(true);
      };
    },
  });
}
