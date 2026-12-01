// AI helpers: meal scanning and weekly coaching.
// Three providers, picked in Settings:
//   copy      – free: LeanLog copies a prompt, you paste it (and the photo) into any AI chat app,
//               then paste the reply back. No key, nothing leaves the app on its own.
//   gemini    – Google Gemini API with your own key (has a free tier; on the free tier Google
//               may use requests to improve its products). Called straight from the browser.
//   anthropic – Claude API with your own key, through the official SDK, straight from the browser.
// Keys are stored only on this device (IndexedDB "kv" store) and are never synced or backed up.
import * as db from './db.js';

export const PROVIDERS = {
  copy: { label: 'Copy and paste (free)', needsKey: false },
  gemini: { label: 'Google Gemini (free tier available)', needsKey: true, keyUrl: 'https://aistudio.google.com/apikey', defaultModel: 'gemini-3.8-flash' },
  anthropic: { label: 'Anthropic Claude (paid)', needsKey: true, keyUrl: 'https://console.anthropic.com/settings/keys', defaultModel: 'claude-opus-5-5' },
};
export const CLAUDE_MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5 · most accurate · ~₹2.5 per photo'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5 · ~₹1.3 per photo'],
  ['claude-haiku-5-5', 'Claude Haiku 5.5 · cheapest · under ₹0.1 per photo'],
];
const ANTHROPIC_SDK = 'https://esm.sh/@anthropic-ai/sdk@1.14.0';

export async function getAiSettings() {
  return { provider: 'copy', geminiModel: PROVIDERS.gemini.defaultModel, claudeModel: PROVIDERS.anthropic.defaultModel, ...(await db.kvGet('ai', {})) };
}
export async function saveAiSettings(s) { await db.kvSet('ai', s); }
export async function getKey(provider) { return db.kvGet('aiKey-' + provider, ''); }
export async function setKey(provider, key) { await db.kvSet('aiKey-' + provider, (key || '').trim()); }

// ---------- prompts ----------
const FOOD_SYSTEM = `You are a nutrition assistant for an Indian user tracking fat loss.
Identify every food and drink in the meal and estimate the portion and nutrition of each.
- Think in Indian home and restaurant portions: roti/chapati count, katori (~150 g) of dal or sabzi, cups of cooked rice, pieces.
- Include visible or typical cooking fat (ghee, oil, butter, cream) in each dish's numbers; restaurant food usually has more.
- If the user gives a description, trust it over what the photo suggests.
- Be realistic, not optimistic: people underestimate portions.
- Calories in kcal; protein, carbs and fat in grams. Round grams to whole numbers, macros to 1 decimal.
- confidence: "high", "medium" or "low" for each item.
- notes: one short sentence, e.g. what you were unsure about. Empty string if nothing.`;

const FOOD_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' }, portion: { type: 'string' }, grams: { type: 'number' },
          kcal: { type: 'number' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['name', 'portion', 'grams', 'kcal', 'protein', 'carbs', 'fat', 'confidence'],
        additionalProperties: false,
      },
    },
    notes: { type: 'string' },
  },
  required: ['items', 'notes'],
  additionalProperties: false,
};

const FOOD_FORMAT_HINT = `Reply with only this JSON inside a \`\`\`json code block, and nothing else:
{"items":[{"name":"Dal makhani","portion":"1 katori","grams":150,"kcal":270,"protein":9,"carbs":22,"fat":16,"confidence":"medium"}],"notes":""}`;

const COACH_SYSTEM = `You are a supportive, evidence-based fat-loss coach reviewing one week of a client's own tracking data.
The client is in India; suggest foods and habits that fit Indian meals.
Write in plain, friendly English, speaking to the client as "you". Keep it under 250 words.
Structure:
1. One or two sentences on how the week went overall.
2. "What went well": 2-3 bullets.
3. "Focus for next week": 2-3 specific, doable actions (with numbers where useful).
4. If the data suggests changing the calorie target, say so with a number and why; otherwise say the target looks right.
Base everything on the numbers given. If data is missing, say what to log next week instead of guessing.
Never recommend below 1,200 kcal (women) or 1,500 kcal (men), or losing more than 1% of body weight a week.
Not medical advice: suggest a doctor for anything medical.`;

export function foodPrompt(description) {
  return `${description ? `Meal description: ${description}\n` : ''}Estimate the nutrition for this meal.`;
}
/** The full prompt used in copy-and-paste mode (system text + format instructions). */
export function foodCopyPrompt(description, hasPhoto) {
  return `${FOOD_SYSTEM}\n\n${hasPhoto ? 'The meal photo is attached.\n' : ''}${foodPrompt(description)}\n\n${FOOD_FORMAT_HINT}`;
}
export function coachCopyPrompt(summary) { return `${COACH_SYSTEM}\n\n${summary}`; }

