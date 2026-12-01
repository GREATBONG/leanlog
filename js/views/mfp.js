// Import from MyFitnessPal. MFP's data export (Settings → Export data, a Premium feature) is a zip of CSVs:
//   Nutrition-Summary-*.csv    one row per day and meal: calories, fat, carbs, protein…
//   Measurement-Summary-*.csv  date, weight
//   Exercise-Summary-*.csv     date, exercise, minutes, sets, reps, kg…
// You can pick the zip itself or the CSV files. Nothing leaves the device.
import * as db from '../db.js';
import { $, esc, fmt, sheet, toast, fmtDate } from '../util.js';

// ---------- zip (stored + deflate) ----------
async function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("That doesn't look like a zip file.");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commLen;
    if (!/\.csv$/i.test(name)) continue;
    const lNameLen = v.getUint16(local + 26, true), lExtra = v.getUint16(local + 28, true);
    const data = u8.subarray(local + 30 + lNameLen + lExtra, local + 30 + lNameLen + lExtra + csize);
    let bytes;
    if (method === 0) bytes = data;
    else if (method === 8) bytes = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else continue;
    out[name.split('/').pop()] = dec.decode(bytes);
  }
  return out;
}

// ---------- CSV ----------
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const hdr = (rows.shift() || []).map(h => h.trim().toLowerCase());
  return rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(hdr.map((h, i) => [h, (r[i] ?? '').trim()])));
}
const col = (row, ...names) => { for (const n of names) { const k = Object.keys(row).find(h => h === n || h.startsWith(n)); if (k && row[k] !== '') return row[k]; } return ''; };
const n = v => { const x = parseFloat(String(v).replace(/,/g, '')); return isFinite(x) ? x : 0; };
function isoDate(s) {
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; // MM/DD/YYYY (MFP US format)
  return null;
}
const MEAL = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', snacks: 'snacks', snack: 'snacks' };

function interpret(files) {
  const res = { food: [], weights: [], workouts: {}, unknown: [] };
  for (const [name, text] of Object.entries(files)) {
    const rows = parseCsv(text);
    const lname = name.toLowerCase();
    if (lname.includes('nutrition')) {
      for (const r of rows) {
        const date = isoDate(col(r, 'date')); if (!date) continue;
        const mealRaw = col(r, 'meal').toLowerCase();
        res.food.push({ date, meal: MEAL[mealRaw] || 'snacks', mealName: col(r, 'meal') || 'Food',
          kcal: Math.round(n(col(r, 'calories'))), protein: n(col(r, 'protein')), carbs: n(col(r, 'carbohydrates', 'carbs')), fat: n(col(r, 'fat')) });
      }
    } else if (lname.includes('measurement')) {
      for (const r of rows) {
        const date = isoDate(col(r, 'date')); const w = n(col(r, 'weight', 'value'));
        if (date && w > 0) res.weights.push({ date, w });
      }
    } else if (lname.includes('exercise')) {
      for (const r of rows) {
        const date = isoDate(col(r, 'date')); const name2 = col(r, 'exercise'); if (!date || !name2) continue;
        const mins = n(col(r, 'exercise minutes', 'minutes')), sets = Math.round(n(col(r, 'sets'))), reps = Math.round(n(col(r, 'reps'))), kg = n(col(r, 'kilograms', 'weight'));
        const w = res.workouts[date] || (res.workouts[date] = []);
        w.push({ name: name2, sets: sets > 0 ? Array.from({ length: Math.min(sets, 20) }, () => ({ kg: kg || null, reps: reps || null })) : [{ min: mins || null }] });
      }
    } else res.unknown.push(name);
  }
  return res;
}

