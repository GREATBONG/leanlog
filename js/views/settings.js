// Settings: profile and targets, Google Drive sync, backup/restore, delete data.
import * as db from '../db.js';
import * as sync from '../sync.js';
import { CONFIG } from '../config.js';
import { $, esc, fmt, num, toast, icon, confirmSheet, downloadBlob, today as todayStr, getTheme, setTheme, sheet } from '../util.js';
import { estimateTdee, weightTrend, trendAt, targetForRate } from '../calc.js';
import * as AI from '../ai.js';
import * as Lock from '../lock.js';
import { mfpImportSheet } from './mfp.js';

const AI_HELP = {
  copy: 'No key. LeanLog copies a prompt; you paste it and the photo into any AI chat app (Claude, ChatGPT, Gemini), then paste the reply back.',
  gemini: 'One tap, inside the app. Free key from Google AI Studio with daily limits. On the free tier Google may use your requests to improve its products.',
  anthropic: 'One tap, inside the app. Pay-as-you-go: roughly ₹120–250 a month for 3 photos a day. Set a spend limit in the Anthropic console.',
};

export default async function settingsView(el) {
  const p = await db.getProfile();
  const weights = await db.list('weight');
  const tNow = trendAt(weightTrend(weights), todayStr());
  const cid = await sync.clientId();
  const connected = await sync.isConnected();
  const ai = await AI.getAiSettings();
  const reminders = await getReminders();
  const lockCfg = await Lock.lockConfig();
  const bioOk = await Lock.biometricsAvailable();

  el.innerHTML = `
    <div class="page-head"><h1>Settings</h1></div>
    <div class="desk-grid">
      <div class="col">
        <section class="card">
          <div class="card-head"><h2>Appearance</h2></div>
          <div class="row between wrap" style="gap:10px">
            <span class="small muted">Theme</span>
            <div class="seg" id="s-theme" role="radiogroup" aria-label="Theme">
              ${[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<button role="radio" data-theme-opt="${v}" aria-checked="${getTheme() === v}" class="${getTheme() === v ? 'on' : ''}">${l}</button>`).join('')}
            </div>
          </div>
          <p class="tiny faint" style="margin-top:8px">Auto follows your phone's dark mode setting.</p>
        </section>

        <section class="card">
          <div class="card-head"><h2>Your profile</h2></div>
          <div class="form-grid">
            <label class="field"><span>Sex (for body-fat maths)</span><select id="s-sex"><option value="male" ${p.sex === 'male' ? 'selected' : ''}>Male</option><option value="female" ${p.sex === 'female' ? 'selected' : ''}>Female</option></select></label>
            <label class="field"><span>Birth year</span><input id="s-by" type="number" inputmode="numeric" value="${p.birthYear ?? ''}" placeholder="2004"></label>
            <label class="field"><span>Height</span><div class="input-suffix"><input id="s-h" type="number" inputmode="decimal" value="${p.heightCm ?? ''}" placeholder="172"><em>cm</em></div></label>
            <label class="field"><span>Goal weight</span><div class="input-suffix"><input id="s-goal" type="number" inputmode="decimal" step="0.1" value="${p.goalWeight ?? ''}" placeholder="70"><em>kg</em></div></label>
            <label class="field full"><span>Journey start date</span><input id="s-start" type="date" value="${p.startDate || weights[0]?.date || todayStr()}"></label>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>Daily targets</h2><button class="btn sm" id="s-suggest">Suggest</button></div>
          <div class="form-grid">
            <label class="field"><span>Goal pace</span><select id="s-rate">${[[0.25, 'Gentle · 0.25 kg/wk'], [0.5, 'Steady · 0.5 kg/wk'], [0.75, 'Fast · 0.75 kg/wk'], [1, 'Aggressive · 1 kg/wk']].map(([v, l]) => `<option value="${v}" ${+p.goalRate === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            <label class="field"><span>Calories</span><div class="input-suffix"><input id="s-kcal" type="number" inputmode="numeric" value="${p.kcalTarget ?? ''}"><em>kcal</em></div></label>
            <label class="field"><span>Protein</span><div class="input-suffix"><input id="s-pro" type="number" inputmode="numeric" value="${p.proteinTarget ?? ''}"><em>g</em></div></label>
            <label class="field"><span>Carbs (optional)</span><div class="input-suffix"><input id="s-carb" type="number" inputmode="numeric" value="${p.carbsTarget ?? ''}"><em>g</em></div></label>
            <label class="field"><span>Fat (optional)</span><div class="input-suffix"><input id="s-fat" type="number" inputmode="numeric" value="${p.fatTarget ?? ''}"><em>g</em></div></label>
            <label class="field"><span>Water</span><div class="input-suffix"><input id="s-water" type="number" inputmode="numeric" value="${p.waterTarget ?? 8}"><em>glasses</em></div></label>
            <label class="field"><span>Steps</span><div class="input-suffix"><input id="s-steps" type="number" inputmode="numeric" step="500" value="${p.stepsTarget ?? 8000}"><em>a day</em></div></label>
          </div>
          <p class="small muted" id="s-sugg-msg" style="margin-top:8px"></p>
          <button class="btn primary block" id="s-save" style="margin-top:10px">Save profile and targets</button>
        </section>

        <section class="card">
          <div class="card-head"><h2>${icon('star')} AI assistant</h2></div>
          <p class="small muted">Powers the meal scanner and the AI coach in your weekly check-in.</p>
          <div class="list" style="margin-top:8px" id="ai-prov">
            ${Object.entries(AI.PROVIDERS).map(([k, v]) => `<label class="list-item tap" style="gap:10px"><input type="radio" name="ai-p" value="${k}" ${ai.provider === k ? 'checked' : ''} style="width:auto;min-height:0">
              <div class="grow"><div class="t">${esc(v.label)}</div><div class="s">${esc(AI_HELP[k])}</div></div></label>`).join('')}
          </div>
          <div id="ai-keybox" ${ai.provider === 'copy' ? 'hidden' : ''} style="margin-top:8px">
            <label class="field"><span id="ai-key-label">API key</span>
              <input id="ai-key" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your key" style="font-family:var(--mono);font-size:13px">
              <span class="hint">Stored only on this device. Never synced, backed up or sent anywhere except the provider. <a id="ai-key-link" target="_blank" rel="noopener">Get a key</a></span></label>
            <label class="field" id="ai-gm-box" style="margin-top:8px"><span>Gemini model</span><input id="ai-gm" value="${esc(ai.geminiModel)}" spellcheck="false"><span class="hint">Default ${esc(AI.PROVIDERS.gemini.defaultModel)} (free tier). Change it if Google renames models.</span></label>
            <label class="field" id="ai-cm-box" style="margin-top:8px"><span>Claude model</span><select id="ai-cm">${AI.CLAUDE_MODELS.map(([v, l]) => `<option value="${v}" ${ai.claudeModel === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
            <div class="row" style="margin-top:10px"><button class="btn" id="ai-test">Test</button><button class="btn primary grow" id="ai-save">Save AI settings</button></div>
            <p class="small" id="ai-msg" style="margin-top:8px"></p>
          </div>
        </section>
      </div>

      <div class="col">
        <section class="card">
          <div class="card-head"><h2>${icon('cloud')} Google Drive sync</h2><span class="row small"><span class="sync-dot" id="sy-dot"></span><span id="sy-state"></span></span></div>
          <p class="small muted">Keeps your phone and laptop in step. Data goes to a hidden app folder in your <b>personal</b> Google Drive, which only this app can open. Nothing goes to any other server.</p>
          <label class="field" style="margin-top:12px"><span>Google OAuth Client ID</span>
            <input id="sy-cid" value="${esc(cid)}" placeholder="1234567890-abc123.apps.googleusercontent.com" spellcheck="false" autocomplete="off" style="font-family:var(--mono);font-size:12px">
            <span class="hint">One-time setup, about 10 minutes. Follow SETUP-GOOGLE-DRIVE.md in the app folder.</span></label>
          <div class="row wrap" style="margin-top:10px">
            ${connected ? `<button class="btn primary" id="sy-now">${icon('cloud', 'ic-sm')} Sync now</button><button class="btn ghost" id="sy-off">Disconnect</button>`
              : `<button class="btn primary" id="sy-connect">Connect Google Drive</button>`}
          </div>
          <p class="small" id="sy-msg" style="margin-top:8px"></p>
        </section>

        <section class="card">
          <div class="card-head"><h2>Photo lock</h2><span class="pill ${lockCfg ? 'good' : ''}">${lockCfg ? 'On' : 'Off'}</span></div>
          <p class="small muted">Ask for a PIN${bioOk ? ' or your fingerprint/face' : ''} before progress photos show. It keeps people who pick up your phone out; it doesn't encrypt the photos.</p>
          <div class="row wrap" style="margin-top:10px">
            ${lockCfg ? `<button class="btn" id="lk-change">Change PIN</button>
              ${bioOk ? `<button class="btn" id="lk-bio">${lockCfg.bio ? 'Turn off fingerprint/face' : 'Use fingerprint/face'}</button>` : ''}
              <button class="btn ghost danger" id="lk-off">Turn off</button>`
            : `<button class="btn primary" id="lk-on">Set a PIN</button>`}
          </div>
          <p class="small" id="lk-msg" style="margin-top:8px"></p>
        </section>

        <section class="card">
          <div class="card-head"><h2>Reminders</h2></div>
          <p class="small muted">Reminders live in your calendar, so your phone notifies you even when LeanLog is closed.</p>
          <div class="list" id="rm-list" style="margin-top:8px">${reminders.map((r, i) => `
            <div class="list-item rm-row" data-r="${i}">
              <input type="checkbox" data-f="on" ${r.on ? 'checked' : ''} style="width:20px;min-height:0;flex:none" aria-label="Include ${esc(r.label)}">
              <div class="grow" style="min-width:0"><div class="t">${esc(r.label)}</div><div class="s">${r.weekly ? 'Every Sunday' : 'Every day'}</div></div>
              <input type="time" data-f="time" value="${r.time}">
              <a class="btn sm ghost icon" data-gcal="${i}" target="_blank" rel="noopener" aria-label="Add to Google Calendar" title="Add to Google Calendar">${icon('plus', 'ic-sm')}</a>
            </div>`).join('')}</div>
          <div class="row wrap" style="margin-top:10px"><button class="btn" id="rm-ics">${icon('upload', 'ic-sm')} Download calendar file</button></div>
          <p class="tiny faint" style="margin-top:6px">The + button opens Google Calendar with that reminder filled in. The calendar file adds all ticked reminders to any calendar app.</p>
        </section>

        <section class="card">
          <div class="card-head"><h2>Backup</h2></div>
          <p class="small muted">Download everything (including photos) as one file, or restore from one. Restoring merges: it never deletes newer entries.</p>
          <p class="small" id="st-persist" style="margin-top:8px"></p>
          <div class="row wrap" style="margin-top:10px">
            <button class="btn" id="bk-export">${icon('upload', 'ic-sm')} Download backup</button>
            <label class="btn">Restore backup<input type="file" id="bk-import" accept=".json,application/json" hidden></label>
            <button class="btn" id="bk-mfp">Import from MyFitnessPal</button>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>Danger zone</h2></div>
          <p class="small muted">Deletes all data on <b>this device</b>. Your Google Drive copy stays, so syncing again brings it back.</p>
          <button class="btn danger" id="dz-wipe" style="margin-top:10px">${icon('trash', 'ic-sm')} Delete data on this device</button>
        </section>
        <p class="tiny faint" style="text-align:center">LeanLog ${esc(CONFIG.version)} · your data stays on your devices and your Google Drive</p>
        <p class="tiny faint" style="text-align:center">Food data: Indian Nutrient Databank (Vijayakumar, Dubasi, Awasthi and Jaacks, 2024), USDA FoodData Central (public domain) and Open Food Facts (ODbL).</p>
      </div>
    </div>`;

  // ---- appearance ----
  $('#s-theme', el).onclick = e => {
    const b = e.target.closest('[data-theme-opt]'); if (!b) return;
    setTheme(b.dataset.themeOpt);
    el.querySelectorAll('[data-theme-opt]').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
  };

  // ---- photo lock ----
  const lkMsg = (t, cls = 'muted') => { const m = $('#lk-msg', el); m.className = 'small ' + cls; m.textContent = t; };
  const pinSheet = (title) => sheet({
    title,
    render(body, close) {
      body.innerHTML = `<p class="small muted" style="margin-bottom:12px">4 to 8 digits. There's no way to recover it, so pick one you'll remember.</p>
        <label class="field"><span>New PIN</span><input id="pn1" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password"></label>
        <label class="field" style="margin-top:10px"><span>Repeat PIN</span><input id="pn2" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password"></label>
        <p class="err" id="pn-err" style="margin-top:6px"></p>
        <button class="btn primary block" id="pn-save" style="margin-top:10px">Save PIN</button>`;
      $('#pn-save', body).onclick = async () => {
        const a = $('#pn1', body).value, b = $('#pn2', body).value;
        if (!/^\d{4,8}$/.test(a)) { $('#pn-err', body).textContent = 'Use 4 to 8 digits'; return; }
        if (a !== b) { $('#pn-err', body).textContent = "The PINs don't match"; return; }
        await Lock.setPin(a); close(true);
      };
    },
  });
  const lkOn = $('#lk-on', el);
  if (lkOn) lkOn.onclick = async () => { if (await pinSheet('Set a photo PIN')) { toast('Photo lock on'); settingsView(el); } };
  const lkChange = $('#lk-change', el);
  if (lkChange) lkChange.onclick = async () => {
    if (!(await Lock.requireUnlock('Enter your current PIN first.'))) return;
    if (await pinSheet('Change photo PIN')) toast('PIN changed');
  };
  const lkOff = $('#lk-off', el);
  if (lkOff) lkOff.onclick = async () => {
    Lock.relock();
    if (!(await Lock.requireUnlock('Unlock to turn the photo lock off.'))) return;
    await Lock.disableLock(); toast('Photo lock off'); settingsView(el);
  };
  const lkBio = $('#lk-bio', el);
  if (lkBio) lkBio.onclick = async () => {
    try {
      if (lockCfg.bio) { await Lock.disableBiometrics(); toast('Fingerprint/face unlock off'); }
      else { await Lock.enableBiometrics(); toast('Fingerprint/face unlock on'); }
      settingsView(el);
    } catch (e) { lkMsg(e.name === 'NotAllowedError' ? 'Cancelled.' : "Couldn't set up fingerprint/face: " + e.message, 'err'); }
  };

  // ---- reminders ----
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  const saveRem = () => db.kvSet('reminders', reminders);
  const gcalUrl = r => {
    const [h, m] = r.time.split(':').map(Number);
    const d = new Date(); d.setDate(d.getDate() + 1);
    if (r.weekly) d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); // next Sunday
    const stamp = (dt, addMin = 0) => { const x = new Date(dt); x.setHours(h, m + addMin, 0, 0); const p2 = n => String(n).padStart(2, '0'); return `${x.getFullYear()}${p2(x.getMonth() + 1)}${p2(x.getDate())}T${p2(x.getHours())}${p2(x.getMinutes())}00`; };
    const q = new URLSearchParams({ action: 'TEMPLATE', text: 'LeanLog: ' + r.label, details: r.details + ' https://greatbong.github.io/leanlog/',
      dates: `${stamp(d)}/${stamp(d, 10)}`, ctz: tz, recur: `RRULE:FREQ=${r.weekly ? 'WEEKLY;BYDAY=SU' : 'DAILY'}` });
    return 'https://calendar.google.com/calendar/render?' + q.toString();
  };
  const refreshLinks = () => el.querySelectorAll('[data-gcal]').forEach(a => { a.href = gcalUrl(reminders[+a.dataset.gcal]); });
  refreshLinks();
  $('#rm-list', el).addEventListener('change', e => {
    const row = e.target.closest('[data-r]'); if (!row) return;
    const r = reminders[+row.dataset.r];
    if (e.target.dataset.f === 'on') r.on = e.target.checked;
    if (e.target.dataset.f === 'time' && e.target.value) r.time = e.target.value;
    saveRem(); refreshLinks();
  });
  $('#rm-ics', el).onclick = () => {
    const on = reminders.filter(r => r.on);
    if (!on.length) { toast('Tick at least one reminder'); return; }
    downloadBlob(new Blob([buildIcs(on)], { type: 'text/calendar' }), 'leanlog-reminders.ics');
    toast('Calendar file downloaded. Open it to add the reminders.');
  };

  // ---- profile ----
  $('#s-suggest', el).onclick = () => {
    const prof = readProfile();
    const kg = tNow || weights[weights.length - 1]?.kg;
    const tdee = estimateTdee(prof, kg);
    if (!tdee) { $('#s-sugg-msg', el).textContent = 'Fill in sex, birth year, height and log a weight first.'; return; }
    const kcal = targetForRate(tdee, prof.goalRate);
    const pro = Math.round(((prof.goalWeight || kg) * 2) / 5) * 5;
    const fat = Math.round((kcal * 0.25) / 9 / 5) * 5;
    const carbs = Math.max(0, Math.round((kcal - pro * 4 - fat * 9) / 4 / 5) * 5);
    $('#s-kcal', el).value = kcal; $('#s-pro', el).value = pro; $('#s-fat', el).value = fat; $('#s-carb', el).value = carbs;
    $('#s-sugg-msg', el).innerHTML = `Estimated maintenance is about <b>${fmt(Math.round(tdee / 50) * 50)} kcal</b>. Suggested target is ${fmt(tdee - kcal)} below that, for ${prof.goalRate} kg a week, with 2 g protein per kg of goal weight. Once you've logged 2–3 weeks, Progress shows your real maintenance and you can adjust.`;
  };
  const readProfile = () => ({
    ...p, sex: $('#s-sex', el).value, birthYear: num($('#s-by', el).value), heightCm: num($('#s-h', el).value),
    goalWeight: num($('#s-goal', el).value), startDate: $('#s-start', el).value || null, goalRate: +$('#s-rate', el).value,
    kcalTarget: num($('#s-kcal', el).value), proteinTarget: num($('#s-pro', el).value),
    carbsTarget: num($('#s-carb', el).value), fatTarget: num($('#s-fat', el).value),
    waterTarget: num($('#s-water', el).value) || 8, stepsTarget: num($('#s-steps', el).value) || 8000,
  });
  $('#s-save', el).onclick = async () => { await db.saveProfile(readProfile()); toast('Profile saved'); };

  // ---- AI assistant ----
  const aiMsg = (t, cls = 'muted') => { const m = $('#ai-msg', el); m.className = 'small ' + cls; m.textContent = t; };
  const curProv = () => el.querySelector('input[name="ai-p"]:checked')?.value || 'copy';
  const showProv = async () => {
    const pv = curProv();
    $('#ai-keybox', el).hidden = pv === 'copy';
    if (pv === 'copy') return;
    $('#ai-key-label', el).textContent = pv === 'gemini' ? 'Gemini API key' : 'Anthropic API key';
    $('#ai-key-link', el).href = AI.PROVIDERS[pv].keyUrl;
    $('#ai-gm-box', el).hidden = pv !== 'gemini';
    $('#ai-cm-box', el).hidden = pv !== 'anthropic';
    $('#ai-key', el).value = await AI.getKey(pv);
    aiMsg('');
  };
  const saveAi = async () => {
    const pv = curProv();
    await AI.saveAiSettings({ ...ai, provider: pv, geminiModel: $('#ai-gm', el).value.trim() || AI.PROVIDERS.gemini.defaultModel, claudeModel: $('#ai-cm', el).value });
    if (pv !== 'copy') await AI.setKey(pv, $('#ai-key', el).value);
  };
  $('#ai-prov', el).addEventListener('change', async () => {
    await showProv();
    if (curProv() === 'copy') { await saveAi(); toast('AI set to copy and paste'); }
  });
  await showProv();
  $('#ai-save', el).onclick = async () => { await saveAi(); aiMsg('Saved.', 'good'); };
  $('#ai-test', el).onclick = async () => {
    await saveAi();
    if (!$('#ai-key', el).value.trim()) { aiMsg('Paste your API key first.', 'err'); return; }
    aiMsg('Testing…');
    try { const r = await AI.testProvider(); aiMsg(`Working. The AI replied "${r}".`, 'good'); }
    catch (e) { aiMsg(e.message, 'err'); }
  };

  // ---- sync ----
  const msg = (t, cls = 'muted') => { const m = $('#sy-msg', el); if (m) { m.className = 'small ' + cls; m.textContent = t; } };
  const unsub = sync.onStatus(s => {
    const dot = $('#sy-dot', el), st = $('#sy-state', el);
    if (!dot) return;
    dot.className = 'sync-dot ' + ({ ok: 'ok', busy: 'busy', err: 'err', auth: '' }[s.state] || '');
    st.textContent = s.state === 'off' ? 'Not connected' : s.state === 'busy' ? (s.msg || 'Syncing…') : s.state === 'err' ? 'Error' : s.state === 'auth' ? 'Sign-in needed' : s.last ? 'Synced ' + ago(s.last) : 'Connected';
    if (s.state === 'err' || s.state === 'auth') msg(s.msg, s.state === 'err' ? 'err' : 'muted');
  });
  const saveCid = async () => { const v = $('#sy-cid', el).value.trim(); if (v !== (await sync.clientId())) await sync.setClientId(v); return v; };
  const btnConnect = $('#sy-connect', el);
  if (btnConnect) btnConnect.onclick = async () => {
    const v = await saveCid();
    if (!/\.apps\.googleusercontent\.com$/.test(v)) { msg('Paste the Client ID first. It ends in .apps.googleusercontent.com', 'err'); return; }
    try { msg('Opening Google sign-in…'); await sync.connect(); msg('Connected. Your data is backed up to Google Drive.', 'good'); settingsView(el); }
    catch (e) { msg(e.message, 'err'); }
  };
  const btnNow = $('#sy-now', el);
  if (btnNow) btnNow.onclick = async () => {
    await saveCid();
    try { const r = await sync.syncNow(); msg(r ? `Done.${r.up ? ` Uploaded ${r.up} photo${r.up > 1 ? 's' : ''}.` : ''}${r.down ? ` Downloaded ${r.down} photo${r.down > 1 ? 's' : ''}.` : ''}` : '', 'good'); }
    catch (e) { msg(e.message, 'err'); }
  };
  const btnOff = $('#sy-off', el);
  if (btnOff) btnOff.onclick = async () => {
    if (await confirmSheet('Stop syncing this device? Your data stays here and on Google Drive.', { ok: 'Disconnect', danger: false })) { await sync.disconnect(); settingsView(el); }
  };

  // ---- storage protection ----
  (async () => {
    const el2 = $('#st-persist', el);
    if (!el2 || !navigator.storage?.persisted) return;
    let persisted = await navigator.storage.persisted().catch(() => false);
    if (!persisted && navigator.storage.persist) persisted = await navigator.storage.persist().catch(() => false);
    const est = navigator.storage.estimate ? await navigator.storage.estimate().catch(() => null) : null;
    const used = est?.usage ? ` · using ${fmt(est.usage / 1048576, 1)} MB` : '';
    el2.className = 'small ' + (persisted ? 'good' : 'warn');
    el2.textContent = persisted
      ? `Storage protected: Chrome won't clear your data to free up space${used}.`
      : `Storage not protected yet${used}. Install the app to your home screen, then reopen it, and Chrome usually turns this on.`;
  })();

  // ---- backup ----
  $('#bk-mfp', el).onclick = () => mfpImportSheet(() => settingsView(el));
  $('#bk-export', el).onclick = async () => {
    if (!(await Lock.requireUnlock('The backup includes your photos, so unlock first.'))) return;
    toast('Preparing backup…');
    const records = await db.allRaw();
    const photos = {};
    for (const r of records.filter(r => r.type === 'photo' && !r.deleted)) {
      const b = await db.getBlob(r.id);
      if (b) photos[r.id] = await blobToDataUrl(b);
    }
    const blob = new Blob([JSON.stringify({ app: 'leanlog', version: 1, exportedAt: new Date().toISOString(), records, photos })], { type: 'application/json' });
    downloadBlob(blob, `leanlog-backup-${todayStr()}.json`);
  };
  $('#bk-import', el).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (j.app !== 'leanlog' || !Array.isArray(j.records)) throw new Error('Not a LeanLog backup file');
      const n = await db.mergeRaw(j.records);
      let ph = 0;
      for (const [id, url] of Object.entries(j.photos || {})) { if (!(await db.getBlob(id))) { await db.putBlob(id, await (await fetch(url)).blob()); ph++; } }
      toast(`Restored ${n} entries and ${ph} photos`);
      settingsView(el);
    } catch (err) { toast("Couldn't restore: " + err.message, 4000); }
  };

  // ---- wipe ----
  $('#dz-wipe', el).onclick = async () => {
    if (await confirmSheet('Delete all LeanLog data on this device? Photos that aren’t synced or backed up will be lost for good.', { ok: 'Delete everything' })) {
      await db.wipeAll(); await sync.disconnect(); toast('Deleted'); location.hash = '#/today';
    }
  };

  return () => unsub();
}