// ---------- parsing ----------
/** Pull the first JSON object out of an AI reply (handles ```json fences and chatty text). */
export function parseFoodReply(text) {
  if (!text || !text.trim()) throw new Error('The reply is empty.');
  // Chat apps often mangle JSON when you copy it: markdown escapes (\[ \] \_ \*), curly quotes,
  // non-breaking spaces and trailing commas. Undo those before parsing.
  const cleaned = text
    .replace(/```(?:json)?/gi, '')
    .replace(/\\([[\]{}_*#()~`>!|+\-.])/g, '$1')
    .replace(/[“”„″]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[   ]/g, ' ')
    .replace(/,\s*([}\]])/g, '$1');
  const tryParse = s => { try { return JSON.parse(s); } catch { return null; } };
  let obj = null;
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) obj = tryParse(cleaned.slice(start, end + 1));
  if (!obj) {
    const a = cleaned.indexOf('['), b = cleaned.lastIndexOf(']');
    if (a >= 0 && b > a) { const arr = tryParse(cleaned.slice(a, b + 1)); if (Array.isArray(arr)) obj = { items: arr }; }
  }
  if (!obj) {
    // Last resort: pick out each {"name": ...} object one by one.
    const items = (cleaned.match(/\{[^{}]*"name"[^{}]*\}/g) || []).map(tryParse).filter(Boolean);
    if (items.length) obj = { items };
  }
  if (obj && !Array.isArray(obj.items) && obj.name) obj = { items: [obj] };
  if (!obj || !Array.isArray(obj.items)) throw new Error("Couldn't find the food list in that reply. Copy the whole reply, including the { } brackets.");
  const n = v => { const x = parseFloat(v); return isFinite(x) && x >= 0 ? x : 0; };
  const items = obj.items.filter(i => i && i.name).map(i => ({
    name: String(i.name).slice(0, 80), portion: String(i.portion || '1 serving').slice(0, 40), grams: Math.round(n(i.grams)) || null,
    kcal: Math.round(n(i.kcal)), protein: Math.round(n(i.protein) * 10) / 10, carbs: Math.round(n(i.carbs) * 10) / 10, fat: Math.round(n(i.fat) * 10) / 10,
    confidence: ['high', 'medium', 'low'].includes(i.confidence) ? i.confidence : 'medium',
  }));
  if (!items.length) throw new Error('The reply had no food items.');
  return { items, notes: String(obj.notes || '').slice(0, 300) };
}

// ---------- image prep ----------
/** Shrinks a photo to ~1024 px (fewer tokens, faster) and returns {base64, mime, blob}. */
export async function prepImage(file, max = 1024) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
    const base64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    return { base64, mime: 'image/jpeg', blob };
  } finally { URL.revokeObjectURL(url); }
}

// ---------- providers ----------
async function callGemini({ key, model, system, text, image, schema }) {
  const input = [{ type: 'text', text }];
  if (image) input.push({ type: 'image', data: image.base64, mime_type: image.mime });
  const body = { model, system_instruction: system, input };
  if (schema) body.response_format = { type: 'text', mime_type: 'application/json', schema };
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
  const raw = await r.text();
  let j; try { j = JSON.parse(raw); } catch { j = null; }
  if (!r.ok) {
    const err = (Array.isArray(j) ? j[0] : j)?.error;
    const msg = err?.message || raw.slice(0, 200);
    if (r.status === 400 && /API key/i.test(msg)) throw new Error('Gemini says the API key is not valid. Check it in Settings.');
    if (r.status === 429) throw new Error('Gemini free-tier limit reached for now. Try again later, or use copy and paste.');
    if (r.status === 404) throw new Error(`Gemini doesn't recognise the model "${model}". Change it in Settings.`);
    throw new Error(`Gemini error ${r.status}: ${msg}`);
  }
  if (j?.errors?.length) throw new Error('Gemini: ' + (j.errors[0].message || 'request failed'));
  // Text lives in steps[] → model_output → content[] → text.
  const texts = [];
  for (const st of j?.steps || []) if (st.type === 'model_output') for (const c of st.content || []) if (c.type === 'text' && c.text) texts.push(c.text);
  const out = texts.join('\n') || j?.output_text || '';
  if (!out) throw new Error(`Gemini returned no text (status: ${j?.status || 'unknown'}).`);
  return out;
}

