// Food log: meals for a day, food search (built-in Indian library, your foods, recents,
// Open Food Facts online), barcode scan, quick add, saved "usual meals".
import * as db from '../db.js';
import { $, $$, esc, fmt, fmtDay, today as todayStr, addDays, icon, sheet, toast, num, uid, confirmSheet, debounce } from '../util.js';
import { sumNutrients } from '../calc.js';
import { FOODS, loadUSDA, usdaFoods } from '../foods-data.js';
import { dateNav } from './shared.js';
import { aiMealSheet } from './aimeal.js';
import { recipeSheet } from './recipe.js';
import { suggestSheet } from './suggest.js';

export const MEALS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['snacks', 'Snacks'], ['dinner', 'Dinner']];
const mealLabel = k => (MEALS.find(m => m[0] === k) || [, 'Other'])[1];

function defaultMeal() {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'snacks' : 'dinner';
}

export default async function foodView(el, { arg, params = {} }) {
  const date = arg && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : todayStr();
  const [profile, entries, savedMeals, yEntries] = await Promise.all([
    db.getProfile(), db.list('food', date, date), db.list('meal'), db.list('food', addDays(date, -1), addDays(date, -1)),
  ]);
  const rerender = () => foodView(el, { arg: date });
  if (params.ideas) { history.replaceState(null, '', `#/food/${date}`); setTimeout(() => suggestSheet(date, rerender), 50); }
  const tot = sumNutrients(entries);
  const kcalT = profile.kcalTarget || 2000;
  const left = kcalT - tot.kcal;
  const pct = (v, t) => (t ? Math.min(100, (v / t) * 100) : 0);

  const mealBlock = ([k, label]) => {
    const items = entries.filter(e => e.meal === k);
    const s = sumNutrients(items);
    const yHas = yEntries.some(e => e.meal === k);
    return `<section class="card" data-meal="${k}">
      <div class="meal-head"><div><h2>${label}</h2><div class="small muted">${items.length ? `${fmt(s.kcal)} kcal · ${fmt(s.protein)} g protein` : 'Nothing logged'}</div></div>
        <div class="row">
          ${items.length ? `<button class="btn sm ghost" data-save-meal="${k}" title="Save as a usual meal">${icon('star', 'ic-sm')}</button>` : yHas ? `<button class="btn sm ghost" data-copy="${k}" title="Copy from yesterday">${icon('copy', 'ic-sm')} Yesterday</button>` : ''}
          <button class="btn sm primary" data-add="${k}">${icon('plus', 'ic-sm')} Add</button></div></div>
      ${items.length ? `<div class="list" style="margin-top:8px">${items.map(e => `
        <div class="list-item tap" data-entry="${e.id}">
          <div class="grow"><div class="t ellipsis">${esc(e.name)}</div>
            <div class="s">${esc(portionText(e))} · P ${fmt(e.protein)} · C ${fmt(e.carbs)} · F ${fmt(e.fat)}</div></div>
          <div class="num" style="font-weight:600">${fmt(e.kcal)}</div></div>`).join('')}</div>` : ''}
    </section>`;
  };

  el.innerHTML = `
    <div class="page-head"><div><h1>Food</h1><div class="sub">${esc(fmtDay(date))}</div></div>
      ${dateNav(date, 'food')}</div>
    <button class="btn ember fab" id="fd-ai">${icon('camera', 'ic-sm')} Scan meal</button>
    <div class="desk-grid">
      <div class="col">
        <section class="card">
          <div class="row between" style="align-items:flex-end">
            <div><div class="eyebrow">Eaten</div><div class="hero" style="font-size:48px;margin-top:8px">${fmt(tot.kcal)}<span class="unit" style="font-size:15px">/ ${fmt(kcalT)}</span></div></div>
            <div style="text-align:right"><div class="eyebrow">${left >= 0 ? 'Left' : 'Over'}</div><div class="mid ${left < 0 ? 'bad' : ''}" style="margin-top:8px">${fmt(Math.abs(left))}</div></div>
          </div>
          <div class="bar ${left < 0 ? 'over' : ''}" style="margin-top:10px"><i style="width:${pct(tot.kcal, kcalT)}%"></i></div>
          <div class="grid3" style="margin-top:12px">
            ${[['Protein', tot.protein, profile.proteinTarget, 'var(--protein)'], ['Carbs', tot.carbs, profile.carbsTarget, 'var(--carbs)'], ['Fat', tot.fat, profile.fatTarget, 'var(--fat)']].map(([l, v, t, c]) => `
              <div class="stat"><div class="label">${l}</div><div class="v" style="font-size:17px">${fmt(v)}<span class="small muted">${t ? ` / ${fmt(t)}` : ''} g</span></div>
              <div class="bar" style="height:5px;margin-top:6px"><i style="width:${t ? pct(v, t) : 0}%;background:${c}"></i></div></div>`).join('')}
          </div>
          <button class="btn block" id="fd-ideas" style="margin-top:12px">${icon('star', 'ic-sm')} What can I eat?</button>
        </section>
        ${savedMeals.length ? `<section class="card"><div class="card-head"><h3>Usual meals</h3><span class="tiny faint">Tap to add · hold to delete</span></div>
          <div class="chips">${savedMeals.map(m => `<button class="pill accent" data-usual="${m.id}">${esc(m.name)} · ${fmt(sumNutrients(m.items).kcal)}</button>`).join('')}</div></section>` : ''}
        ${mealBlock(MEALS[0])}
      </div>
      <div class="col">${MEALS.slice(1).map(mealBlock).join('')}</div>
    </div>
    <div style="height:64px" aria-hidden="true"></div>`;

  el.onclick = async e => {
    if (e.target.closest('#fd-ai')) return aiMealSheet(date, defaultMeal(), rerender);
    if (e.target.closest('#fd-ideas')) return suggestSheet(date, rerender);
    const t = e.target.closest('[data-add],[data-entry],[data-copy],[data-save-meal],[data-usual]');
    if (!t) return;
    if (t.dataset.add) return addFoodSheet(date, t.dataset.add, rerender);
    if (t.dataset.entry) {
      const entry = entries.find(x => x.id === t.dataset.entry);
      return portionSheet(entryToFood(entry), { date, meal: entry.meal, entry, onDone: rerender });
    }
    if (t.dataset.copy) {
      const src = yEntries.filter(x => x.meal === t.dataset.copy);
      for (const s of src) await db.put({ ...s, id: uid('f-'), date, createdAt: null });
      toast(`Copied ${src.length} item${src.length > 1 ? 's' : ''} from yesterday`);
      return rerender();
    }
    if (t.dataset.saveMeal) return saveUsualMeal(entries.filter(x => x.meal === t.dataset.saveMeal), t.dataset.saveMeal, rerender);
    if (t.dataset.usual) {
      const m = savedMeals.find(x => x.id === t.dataset.usual);
      return addUsualMeal(m, date, rerender);
    }
  };
  // Long-press / right-click to delete a usual meal.
  $$('[data-usual]', el).forEach(b => {
    let timer;
    const del = async () => {
      const m = savedMeals.find(x => x.id === b.dataset.usual);
      if (await confirmSheet(`Delete usual meal "${m.name}"?`)) { await db.remove(m.id); rerender(); }
    };
    b.addEventListener('contextmenu', ev => { ev.preventDefault(); del(); });
    b.addEventListener('touchstart', () => { timer = setTimeout(del, 600); }, { passive: true });
    b.addEventListener('touchend', () => clearTimeout(timer));
    b.addEventListener('touchmove', () => clearTimeout(timer), { passive: true });
  });
}

