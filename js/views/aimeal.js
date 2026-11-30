// AI meal scanner: photo and/or description → editable list of foods → add to a meal.
// Works with any provider from Settings → AI assistant (copy-and-paste is the free default).
import * as db from '../db.js';
import * as AI from '../ai.js';
import { $, esc, fmt, sheet, toast, num, uid, icon } from '../util.js';
import { MEALS } from './food.js';

export async function aiMealSheet(date, meal, onDone) {
  const settings = await AI.getAiSettings();
  const copyMode = settings.provider === 'copy';
  let file = null, image = null;

  return sheet({
    title: 'AI meal scan',
    full: true,
    render(body, close) {
      const step1 = () => {
        body.innerHTML = `
          <label class="btn block" style="min-height:120px;flex-direction:column;border-style:dashed" id="am-pick">
            <img id="am-prev" alt="" style="max-height:220px;max-width:100%;border-radius:8px;display:none">
            <span id="am-pick-t">${icon('camera')} Take or choose a meal photo</span>
            <span class="tiny faint" id="am-pick-s">Optional if you describe the meal below</span>
            <input type="file" accept="image/*" capture="environment" id="am-file" hidden>
          </label>
          <label class="field" style="margin-top:12px"><span>Describe it (optional, but improves accuracy)</span>
            <textarea id="am-desc" rows="2" placeholder="2 rotis, 1 katori dal makhani, cucumber salad. Cooked with 1 tsp ghee."></textarea></label>
          ${copyMode ? `
            <div class="notice info" style="margin-top:12px">Copy-and-paste mode (free). Change it in Settings → AI assistant.</div>
            <ol class="small" style="padding-left:18px;margin:10px 0 0;line-height:1.7">
              <li><button class="btn sm" id="am-copy">${icon('copy', 'ic-sm')} Copy prompt</button></li>
              <li>Open Claude, ChatGPT or Gemini, paste the prompt and attach the photo${'share' in navigator ? ` <button class="btn sm" id="am-share">Share photo</button>` : ''}</li>
              <li>Copy the AI's whole reply and paste it here:</li>
            </ol>
            <textarea id="am-reply" rows="5" placeholder='{"items":[...]}' style="margin-top:6px;font-family:var(--mono);font-size:12px"></textarea>
            <p class="err" id="am-err" style="margin-top:6px"></p>
            <button class="btn primary block" id="am-read" style="margin-top:8px">Read reply</button>`
          : `<p class="err" id="am-err" style="margin-top:8px"></p>
            <button class="btn primary block" id="am-go" style="margin-top:12px">${icon('star', 'ic-sm')} Analyse meal</button>
            <p class="tiny faint" style="margin-top:6px;text-align:center">Uses ${esc(AI.PROVIDERS[settings.provider].label.replace(/ \(.*\)/, ''))}. The photo is sent only for this request.</p>`}`;
        const err = t => { $('#am-err', body).textContent = t; };
        $('#am-file', body).onchange = async e => {
          file = e.target.files[0]; if (!file) return;
          try {
            image = await AI.prepImage(file);
            const prev = $('#am-prev', body); prev.src = URL.createObjectURL(image.blob); prev.style.display = 'block';
            $('#am-pick-t', body).textContent = 'Change photo'; $('#am-pick-s', body).textContent = '';
            err('');
          } catch { err("Couldn't read that photo. Try another."); }
        };
        const desc = () => $('#am-desc', body).value.trim();
        if (copyMode) {
          $('#am-copy', body).onclick = async () => {
            const text = AI.foodCopyPrompt(desc(), !!image);
            try { await navigator.clipboard.writeText(text); toast('Prompt copied. Paste it into your AI app.'); }
            catch { $('#am-reply', body).value = text; toast("Couldn't copy automatically. The prompt is in the box below: copy it from there."); }
          };
          const share = $('#am-share', body);
          if (share) share.onclick = async () => {
            if (!image) { err('Choose a photo first.'); return; }
            const f = new File([image.blob], 'meal.jpg', { type: 'image/jpeg' });
            try {
              if (navigator.canShare && !navigator.canShare({ files: [f] })) throw new Error('no-file-share');
              await navigator.share({ files: [f] });
            } catch (e) { if (e.name !== 'AbortError') err("This browser can't share the photo. Attach it from your gallery in the AI app instead."); }
          };
          $('#am-read', body).onclick = () => {
            try { review(AI.parseFoodReply($('#am-reply', body).value)); } catch (e) { err(e.message); }
          };
        } else {
          $('#am-go', body).onclick = async () => {
            if (!image && !desc()) { err('Add a photo or describe the meal.'); return; }
            const b = $('#am-go', body); b.disabled = true; b.textContent = 'Analysing… (5–20 s)'; err('');
            try { review(await AI.scanMeal({ image, description: desc() })); }
            catch (e) { err(e.message); b.disabled = false; b.innerHTML = `${icon('star', 'ic-sm')} Try again`; }
          };
        }
      };

      const review = ({ items, notes }) => {
        const rows = items.map(i => ({ ...i, on: true }));
        const draw = () => {
          const t = rows.filter(r => r.on).reduce((a, r) => ({ kcal: a.kcal + r.kcal, p: a.p + r.protein }), { kcal: 0, p: 0 });
          body.innerHTML = `
            <p class="small muted" style="margin-bottom:8px">Check and adjust: AI estimates can be off, especially portions and oil.</p>
            ${notes ? `<div class="notice" style="margin-bottom:10px">${esc(notes)}</div>` : ''}
            <div id="am-rows">${rows.map((r, i) => `
              <div class="ex" data-r="${i}" style="${r.on ? '' : 'opacity:.5'}">
                <div class="row"><input type="checkbox" data-f="on" ${r.on ? 'checked' : ''} style="width:20px;min-height:0;flex:none" aria-label="Include">
                  <input data-f="name" value="${esc(r.name)}" class="grow" style="font-weight:600">
                  <span class="pill ${r.confidence === 'high' ? 'good' : r.confidence === 'low' ? 'warn' : ''}" title="AI confidence">${esc(r.confidence)}</span></div>
                <div class="grid3" style="margin-top:6px;grid-template-columns:2fr 1fr 1fr">
                  <label class="field"><span>Portion</span><input data-f="portion" value="${esc(r.portion)}"></label>
                  <label class="field"><span>Grams</span><input data-f="grams" type="number" inputmode="decimal" value="${r.grams ?? ''}"></label>
                  <label class="field"><span>kcal</span><input data-f="kcal" type="number" inputmode="decimal" value="${r.kcal}"></label>
                </div>
                <div class="grid3" style="margin-top:6px">
                  <label class="field"><span>Protein g</span><input data-f="protein" type="number" inputmode="decimal" value="${r.protein}"></label>
                  <label class="field"><span>Carbs g</span><input data-f="carbs" type="number" inputmode="decimal" value="${r.carbs}"></label>
                  <label class="field"><span>Fat g</span><input data-f="fat" type="number" inputmode="decimal" value="${r.fat}"></label>
                </div>
              </div>`).join('')}</div>
            <div class="row between" style="margin-top:12px"><span class="mid num" id="am-tot">${fmt(t.kcal)} kcal · ${fmt(t.p)} g protein</span>
              <select id="am-meal" style="width:auto">${MEALS.map(([k, l]) => `<option value="${k}" ${k === meal ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
            <div class="row" style="margin-top:12px"><button class="btn" id="am-back">Back</button>
              <button class="btn primary grow" id="am-add">Add ${rows.filter(r => r.on).length} item${rows.filter(r => r.on).length === 1 ? '' : 's'}</button></div>`;
          $('#am-back', body).onclick = step1;
          $('#am-add', body).onclick = async () => {
            const chosen = rows.filter(r => r.on && r.name.trim());
            if (!chosen.length) { toast('Tick at least one item'); return; }
            const m = $('#am-meal', body).value;
            for (const r of chosen) {
              await db.put({ id: uid('f-'), type: 'food', date, meal: m, name: r.name.trim(), src: 'ai', qty: 1, unit: 'serving',
                per: { serving: r.portion || 'serving', g: r.grams || null, kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat },
                kcal: Math.round(r.kcal), protein: r.protein, carbs: r.carbs, fat: r.fat });
            }
            toast(`Added ${chosen.length} item${chosen.length > 1 ? 's' : ''}`);
            close(true); onDone && onDone();
          };
        };
        body.oninput = body.onchange = e => {
          const box = e.target.closest('[data-r]'); if (!box) return;
          const r = rows[+box.dataset.r], f = e.target.dataset.f;
          if (f === 'on') { r.on = e.target.checked; draw(); return; }
          if (f === 'name' || f === 'portion') r[f] = e.target.value;
          else if (f) r[f] = num(e.target.value) ?? 0;
          if (e.type === 'change' && f) {
            const t = rows.filter(x => x.on).reduce((a, x) => ({ kcal: a.kcal + x.kcal, p: a.p + x.protein }), { kcal: 0, p: 0 });
            $('#am-tot', body).textContent = `${fmt(t.kcal)} kcal · ${fmt(t.p)} g protein`;
          }
        };
        draw();
      };

      step1();
    },
  });
}