let sdkPromise = null;
async function callClaude({ key, model, system, text, image, schema, effort }) {
  sdkPromise = sdkPromise || import(ANTHROPIC_SDK);
  const { default: Anthropic } = await sdkPromise;
  // The key belongs to the person using this browser; it is never shipped in the app's code.
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
  const content = [];
  if (image) content.push({ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } });
  content.push({ type: 'text', text });
  const params = {
    model, max_tokens: 16000, system,
    messages: [{ role: 'user', content }],
    output_config: { ...(effort ? { effort } : {}), ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
  };
  let response;
  try {
    if (model === 'claude-haiku-5-5') {
      response = await client.messages.create(params); // Haiku has no server-side fallback
    } else {
      // If a safety check declines (very unlikely for food), the API retries on a suitable model.
      response = await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Claude says the API key is not valid. Check it in Settings.');
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error("This Claude key isn't allowed to use that model.");
    if (e instanceof Anthropic.RateLimitError) throw new Error('Claude rate limit reached. Wait a minute and try again.');
    if (e instanceof Anthropic.BadRequestError && /credit/i.test(e.message)) throw new Error('Your Anthropic account is out of credit. Top up at console.anthropic.com.');
    if (e instanceof Anthropic.APIConnectionError) throw new Error("Couldn't reach Claude. Check your internet.");
    if (e instanceof Anthropic.APIError) throw new Error('Claude error: ' + e.message);
    throw e;
  }
  if (response.stop_reason === 'refusal') throw new Error("Claude declined this request. Try describing the meal in words instead.");
  const out = response.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  if (!out) throw new Error(response.stop_reason === 'max_tokens' ? 'The reply was cut off. Try again.' : 'Claude returned no text.');
  return out;
}

async function run({ system, text, image, schema, effort }) {
  const s = await getAiSettings();
  if (s.provider === 'copy') throw new Error('copy-mode');
  const key = await getKey(s.provider);
  if (!key) throw new Error(`Add your ${s.provider === 'gemini' ? 'Gemini' : 'Claude'} API key in Settings → AI assistant.`);
  if (s.provider === 'gemini') {
    const args = { key, model: s.geminiModel || PROVIDERS.gemini.defaultModel, system, text, image, schema };
    try { return await callGemini(args); } catch (e) {
      // If the model rejects the JSON schema itself, retry without it: the prompt also asks for JSON.
      if (schema && /Gemini error 400/.test(e.message) && /schema|response_format/i.test(e.message)) return callGemini({ ...args, schema: null });
      throw e;
    }
  }
  return callClaude({ key, model: s.claudeModel || PROVIDERS.anthropic.defaultModel, system, text, image, schema, effort });
}

/** Scan a meal (photo and/or description) → {items, notes}. */
export async function scanMeal({ image, description }) {
  const reply = await run({ system: FOOD_SYSTEM, text: foodPrompt(description) + '\n\n' + FOOD_FORMAT_HINT, image, schema: FOOD_SCHEMA, effort: 'low' });
  return parseFoodReply(reply);
}

// ---------- "What can I eat?" ----------
const IDEAS_SYSTEM = `You suggest what an Indian user tracking fat loss could eat next, to fit what's left of their day.
- Give exactly 3 different ideas that fit within the calories left and help reach the protein target.
- Prefer simple, realistic Indian options they can make or buy now; reuse foods they already eat when it fits.
- Respect the meal (breakfast, lunch, snacks, dinner) and time of day.
- Each idea lists its foods with a portion (katori, roti count, grams, pieces) and calories and protein per food.
- If very few calories are left, suggest light, filling, high-protein options.
- "why": one short sentence on why it fits (for example "high protein, keeps you 150 kcal under").`;

const IDEAS_SCHEMA = {
  type: 'object',
  properties: {
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' }, why: { type: 'string' },
          items: { type: 'array', items: { type: 'object', properties: {
            name: { type: 'string' }, portion: { type: 'string' }, kcal: { type: 'number' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' },
          }, required: ['name', 'portion', 'kcal', 'protein', 'carbs', 'fat'], additionalProperties: false } },
        },
        required: ['title', 'why', 'items'], additionalProperties: false,
      },
    },
  },
  required: ['ideas'], additionalProperties: false,
};
const IDEAS_FORMAT_HINT = `Reply with only this JSON inside a \`\`\`json code block, and nothing else:
{"ideas":[{"title":"Paneer bhurji with roti","why":"35 g protein, fits with 120 kcal to spare","items":[{"name":"Paneer bhurji","portion":"1 katori (120 g)","kcal":260,"protein":15,"carbs":6,"fat":20},{"name":"Roti","portion":"1 medium","kcal":110,"protein":3,"carbs":19,"fat":2.5}]}]}`;