function portionText(e) {
  if (e.unit === 'g') return `${fmt(e.qty)} g`;
  const q = e.qty === 1 ? '' : `${fmt(e.qty, e.qty % 1 ? 1 : 0)} × `;
  return q + (e.per?.serving || 'serving');
}

function entryToFood(e) {
  return { src: e.src || 'entry', name: e.name, brand: e.brand, serving: e.per?.serving || 'serving', g: e.per?.g || null,
    kcal: e.per?.kcal ?? e.kcal, protein: e.per?.protein ?? e.protein, carbs: e.per?.carbs ?? e.carbs, fat: e.per?.fat ?? e.fat };
}

function calc(food, qty, unit) {
  const f = unit === 'g' && food.g ? qty / food.g : qty;
  return { kcal: food.kcal * f, protein: food.protein * f, carbs: food.carbs * f, fat: food.fat * f };
}

// ---------- add-food sheet ----------
async function addFoodSheet(date, meal, onDone) {
  const [custom, recentRows] = await Promise.all([db.list('cfood'), db.list('food', addDays(date, -60), date)]);
  const recents = buildRecents(recentRows);
  let changed = false;

  await sheet({
    title: `Add to ${mealLabel(meal)}`,
    full: true,
    render(body, close) {
      body.innerHTML = `
        <div class="row" style="gap:6px">
          <div class="input-suffix grow"><input id="fs-q" type="search" placeholder="Search: poha, paneer, dal, roti…" autocomplete="off" enterkeyhint="search"></div>
          <button class="btn icon" id="fs-scan" aria-label="Scan barcode" title="Scan barcode">${icon('barcode')}</button>
        </div>
        <div class="row wrap" style="gap:6px;margin:10px 0 4px">
          <button class="pill accent" id="fs-ai">${icon('camera', 'ic-sm')} Scan meal with AI</button>
          <button class="pill" id="fs-quick">${icon('plus', 'ic-sm')} Quick add calories</button>
          <button class="pill" id="fs-recipe">${icon('food', 'ic-sm')} Build a recipe</button>
          <button class="pill" id="fs-new">${icon('edit', 'ic-sm')} Create food</button>
        </div>
        <div id="fs-results" style="margin-top:6px"></div>`;
      const q = $('#fs-q', body), out = $('#fs-results', body);

      const pick = async food => {
        const saved = await portionSheet(food, { date, meal, onDone: () => { changed = true; } });
        if (saved) { changed = true; q.value = ''; draw(); q.focus(); }
      };
      const item = (f, i) => `<div class="list-item tap" data-i="${i}">
          <div class="grow"><div class="t ellipsis">${esc(f.name)}${f.brand ? ` <span class="muted small">· ${esc(f.brand)}</span>` : ''}</div>
            <div class="s">${esc(f.serving)}${f.g && !/\bg\b|ml/.test(f.serving) ? ` (${fmt(f.g)} g)` : ''} · P ${fmt(f.protein, 1)} · C ${fmt(f.carbs)} · F ${fmt(f.fat)}</div></div>
          <div style="text-align:right"><div class="num" style="font-weight:600">${fmt(f.kcal)}</div><div class="result-src">${f.recipe ? 'Recipe' : srcLabel(f.src)}</div></div></div>`;

      let shown = [];
      const draw = () => {
        const query = q.value.trim().toLowerCase();
        if (!query) {
          const recipes = custom.filter(f => f.recipe).map(f => ({ ...f, src: 'cfood' }));
          shown = [...recipes, ...recents.slice(0, 25)];
          out.innerHTML = shown.length
            ? `${recipes.length ? `<div class="label" style="margin:6px 0">Your recipes</div><div class="list">${recipes.map(item).join('')}</div>` : ''}
               ${recents.length ? `<div class="label" style="margin:14px 0 6px">Recent</div><div class="list">${recents.slice(0, 25).map((f, i) => item(f, i + recipes.length)).join('')}</div>` : ''}`
            : `<div class="empty">${icon('search')}<p>Search the Indian food library, scan a packet's barcode, or quick-add calories.</p></div>`;
          return;
        }
        shown = search(query, custom, recents);
        out.innerHTML = `${shown.length ? `<div class="list">${shown.map(item).join('')}</div>` : `<p class="muted small" style="padding:10px 0">No match in your library.</p>`}
          <button class="btn block" id="fs-online" style="margin-top:10px">${icon('search', 'ic-sm')} Search packaged foods online for “${esc(q.value.trim())}”</button>
          <p class="tiny faint" style="margin-top:6px;text-align:center">From Open Food Facts, a free database of packaged foods.</p>`;
        $('#fs-online', out).onclick = () => onlineSearch(q.value.trim(), out, pick);
      };
      out.addEventListener('click', e => {
        const row = e.target.closest('[data-i]');
        if (row && !row.closest('[data-online]')) pick(shown[+row.dataset.i]);
      });
      q.addEventListener('input', debounce(draw, 120));
      loadUSDA().then(() => { if (q.value.trim() && document.body.contains(q)) draw(); });
      draw();
      $('#fs-quick', body).onclick = async () => { if (await quickAddSheet(date, meal)) { changed = true; close(); } };
      $('#fs-ai', body).onclick = async () => { if (await aiMealSheet(date, meal)) { changed = true; close(); } };
      $('#fs-recipe', body).onclick = async () => {
        const f = await recipeSheet(null, q.value.trim());
        if (f) { custom.push(f); pick(f); }
      };
      $('#fs-new', body).onclick = async () => {
        const f = await customFoodSheet(q.value.trim());
        if (f) { custom.push(f); pick(f); }
      };
      $('#fs-scan', body).onclick = async () => {
        const f = await barcodeSheet();
        if (f) { custom.push(f); pick(f); }
      };
    },
  });
  if (changed) onDone();
}