function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}
export { ago };

function blobToDataUrl(b) { return new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); }

const DEFAULT_REMINDERS = [
  { id: 'weigh', label: 'Weigh in and take your photo', details: "Log today's weight and photo in LeanLog.", time: '14:00', on: true },
  { id: 'lunch', label: 'Log breakfast and lunch', details: 'Log what you ate so far today.', time: '13:30', on: false },
  { id: 'dinner', label: "Log dinner and check today's total", details: "Log dinner and see where today landed.", time: '21:30', on: false },
  { id: 'weekly', label: 'Measure and read your weekly check-in', details: 'Waist, neck and hips, then open your weekly check-in.', time: '19:00', on: false, weekly: true },
];
async function getReminders() {
  const saved = (await db.kvGet('reminders')) || [];
  return DEFAULT_REMINDERS.map(d => ({ ...d, ...(saved.find(x => x.id === d.id) || {}) }));
}

/** iCalendar file with one repeating event per reminder (local time, alert at the start). */
function buildIcs(list) {
  const p2 = n => String(n).padStart(2, '0');
  const now = new Date();
  const stampUtc = `${now.getUTCFullYear()}${p2(now.getUTCMonth() + 1)}${p2(now.getUTCDate())}T${p2(now.getUTCHours())}${p2(now.getUTCMinutes())}00Z`;
  const esc2 = t => t.replace(/[\\;,]/g, m => '\\' + m);
  const events = list.map(r => {
    const [h, m] = r.time.split(':').map(Number);
    const d = new Date(); d.setDate(d.getDate() + 1);
    if (r.weekly) d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
    const start = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}T${p2(h)}${p2(m)}00`;
    const e = new Date(d); e.setHours(h, m + 10);
    const end = `${e.getFullYear()}${p2(e.getMonth() + 1)}${p2(e.getDate())}T${p2(e.getHours())}${p2(e.getMinutes())}00`;
    return ['BEGIN:VEVENT', `UID:leanlog-${r.id}-${Date.now()}@leanlog`, `DTSTAMP:${stampUtc}`, `DTSTART:${start}`, `DTEND:${end}`,
      `RRULE:FREQ=${r.weekly ? 'WEEKLY;BYDAY=SU' : 'DAILY'}`, `SUMMARY:${esc2('LeanLog: ' + r.label)}`, `DESCRIPTION:${esc2(r.details + ' https://greatbong.github.io/leanlog/')}`,
      'TRANSP:TRANSPARENT', 'CLASS:PRIVATE', 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc2(r.label)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LeanLog//Reminders//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}