export function ideasPrompt(ctx) {
  return `Meal: ${ctx.meal}. Time: ${ctx.time}.
Calories left today: ${Math.round(ctx.kcalLeft)} kcal. Protein still needed: ${Math.max(0, Math.round(ctx.proteinLeft))} g.
Already eaten today: ${ctx.eaten || 'nothing yet'}.
Foods they often eat: ${ctx.usual || 'unknown'}.${ctx.note ? `\nPreference: ${ctx.note}` : ''}`;
}
export function ideasCopyPrompt(ctx) { return `${IDEAS_SYSTEM}\n\n${ideasPrompt(ctx)}\n\n${IDEAS_FORMAT_HINT}`; }

export function parseIdeasReply(text) {
  const obj = parseLooseJson(text);
  const list = Array.isArray(obj?.ideas) ? obj.ideas : Array.isArray(obj) ? obj : null;
  if (!list) throw new Error("Couldn't find the ideas in that reply. Copy the whole reply, including the { } brackets.");
  const n = v => { const x = parseFloat(v); return isFinite(x) && x >= 0 ? x : 0; };
  const ideas = list.filter(i => i && Array.isArray(i.items) && i.items.length).slice(0, 5).map(i => ({
    title: String(i.title || 'Idea').slice(0, 80), why: String(i.why || '').slice(0, 160),
    items: i.items.filter(x => x && x.name).map(x => ({ name: String(x.name).slice(0, 80), portion: String(x.portion || '1 serving').slice(0, 40),
      kcal: Math.round(n(x.kcal)), protein: Math.round(n(x.protein) * 10) / 10, carbs: Math.round(n(x.carbs) * 10) / 10, fat: Math.round(n(x.fat) * 10) / 10 })),
  }));
  if (!ideas.length) throw new Error('The reply had no meal ideas.');
  return ideas;
}

export async function suggestMeals(ctx) {
  const reply = await run({ system: IDEAS_SYSTEM, text: ideasPrompt(ctx) + '\n\n' + IDEAS_FORMAT_HINT, schema: IDEAS_SCHEMA, effort: 'low' });
  return parseIdeasReply(reply);
}

/** Clean up JSON that chat apps mangle on copy, then parse the first object or array in it. */
export function parseLooseJson(text) {
  if (!text || !text.trim()) throw new Error('The reply is empty.');
  const cleaned = text
    .replace(/```(?:json)?/gi, '')
    .replace(/\\([[\]{}_*#()~`>!|+\-.])/g, '$1')
    .replace(/[“”„″]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[   ]/g, ' ')
    .replace(/,\s*([}\]])/g, '$1');
  const tryParse = s => { try { return JSON.parse(s); } catch { return null; } };
  const a = cleaned.indexOf('{'), b = cleaned.lastIndexOf('}');
  let obj = a >= 0 && b > a ? tryParse(cleaned.slice(a, b + 1)) : null;
  if (!obj) { const c = cleaned.indexOf('['), d = cleaned.lastIndexOf(']'); if (c >= 0 && d > c) obj = tryParse(cleaned.slice(c, d + 1)); }
  return obj;
}

/** Weekly coaching text from a plain-text summary of the week. */
export async function coachWeek(summary) {
  return run({ system: COACH_SYSTEM, text: summary });
}

/** Cheap connectivity check for the Settings "Test" button. */
export async function testProvider() {
  const out = await run({ system: 'Reply with exactly: OK', text: 'Say OK.', effort: 'low' });
  return out.trim().slice(0, 40);
}

/** Minimal, safe rendering of AI text: paragraphs, bullets and **bold** only. */
export function renderAiText(text, esc) {
  const lines = String(text).replace(/\r/g, '').split('\n');
  let html = '', inList = false;
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  for (const raw of lines) {
    const l = raw.trim();
    const bullet = l.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) { if (!inList) { html += '<ul style="margin:4px 0 8px;padding-left:18px">'; inList = true; } html += `<li style="margin-bottom:4px">${inline(bullet[1])}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (!l) continue;
    const h = l.match(/^#{1,4}\s+(.*)$/);
    html += h ? `<p style="font-weight:600;margin:10px 0 4px">${inline(h[1])}</p>` : `<p style="margin:0 0 8px">${inline(l)}</p>`;
  }
  if (inList) html += '</ul>';
  return html;
}