export function srcLabel(s) { return { lib: 'Library', indb: 'INDB', usda: 'USDA', ai: 'AI', mfp: 'MFP', cfood: 'My food', off: 'Online', recent: 'Recent', entry: '' }[s] || ''; }

export function buildRecents(rows) {
  const map = new Map();
  for (const e of rows) {
    const key = e.name.toLowerCase() + '|' + (e.per?.serving || '');
    const cur = map.get(key) || { n: 0, last: '' };
    cur.n++;
    if (e.date >= cur.last) { cur.last = e.date; cur.food = { ...entryToFood(e), src: 'recent' }; }
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.n - a.n || b.last.localeCompare(a.last)).map(x => x.food);
}

export function search(query, custom, recents) {
  const toks = query.split(/\s+/).filter(Boolean);
  const pool = [
    ...custom.map(f => ({ ...f, src: 'cfood', _s: (f.name + ' ' + (f.brand || '')).toLowerCase() })),
    ...recents.map(f => ({ ...f, _s: f.name.toLowerCase(), _recent: true })),
    ...FOODS,
    ...usdaFoods(),
  ];
  const seen = new Set();
  const scored = [];
  for (const f of pool) {
    if (!toks.every(t => f._s.includes(t))) continue;
    const key = f.name.toLowerCase() + '|' + f.serving;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = f.name.toLowerCase();
    let s = 0;
    if (name === query) s += 10;
    if (name.startsWith(query)) s += /[a-z]/.test(name[query.length] || '') ? 1 : 5; // "beer" ≠ "beerwurst"
    for (const t of toks) {
      const et = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp('(^|[^a-z])' + et + 's?([^a-z]|$)').test(name)) s += 3; // whole word ("beer", "almonds")
      else if (new RegExp('(^|[^a-z])' + et).test(name)) s += 2; // start of a word
      else if (name.includes(t)) s += 1;
    }
    if (f._recent) s += 3;
    if (f.src === 'cfood') s += 2;
    if (f.src === 'lib') s += 1; // hand-checked home portions win ties
    if (f.src === 'usda') s -= 1.5; // generic US data: shown after Indian matches
    scored.push([s, f]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length).slice(0, 40).map(x => x[1]);
}

