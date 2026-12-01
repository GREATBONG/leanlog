// Recipe builder: add the raw ingredients that went into the pot, say how many servings it made
// (and optionally the cooked weight), and LeanLog works out calories and macros per serving.
// Saved as one of "your foods" (type cfood) with the ingredient list kept for editing.
import * as db from '../db.js';
import { $, esc, fmt, sheet, toast, num, uid, icon, debounce, confirmSheet } from '../util.js';
import { loadUSDA } from '../foods-data.js';
import { search } from './food.js';

const perOf = f => ({ serving: f.serving, g: f.g || null, kcal: f.kcal || 0, protein: f.protein || 0, carbs: f.carbs || 0, fat: f.fat || 0 });
const amount = it => (it.unit === 'g' && it.per.g ? it.qty / it.per.g : it.qty);
const sum = items => items.reduce((t, it) => {
  const k = amount(it);
  return { kcal: t.kcal + it.per.kcal * k, protein: t.protein + it.per.protein * k, carbs: t.carbs + it.per.carbs * k, fat: t.fat + it.per.fat * k };
}, { kcal: 0, protein: 0, carbs: 0, fat: 0 });

export async function recipeSheet(existing = null, prefillName = '') {
  const custom = (await db.list('cfood')).filter(f => !f.recipe && f.id !== existing?.id);
  loadUSDA();
  const r = existing?.recipe || {};
  const state = {
    name: existing?.name || prefillName || '',
    servings: r.servings || 4,
    weight: r.weight || null,
    items: (r.items || []).map(x => ({ ...x })),
  };

  return sheet({
    title: existing ? 'Edit recipe' : 'Build a recipe',
    full: true,
    render(body, close) {
      body.innerHTML = `
        <label class="field"><span>Recipe name</span><input id="rc-name" value="${esc(state.name)}" placeholder="Mom's chicken curry"></label>
        <div class="label" style="margin:16px 0 6px">Ingredients</div>
        <div id="rc-items"></div>
        <div class="input-suffix" style="margin-top:8px"><input id="rc-q" type="search" placeholder="Add an ingredient: chicken, onion, oil, atta…" autocomplete="off"></div>
        <div id="rc-results"></div>
        <p class="tiny faint" style="margin-top:6px">Use raw amounts: "Toor dal (raw)", "Cooking oil", "Ghee", "Chicken breast (raw)", "Onions, raw"… Grams are most accurate.</p>
        <div class="form-grid" style="margin-top:16px">
          <label class="field"><span>Servings it made</span><input id="rc-serv" type="number" inputmode="decimal" min="1" step="1" value="${state.servings}"></label>
          <label class="field"><span>Cooked weight (optional)</span><div class="input-suffix"><input id="rc-w" type="number" inputmode="decimal" value="${state.weight ?? ''}" placeholder="1200"><em>g</em></div></label>
        </div>
        <p class="tiny faint" style="margin-top:4px">Weigh the whole pot after cooking (minus the pot) to log by grams later.</p>
        <div class="card" style="margin-top:14px;background:var(--surface-2);box-shadow:none" id="rc-sum"></div>
        <p class="err" id="rc-err" style="margin-top:6px"></p>
        <div class="row" style="margin-top:10px">
          ${existing ? `<button class="btn danger" id="rc-del">${icon('trash', 'ic-sm')}</button>` : ''}
          <button class="btn primary grow" id="rc-save">${existing ? 'Save recipe' : 'Save recipe'}</button>
        </div>`;

      const drawItems = () => {
        $('#rc-items', body).innerHTML = state.items.length ? `<div class="list">${state.items.map((it, i) => {
          const k = amount(it), kcal = it.per.kcal * k;
          return `<div class="list-item" data-i="${i}">
            <div class="grow" style="min-width:0"><div class="t ellipsis">${esc(it.name)}</div><div class="s">${fmt(kcal)} kcal · P ${fmt(it.per.protein * k, 1)} g</div></div>
            <input data-f="qty" type="number" inputmode="decimal" value="${it.qty}" style="width:74px;min-height:36px;text-align:center">
            ${it.per.g ? `<select data-f="unit" style="width:auto;min-height:36px;padding:4px 6px"><option value="g" ${it.unit === 'g' ? 'selected' : ''}>g</option><option value="serving" ${it.unit !== 'g' ? 'selected' : ''}>× ${esc(it.per.serving).slice(0, 14)}</option></select>`
              : `<span class="tiny faint" style="width:60px">× ${esc(it.per.serving).slice(0, 12)}</span>`}
            <button class="btn ghost sm icon" data-del="${i}" aria-label="Remove">${icon('x', 'ic-sm')}</button></div>`;
        }).join('')}</div>` : `<p class="small muted">No ingredients yet. Search below to add them.</p>`;
        drawSum();
      };
      const drawSum = () => {
        const t = sum(state.items), n = Math.max(1, num($('#rc-serv', body).value) || 1), w = num($('#rc-w', body).value);
        $('#rc-sum', body).innerHTML = state.items.length ? `
          <div class="row between"><span class="eyebrow">Per serving (1 of ${fmt(n)})</span>${w ? `<span class="tiny muted">≈ ${fmt(w / n)} g</span>` : ''}</div>
          <div class="mid" style="margin-top:8px">${fmt(t.kcal / n)}<span class="unit">kcal</span></div>
          <div class="small muted" style="margin-top:4px">P ${fmt(t.protein / n, 1)} g · C ${fmt(t.carbs / n, 1)} g · F ${fmt(t.fat / n, 1)} g</div>
          <div class="tiny faint" style="margin-top:8px">Whole recipe: ${fmt(t.kcal)} kcal${w ? ` · ${fmt(t.kcal / w * 100)} kcal per 100 g` : ''}</div>`
          : `<p class="small muted">The totals appear here as you add ingredients.</p>`;
      };

      const q = $('#rc-q', body), res = $('#rc-results', body);
      let shown = [];
      const drawResults = () => {
        const query = q.value.trim().toLowerCase();
        if (!query) { res.innerHTML = ''; return; }
        shown = search(query, custom, []).slice(0, 8);
        res.innerHTML = shown.length ? `<div class="list" style="margin-top:4px">${shown.map((f, i) => `<div class="list-item tap" data-pick="${i}">
            <div class="grow" style="min-width:0"><div class="t ellipsis">${esc(f.name)}</div><div class="s">${esc(f.serving)} · ${fmt(f.kcal)} kcal</div></div>${icon('plus', 'ic-sm')}</div>`).join('')}</div>`
          : `<p class="small muted" style="padding:8px 0">No match. Try a simpler word, like "onion" or "oil".</p>`;
      };
      q.addEventListener('input', debounce(drawResults, 120));
      res.addEventListener('click', e => {
        const row = e.target.closest('[data-pick]'); if (!row) return;
        const f = shown[+row.dataset.pick];
        const useGrams = !!f.g && (/\bg\b/.test(f.serving) || f.g >= 50);
        state.items.push({ name: f.name, per: perOf(f), unit: useGrams ? 'g' : 'serving', qty: useGrams ? (f.g || 100) : 1 });
        q.value = ''; res.innerHTML = ''; drawItems(); q.focus();
      });
      $('#rc-items', body).addEventListener('input', e => {
        const row = e.target.closest('[data-i]'); if (!row) return;
        const it = state.items[+row.dataset.i];
        if (e.target.dataset.f === 'qty') { it.qty = num(e.target.value) || 0; drawSum(); }
      });
      $('#rc-items', body).addEventListener('change', e => {
        const row = e.target.closest('[data-i]'); if (!row) return;
        const it = state.items[+row.dataset.i];
        if (e.target.dataset.f === 'unit') {
          // Keep the same amount when switching between grams and servings.
          const g = it.per.g;
          it.qty = e.target.value === 'g' ? Math.round(amount(it) * g) : Math.round((amount(it)) * 100) / 100;
          it.unit = e.target.value; drawItems();
        } else if (e.target.dataset.f === 'qty') drawItems();
      });
      $('#rc-items', body).addEventListener('click', e => {
        const d = e.target.closest('[data-del]'); if (!d) return;
        state.items.splice(+d.dataset.del, 1); drawItems();
      });
      $('#rc-serv', body).oninput = drawSum;
      $('#rc-w', body).oninput = drawSum;
      drawItems();

      $('#rc-save', body).onclick = async () => {
        const name = $('#rc-name', body).value.trim();
        const n = num($('#rc-serv', body).value), w = num($('#rc-w', body).value);
        if (!name) { $('#rc-err', body).textContent = 'Give the recipe a name'; return; }
        if (!state.items.length) { $('#rc-err', body).textContent = 'Add at least one ingredient'; return; }
        if (!n || n <= 0) { $('#rc-err', body).textContent = 'Enter how many servings it made'; return; }
        const t = sum(state.items);
        const r1 = v => Math.round(v * 10) / 10;
        const rec = await db.put({
          ...(existing || {}), id: existing?.id || uid('cf-rc-'), type: 'cfood', name,
          serving: w ? `1 serving (≈${Math.round(w / n)} g)` : `1 serving (1/${n} of recipe)`, g: w ? Math.round(w / n) : null,
          kcal: Math.round(t.kcal / n), protein: r1(t.protein / n), carbs: r1(t.carbs / n), fat: r1(t.fat / n),
          recipe: { servings: n, weight: w || null, items: state.items },
        });
        toast(existing ? 'Recipe updated' : 'Recipe saved to your foods');
        close({ ...rec, src: 'cfood' });
      };
      const del = $('#rc-del', body);
      if (del) del.onclick = async () => {
        if (await confirmSheet(`Delete the recipe "${existing.name}"? Meals you already logged keep their numbers.`)) { await db.remove(existing.id); toast('Recipe deleted'); close(null); }
      };
    },
  });
}