export function mfpImportSheet(onDone) {
  return sheet({
    title: 'Import from MyFitnessPal',
    full: true,
    render(body, close) {
      body.innerHTML = `
        <ol class="small" style="padding-left:18px;line-height:1.7;margin:0 0 12px">
          <li>In MyFitnessPal (website): Settings → <b>Export data</b> (needs Premium). It emails you a zip.</li>
          <li>Download the zip to this device and pick it below. You can also pick the CSV files inside it.</li>
        </ol>
        <label class="btn block" style="min-height:64px;border-style:dashed">Choose the zip or CSV files<input type="file" id="mf-file" accept=".zip,.csv,application/zip,text/csv" multiple hidden></label>
        <p class="err" id="mf-err" style="margin-top:8px"></p>
        <div id="mf-preview"></div>`;
      $('#mf-file', body).onchange = async e => {
        const err = t => { $('#mf-err', body).textContent = t; };
        err('');
        try {
          const files = {};
          for (const f of e.target.files) {
            if (/\.zip$/i.test(f.name) || f.type.includes('zip')) Object.assign(files, await unzip(await f.arrayBuffer()));
            else files[f.name] = await f.text();
          }
          if (!Object.keys(files).length) throw new Error('No CSV files found.');
          preview(interpret(files));
        } catch (e2) { err("Couldn't read that: " + e2.message); }
      };

      const preview = async (data) => {
        const existing = await db.list('food');
        const loggedDates = new Set(existing.filter(f => f.src !== 'mfp').map(f => f.date));
        const dates = [...data.food.map(f => f.date), ...data.weights.map(w => w.date), ...Object.keys(data.workouts)].sort();
        const foodDays = new Set(data.food.map(f => f.date));
        const overlap = [...foodDays].filter(d => loggedDates.has(d)).length;
        const maxW = Math.max(0, ...data.weights.map(w => w.w));
        if (!dates.length) { $('#mf-preview', body).innerHTML = `<p class="small muted" style="margin-top:12px">No food, weight or exercise rows found in those files.</p>`; return; }
        $('#mf-preview', body).innerHTML = `
          <div class="card" style="margin-top:12px;box-shadow:none;background:var(--surface-2)">
            <div class="eyebrow">Found</div>
            <p class="small" style="margin-top:8px">${fmtDate(dates[0], { day: 'numeric', month: 'short', year: 'numeric' })} to ${fmtDate(dates[dates.length - 1], { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            <ul class="small" style="margin:8px 0 0;padding-left:18px">
              <li>${fmt(foodDays.size)} days of food (${fmt(data.food.length)} meal totals)</li>
              <li>${fmt(data.weights.length)} weigh-ins</li>
              <li>${fmt(Object.keys(data.workouts).length)} days of exercise</li>
            </ul>
            ${data.unknown.length ? `<p class="tiny faint" style="margin-top:6px">Skipped: ${esc(data.unknown.join(', '))}</p>` : ''}
          </div>
          ${data.weights.length ? `<label class="field" style="margin-top:12px"><span>Weights in the file are in</span>
            <select id="mf-unit"><option value="kg" ${maxW < 140 ? 'selected' : ''}>kg</option><option value="lb" ${maxW >= 140 ? 'selected' : ''}>lb (convert to kg)</option></select></label>` : ''}
          ${overlap ? `<label class="row" style="margin-top:12px;gap:10px"><input type="checkbox" id="mf-skip" checked style="width:20px;min-height:0"><span class="small">Skip food on the ${overlap} day${overlap > 1 ? 's' : ''} you already logged in LeanLog</span></label>` : ''}
          <p class="tiny faint" style="margin-top:8px">Food comes in as one entry per meal ("MyFitnessPal lunch") with that meal's totals, since MFP's export has no item names. Weigh-ins you already have in LeanLog are kept. Importing twice won't create duplicates.</p>
          <button class="btn primary block" id="mf-go" style="margin-top:12px">Import</button>`;
        $('#mf-go', body).onclick = async () => {
          const b = $('#mf-go', body); b.disabled = true; b.textContent = 'Importing…';
          const skip = $('#mf-skip', body)?.checked;
          const lb = $('#mf-unit', body)?.value === 'lb';
          const now = Date.now(), rows = [];
          for (const f of data.food) {
            if (skip && loggedDates.has(f.date)) continue;
            if (!f.kcal && !f.protein) continue;
            rows.push({ id: `f-mfp-${f.date}-${f.meal}-${f.mealName.toLowerCase().replace(/\W+/g, '')}`, type: 'food', date: f.date, meal: f.meal,
              name: `MyFitnessPal ${f.mealName.toLowerCase()}`, src: 'mfp', qty: 1, unit: 'serving',
              per: { serving: 'meal total', g: null, kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat },
              kcal: f.kcal, protein: Math.round(f.protein * 10) / 10, carbs: Math.round(f.carbs * 10) / 10, fat: Math.round(f.fat * 10) / 10, createdAt: now, updatedAt: now });
          }
          const haveW = new Set((await db.list('weight')).map(w => w.date));
          let wCount = 0;
          for (const w of data.weights) {
            if (haveW.has(w.date)) continue;
            const kg = Math.round((lb ? w.w * 0.45359237 : w.w) * 10) / 10;
            if (kg < 20 || kg > 400) continue;
            rows.push({ id: 'w-' + w.date, type: 'weight', date: w.date, kg, src: 'mfp', createdAt: now, updatedAt: now }); wCount++;
          }
          let woCount = 0;
          for (const [date, ex] of Object.entries(data.workouts)) {
            rows.push({ id: 'wo-mfp-' + date, type: 'workout', date, title: 'MyFitnessPal exercise', exercises: ex, notes: '', createdAt: now, updatedAt: now }); woCount++;
          }
          await db.mergeRaw(rows);
          const fCount = rows.filter(r => r.type === 'food').length;
          toast(`Imported ${fmt(fCount)} meals, ${fmt(wCount)} weigh-ins and ${fmt(woCount)} exercise days`, 4000);
          close(true); onDone && onDone();
        };
      };
    },
  });
}