// ---------- portion sheet ----------
export function portionSheet(food, { date, meal, entry = null, onDone }) {
  return sheet({
    title: entry ? 'Edit entry' : 'How much?',
    render(body, close) {
      let unit = entry?.unit || 'serving';
      let qty = entry?.qty ?? 1;
      const canGrams = !!food.g;
      body.innerHTML = `
        <div class="row between"><h3>${esc(food.name)}</h3>${food.recipe && food.id ? `<button class="btn sm ghost" id="p-edit-recipe">${icon('edit', 'ic-sm')} Edit recipe</button>` : ''}</div>
        <p class="small muted" style="margin-bottom:12px">${food.brand ? esc(food.brand) + ' · ' : ''}${esc(/^\d|^½/.test(food.serving) ? food.serving : '1 ' + food.serving)}${food.g && !/\d\s*g\b/.test(food.serving) ? ` ≈ ${fmt(food.g)} g` : ''} = ${fmt(food.kcal)} kcal</p>
        ${canGrams ? `<div class="seg" style="margin-bottom:10px"><button data-u="serving">Servings</button><button data-u="g">Grams</button></div>` : ''}
        <div class="row">
          <button class="btn icon" id="p-minus" aria-label="Less">−</button>
          <input id="p-qty" type="number" inputmode="decimal" step="any" min="0" style="text-align:center;font-size:20px;font-weight:600">
          <button class="btn icon" id="p-plus" aria-label="More">${icon('plus')}</button>
        </div>
        <div class="chips" id="p-chips" style="margin-top:8px"></div>
        <label class="field" style="margin-top:12px"><span>Meal</span>
          <select id="p-meal">${MEALS.map(([k, l]) => `<option value="${k}" ${k === (entry?.meal || meal) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <div class="grid2" style="margin-top:12px">
          <div class="stat"><div class="label">Calories</div><div class="v" id="p-kcal">0</div></div>
          <div class="stat"><div class="label">Protein</div><div class="v" id="p-pro">0</div></div>
          <div class="stat"><div class="label">Carbs</div><div class="v" id="p-carb">0</div></div>
          <div class="stat"><div class="label">Fat</div><div class="v" id="p-fat">0</div></div>
        </div>
        <div class="row" style="margin-top:14px">
          ${entry ? `<button class="btn danger" id="p-del">${icon('trash')} Delete</button>` : ''}
          <button class="btn primary grow" id="p-save">${entry ? 'Save' : 'Add'}</button></div>`;
      const qIn = $('#p-qty', body);
      const er = $('#p-edit-recipe', body);
      if (er) er.onclick = async () => { const saved = await recipeSheet(food); if (saved) { close(); toast('Recipe updated. Search for it again to log the new version.'); } };
      const chipVals = () => unit === 'g' ? [50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3];
      const step = () => unit === 'g' ? 10 : 0.5;
      const sync = () => {
        $$('[data-u]', body).forEach(b => b.classList.toggle('on', b.dataset.u === unit));
        $('#p-chips', body).innerHTML = chipVals().map(v => `<button class="pill ${v === qty ? 'accent' : ''}" data-q="${v}">${unit === 'g' ? v + ' g' : '× ' + v}</button>`).join('');
        const n = calc(food, qty || 0, unit);
        $('#p-kcal', body).textContent = fmt(n.kcal);
        $('#p-pro', body).textContent = fmt(n.protein, 1) + ' g';
        $('#p-carb', body).textContent = fmt(n.carbs, 1) + ' g';
        $('#p-fat', body).textContent = fmt(n.fat, 1) + ' g';
      };
      const setQty = v => { qty = Math.max(0, Math.round(v * 100) / 100); qIn.value = qty; sync(); };
      setQty(qty);
      qIn.addEventListener('input', () => { qty = num(qIn.value) || 0; sync(); });
      $('#p-minus', body).onclick = () => setQty(qty - step());
      $('#p-plus', body).onclick = () => setQty(qty + step());
      body.addEventListener('click', e => {
        const c = e.target.closest('[data-q]'); if (c) setQty(+c.dataset.q);
        const u = e.target.closest('[data-u]');
        if (u && u.dataset.u !== unit) {
          // Convert the current amount so the total stays the same.
          setQty(u.dataset.u === 'g' ? Math.round(qty * food.g) : Math.round((qty / food.g) * 4) / 4);
          unit = u.dataset.u; sync();
        }
      });
      $('#p-save', body).onclick = async () => {
        if (!qty || qty <= 0) { toast('Enter an amount'); return; }
        const n = calc(food, qty, unit);
        const rec = {
          id: entry?.id || uid('f-'), type: 'food', date: entry?.date || date, meal: $('#p-meal', body).value,
          name: food.name, brand: food.brand || null, src: food.src === 'recent' || food.src === 'entry' ? (entry?.src || 'lib') : food.src,
          qty, unit, per: { serving: food.serving, g: food.g || null, kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat },
          kcal: Math.round(n.kcal), protein: Math.round(n.protein * 10) / 10, carbs: Math.round(n.carbs * 10) / 10, fat: Math.round(n.fat * 10) / 10,
        };
        if (entry) rec.createdAt = entry.createdAt;
        await db.put(rec);
        toast(entry ? 'Updated' : `Added ${food.name}`);
        close(true); onDone && onDone();
      };
      const del = $('#p-del', body);
      if (del) del.onclick = async () => { await db.remove(entry.id); toast('Deleted'); close(true); onDone && onDone(); };
    },
  });
}

// ---------- quick add ----------
function quickAddSheet(date, meal) {
  return sheet({
    title: 'Quick add',
    render(body, close) {
      body.innerHTML = `
        <div class="form-grid">
          <label class="field full"><span>Name (optional)</span><input id="qa-name" placeholder="Office canteen lunch"></label>
          <label class="field full"><span>Calories</span><input id="qa-kcal" type="number" inputmode="numeric" placeholder="450"></label>
          <label class="field"><span>Protein (g)</span><input id="qa-p" type="number" inputmode="decimal"></label>
          <label class="field"><span>Carbs (g)</span><input id="qa-c" type="number" inputmode="decimal"></label>
          <label class="field"><span>Fat (g)</span><input id="qa-f" type="number" inputmode="decimal"></label>
          <label class="field"><span>Meal</span><select id="qa-meal">${MEALS.map(([k, l]) => `<option value="${k}" ${k === meal ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>
        <p class="err" id="qa-err" style="margin-top:6px"></p>
        <button class="btn primary block" id="qa-save" style="margin-top:8px">Add</button>`;
      $('#qa-kcal', body).addEventListener('input', () => { $('#qa-err', body).textContent = ''; });
      $('#qa-save', body).onclick = async () => {
        const kcal = num($('#qa-kcal', body).value);
        if (kcal == null || kcal < 0) { $('#qa-err', body).textContent = 'Enter the calories'; return; }
        const p = num($('#qa-p', body).value) || 0, c = num($('#qa-c', body).value) || 0, f = num($('#qa-f', body).value) || 0;
        const name = $('#qa-name', body).value.trim() || 'Quick add';
        await db.put({ id: uid('f-'), type: 'food', date, meal: $('#qa-meal', body).value, name, src: 'quick', qty: 1, unit: 'serving',
          per: { serving: 'serving', g: null, kcal, protein: p, carbs: c, fat: f }, kcal: Math.round(kcal), protein: p, carbs: c, fat: f });
        toast('Added');
        close(true);
      };
    },
  });
}

// ---------- custom food ----------
export function customFoodSheet(prefill = '', existing = null) {
  return sheet({
    title: existing ? 'Edit food' : 'Create food',
    render(body, close) {
      const v = existing || { name: prefill, serving: '1 serving', g: '', kcal: '', protein: '', carbs: '', fat: '' };
      body.innerHTML = `
        <p class="small muted" style="margin-bottom:10px">Saved to your library for next time. Tip: copy numbers from the packet's nutrition label.</p>
        <div class="form-grid">
          <label class="field full"><span>Name</span><input id="cf-name" value="${esc(v.name)}" placeholder="Mom's rajma"></label>
          <label class="field"><span>Serving</span><input id="cf-serv" value="${esc(v.serving)}" placeholder="1 katori"></label>
          <label class="field"><span>Serving weight (g)</span><input id="cf-g" type="number" inputmode="decimal" value="${v.g ?? ''}" placeholder="150"></label>
          <label class="field full"><span>Calories per serving</span><input id="cf-kcal" type="number" inputmode="decimal" value="${v.kcal}"></label>
          <label class="field"><span>Protein (g)</span><input id="cf-p" type="number" inputmode="decimal" value="${v.protein}"></label>
          <label class="field"><span>Carbs (g)</span><input id="cf-c" type="number" inputmode="decimal" value="${v.carbs}"></label>
          <label class="field"><span>Fat (g)</span><input id="cf-f" type="number" inputmode="decimal" value="${v.fat}"></label>
        </div>
        <p class="err" id="cf-err" style="margin-top:6px"></p>
        <button class="btn primary block" id="cf-save" style="margin-top:8px">Save food</button>`;
      $('#cf-save', body).onclick = async () => {
        const name = $('#cf-name', body).value.trim(), kcal = num($('#cf-kcal', body).value);
        if (!name) { $('#cf-err', body).textContent = 'Enter a name'; return; }
        if (kcal == null) { $('#cf-err', body).textContent = 'Enter the calories per serving'; return; }
        const rec = await db.put({ ...(existing || {}), id: existing?.id || uid('cf-'), type: 'cfood', name, serving: $('#cf-serv', body).value.trim() || '1 serving',
          g: num($('#cf-g', body).value), kcal, protein: num($('#cf-p', body).value) || 0, carbs: num($('#cf-c', body).value) || 0, fat: num($('#cf-f', body).value) || 0 });
        close({ ...rec, src: 'cfood' });
      };
    },
  });
}

// ---------- usual meals ----------
async function saveUsualMeal(items, meal, onDone) {
  await sheet({
    title: 'Save as usual meal',
    render(body, close) {
      const s = sumNutrients(items);
      body.innerHTML = `<p class="small muted" style="margin-bottom:10px">${items.map(i => esc(i.name)).join(', ')} · ${fmt(s.kcal)} kcal</p>
        <label class="field"><span>Name</span><input id="um-name" value="My ${mealLabel(meal).toLowerCase()}"></label>
        <button class="btn primary block" id="um-save" style="margin-top:12px">Save</button>`;
      $('#um-save', body).onclick = async () => {
        await db.put({ id: uid('meal-'), type: 'meal', name: $('#um-name', body).value.trim() || 'Usual meal', meal,
          items: items.map(({ name, brand, qty, unit, per, kcal, protein, carbs, fat, src }) => ({ name, brand, qty, unit, per, kcal, protein, carbs, fat, src })) });
        toast('Saved. It now shows under Usual meals.');
        close(true); onDone();
      };
    },
  });
}

async function addUsualMeal(m, date, onDone) {
  const meal = m.meal || defaultMeal();
  for (const it of m.items) await db.put({ ...it, id: uid('f-'), type: 'food', date, meal });
  toast(`Added ${m.name} to ${mealLabel(meal)}`);
  onDone();
}

// ---------- Open Food Facts ----------
const OFF_FIELDS = 'code,product_name,product_name_en,brands,nutriments,serving_size,serving_quantity';

function offToFood(p) {
  const n = p.nutriments || {};
  let kcal100 = n['energy-kcal_100g'];
  if (kcal100 == null && n.energy_100g != null) kcal100 = n.energy_100g / 4.184;
  if (kcal100 == null) return null;
  const name = (p.product_name_en || p.product_name || '').trim();
  if (!name) return null;
  const sq = parseFloat(p.serving_quantity);
  const g = sq > 0 && sq < 2000 ? sq : 100;
  const f = g / 100;
  return {
    src: 'off', barcode: p.code, name, brand: (p.brands || '').split(',')[0].trim() || null,
    serving: g === 100 ? '100 g' : `1 serving (${p.serving_size || g + ' g'})`, g,
    kcal: Math.round(kcal100 * f), protein: r1(n.proteins_100g * f), carbs: r1(n.carbohydrates_100g * f), fat: r1(n.fat_100g * f),
  };
}
const r1 = v => (v == null || isNaN(v) ? 0 : Math.round(v * 10) / 10);

async function fetchJson(url, ms = 10000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function onlineSearch(query, out, pick) {
  out.innerHTML = `<p class="muted small" style="padding:12px 0">Searching packaged foods…</p>`;
  try {
    // Search by name (returns barcodes), then fetch nutrition for the top matches by barcode.
    const data = await fetchJson(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(query)}&page_size=24&fields=code,product_name`, 15000);
    const codes = [...new Set((data.hits || []).map(h => h.code).filter(Boolean))].slice(0, 14);
    const details = await Promise.all(codes.map(code =>
      fetchJson(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`, 12000)
        .then(j => (j.status === 1 && j.product ? offToFood({ ...j.product, code }) : null)).catch(() => null)));
    const seenNames = new Set();
    const foods = details.filter(f => f && !seenNames.has((f.name + f.kcal).toLowerCase()) && seenNames.add((f.name + f.kcal).toLowerCase()));
    if (!foods.length) { out.innerHTML = `<p class="muted small" style="padding:12px 0">No packaged foods found. Try the brand name, or scan the barcode.</p>`; return; }
    out.innerHTML = `<div class="label" style="margin:6px 0">Online results</div><div class="list" data-online>${foods.map((f, i) => `
      <div class="list-item tap" data-o="${i}"><div class="grow"><div class="t ellipsis">${esc(f.name)}${f.brand ? ` <span class="muted small">· ${esc(f.brand)}</span>` : ''}</div>
      <div class="s">${esc(f.serving)} · P ${fmt(f.protein, 1)} · C ${fmt(f.carbs)} · F ${fmt(f.fat)}</div></div>
      <div class="num" style="font-weight:600">${fmt(f.kcal)}</div></div>`).join('')}</div>`;
    $('[data-online]', out).onclick = async e => {
      const row = e.target.closest('[data-o]'); if (!row) return;
      const f = foods[+row.dataset.o];
      const saved = await db.put({ ...f, id: 'cf-off-' + (f.barcode || uid()), type: 'cfood' });
      pick({ ...saved, src: 'cfood' });
    };
  } catch (err) {
    out.innerHTML = `<p class="err" style="padding:12px 0">Couldn't reach the online database. Check your internet, or create the food yourself.</p>`;
  }
}

async function lookupBarcode(code) {
  const existing = (await db.list('cfood')).find(f => f.barcode === code);
  if (existing) return { ...existing, src: 'cfood' };
  const data = await fetchJson(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`);
  if (data.status !== 1 || !data.product) return null;
  const f = offToFood({ ...data.product, code });
  if (!f) return null;
  const saved = await db.put({ ...f, id: 'cf-off-' + code, type: 'cfood' });
  return { ...saved, src: 'cfood' };
}

function barcodeSheet() {
  return sheet({
    title: 'Scan barcode',
    render(body, close) {
      const hasDetector = 'BarcodeDetector' in window;
      body.innerHTML = `
        ${hasDetector ? `<div style="position:relative;border-radius:12px;overflow:hidden;background:#000;aspect-ratio:4/3">
          <video id="bc-v" playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
          <div style="position:absolute;left:10%;right:10%;top:45%;height:2px;background:var(--accent-2)"></div></div>
          <p class="small muted" style="margin:8px 0 12px">Point the camera at the barcode on the packet.</p>`
        : `<p class="small muted" style="margin-bottom:12px">Camera scanning works in Chrome on Android. Here, type the number printed under the barcode.</p>`}
        <div class="row"><input id="bc-code" inputmode="numeric" placeholder="8901234567890"><button class="btn primary" id="bc-go">Look up</button></div>
        <p id="bc-msg" class="small" style="margin-top:8px"></p>`;
      let stream, raf, stopped = false;
      const msg = (t, cls = 'muted') => { const m = $('#bc-msg', body); m.className = 'small ' + cls; m.textContent = t; };
      const stop = () => { stopped = true; cancelAnimationFrame(raf); stream && stream.getTracks().forEach(t => t.stop()); };
      const go = async code => {
        code = String(code).replace(/\D/g, '');
        if (code.length < 6) { msg('Enter the full barcode number', 'err'); return; }
        msg('Looking up ' + code + '…');
        try {
          const f = await lookupBarcode(code);
          if (!f) { msg('Not found in the online database. Use "Create food" and copy the label.', 'err'); return; }
          stop(); close(f);
        } catch { msg("Couldn't reach the online database. Check your internet.", 'err'); }
      };
      $('#bc-go', body).onclick = () => go($('#bc-code', body).value);
      $('#bc-code', body).addEventListener('keydown', e => { if (e.key === 'Enter') go(e.target.value); });
      // Stop the camera when the sheet closes by any route.
      const obs = new MutationObserver(() => { if (!document.body.contains(body)) { stop(); obs.disconnect(); } });
      obs.observe(document.getElementById('sheet-root'), { childList: true });
      if (hasDetector) {
        (async () => {
          try {
            const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            if (stopped) return stop();
            const v = $('#bc-v', body); v.srcObject = stream; await v.play();
            let busy = false;
            const tick = async () => {
              if (stopped) return;
              if (!busy && v.readyState >= 2) {
                busy = true;
                try { const codes = await det.detect(v); if (codes[0]) { $('#bc-code', body).value = codes[0].rawValue; await go(codes[0].rawValue); } } catch {}
                busy = false;
              }
              raf = requestAnimationFrame(tick);
            };
            tick();
          } catch { msg('Camera not available. Type the number instead.'); }
        })();
      }
    },
  });
}
