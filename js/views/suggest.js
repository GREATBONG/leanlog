// "What can I eat?" — fits the rest of your day.
//  1. Quick picks: foods and recipes you already eat that fit your calories left, best protein first (instant, offline).
//  2. AI ideas: 3 meal ideas from your AI assistant (copy-and-paste, Gemini or Claude), each loggable in one tap.
import * as db from '../db.js';
import * as AI from '../ai.js';
import { $, esc, fmt, sheet, toast, uid, icon, addDays } from '../util.js';
import { sumNutrients } from '../calc.js';
import { MEALS, buildRecents } from './food.js';

function mealNow() {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'snacks' : 'dinner';
}

export async function suggestSheet(date, onDone) {
  const [profile, todays, recentRows, custom, settings] = await Promise.all([
    db.getProfile(), db.list('food', date, date), db.list('food', addDays(date, -60), date), db.list('cfood'), AI.getAiSettings(),
  ]);
  const tot = sumNutrients(todays);
  const kcalLeft = (profile.kcalTarget || 2000) - tot.kcal;
  const proLeft = (profile.proteinTarget || 0) - tot.protein;
  let meal = mealNow();
  const copyMode = settings.provider === 'copy';

  // Quick picks: things you actually eat that fit, ranked by protein per calorie and how often you have them.
  const freq = {};
  for (const e of recentRows) freq[e.name.toLowerCase()] = (freq[e.name.toLowerCase()] || 0) + 1;
  const pool = [...custom.filter(f => f.recipe).map(f => ({ ...f, src: 'cfood' })), ...buildRecents(recentRows)];
  const seen = new Set();
  const picks = pool.filter(f => {
    const k = f.name.toLowerCase();
    if (seen.has(k) || !f.kcal) return false; seen.add(k);
    return f.kcal >= 60 && f.kcal <= Math.max(150, kcalLeft * 0.9);
  }).map(f => ({ f, score: (f.protein * 4) / f.kcal * 10 + Math.min(5, freq[f.name.toLowerCase()] || 0) * 0.4 }))
    .sort((a, b) => b.score - a.score).slice(0, 6).map(x => x.f);

  const usual = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([n]) => n).join(', ');
  const eaten = todays.map(e => e.name).join(', ');
  const ctx = () => ({
    meal: MEALS.find(m => m[0] === meal)[1], time: new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }),
    kcalLeft: Math.max(0, kcalLeft), proteinLeft: proLeft, eaten, usual, note: $('#sg-note')?.value.trim(),
  });

  let added = false;
  await sheet({
    title: 'What can I eat?',
    full: true,
    render(body, close) {
      body.innerHTML = `
        <div class="card" style="box-shadow:none;background:var(--surface)">
          <div class="row between" style="align-items:flex-end">
            <div><div class="eyebrow">${kcalLeft >= 0 ? 'Calories left' : 'Over target'}</div><div class="hero" style="font-size:44px;margin-top:8px">${fmt(Math.abs(kcalLeft))}</div></div>
            <div style="text-align:right"><div class="eyebrow">Protein to go</div><div class="mid" style="margin-top:8px">${fmt(Math.max(0, proLeft))}<span class="unit">g</span></div></div>
          </div>
        </div>
        <div class="row between" style="margin:14px 0 6px"><span class="label">For</span>
          <select id="sg-meal" style="width:auto">${MEALS.map(([k, l]) => `<option value="${k}" ${k === meal ? 'selected' : ''}>${l}</option>`).join('')}</select></div>

        ${kcalLeft < 100 ? `<div class="notice info" style="margin:8px 0">You're at your target for today. If you're hungry: cucumber or salad, buttermilk, a boiled egg or green tea.</div>` : ''}

        <div class="label" style="margin:14px 0 6px">From foods you eat</div>
        ${picks.length ? `<div class="list">${picks.map((f, i) => `<div class="list-item">
            <div class="grow" style="min-width:0"><div class="t ellipsis">${esc(f.name)}</div><div class="s">${esc(f.serving)} · ${fmt(f.kcal)} kcal · ${fmt(f.protein, 1)} g protein</div></div>
            <button class="btn sm" data-pick="${i}">${icon('plus', 'ic-sm')} Add</button></div>`).join('')}</div>`
          : `<p class="small muted">Log a few days of food and your best-fitting regulars show up here.</p>`}

        <div class="label" style="margin:20px 0 6px">${icon('star', 'ic-sm')} AI meal ideas</div>
        <input id="sg-note" placeholder="Optional: vegetarian, no rice, eating out, 10 minutes to cook…">
        ${copyMode ? `
          <ol class="small" style="padding-left:18px;margin:10px 0 0;line-height:1.7">
            <li><button class="btn sm" id="sg-copy">${icon('copy', 'ic-sm')} Copy prompt</button></li>
            <li>Paste it into Claude, ChatGPT or Gemini</li>
            <li>Paste the reply here:</li>
          </ol>
          <textarea id="sg-reply" rows="4" style="margin-top:6px;font-family:var(--mono);font-size:12px" placeholder='{"ideas":[...]}'></textarea>
          <button class="btn primary block" id="sg-read" style="margin-top:8px">Show ideas</button>`
          : `<button class="btn primary block" id="sg-go" style="margin-top:10px">${icon('star', 'ic-sm')} Get 3 ideas</button>`}
        <p class="err" id="sg-err" style="margin-top:6px"></p>
        <div id="sg-ideas"></div>`;

      $('#sg-meal', body).onchange = e => { meal = e.target.value; };
      const err = t => { $('#sg-err', body).textContent = t; };

      body.addEventListener('click', async e => {
        const p = e.target.closest('[data-pick]');
        if (p) {
          const f = picks[+p.dataset.pick];
          await db.put({ id: uid('f-'), type: 'food', date, meal, name: f.name, brand: f.brand || null, src: f.src === 'recent' ? 'lib' : f.src, qty: 1, unit: 'serving',
            per: { serving: f.serving, g: f.g || null, kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat },
            kcal: Math.round(f.kcal), protein: f.protein, carbs: f.carbs, fat: f.fat });
          added = true; p.disabled = true; p.innerHTML = `${icon('check', 'ic-sm')} Added`;
          toast(`Added ${f.name}`);
          return;
        }
        const lg = e.target.closest('[data-log]');
        if (lg) {
          const idea = shownIdeas[+lg.dataset.log];
          for (const it of idea.items) {
            await db.put({ id: uid('f-'), type: 'food', date, meal, name: it.name, src: 'ai', qty: 1, unit: 'serving',
              per: { serving: it.portion, g: null, kcal: it.kcal, protein: it.protein, carbs: it.carbs, fat: it.fat },
              kcal: it.kcal, protein: it.protein, carbs: it.carbs, fat: it.fat });
          }
          added = true; toast(`Logged ${idea.title}`); close(true);
        }
      });

      let shownIdeas = [];
      const showIdeas = ideas => {
        shownIdeas = ideas;
        $('#sg-ideas', body).innerHTML = ideas.map((idea, i) => {
          const t = idea.items.reduce((a, x) => ({ kcal: a.kcal + x.kcal, p: a.p + x.protein }), { kcal: 0, p: 0 });
          return `<div class="card" style="margin-top:10px">
            <div class="row between" style="align-items:flex-start"><h3 style="font-size:16px">${esc(idea.title)}</h3><span class="pill ${t.kcal <= Math.max(0, kcalLeft) ? 'good' : 'warn'}">${fmt(t.kcal)} kcal</span></div>
            ${idea.why ? `<p class="small muted" style="margin-top:4px">${esc(idea.why)}</p>` : ''}
            <div class="list" style="margin-top:6px">${idea.items.map(x => `<div class="list-item"><div class="grow"><div class="t">${esc(x.name)}</div><div class="s">${esc(x.portion)}</div></div><span class="small num">${fmt(x.kcal)} · P ${fmt(x.protein)}</span></div>`).join('')}</div>
            <div class="row between" style="margin-top:8px"><span class="small muted">${fmt(t.p)} g protein</span><button class="btn sm primary" data-log="${i}">Log this</button></div>
          </div>`;
        }).join('');
      };

      if (copyMode) {
        $('#sg-copy', body).onclick = async () => {
          const text = AI.ideasCopyPrompt(ctx());
          try { await navigator.clipboard.writeText(text); toast('Prompt copied. Paste it into your AI app.'); }
          catch { $('#sg-reply', body).value = text; toast("Couldn't copy automatically. Copy the prompt from the box, then replace it with the reply."); }
        };
        $('#sg-read', body).onclick = () => { try { err(''); showIdeas(AI.parseIdeasReply($('#sg-reply', body).value)); } catch (e2) { err(e2.message); } };
      } else {
        $('#sg-go', body).onclick = async () => {
          const b = $('#sg-go', body); b.disabled = true; b.textContent = 'Thinking… (5–20 s)'; err('');
          try { showIdeas(await AI.suggestMeals(ctx())); b.textContent = 'Get 3 more'; }
          catch (e2) { err(e2.message); b.innerHTML = `${icon('star', 'ic-sm')} Try again`; }
          b.disabled = false;
        };
      }
    },
  });
  if (added && onDone) onDone();
}
