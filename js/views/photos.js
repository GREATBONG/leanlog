// Progress photos: camera with "ghost" overlay of your last photo, timeline, before/after compare.
import * as db from '../db.js';
import { $, $$, esc, fmt, fmtDay, fmtDate, today as todayStr, icon, uid, toast, confirmSheet, daysBetween } from '../util.js';

export const POSES = [['front', 'Front'], ['side', 'Side'], ['back', 'Back']];
const urlCache = new Map();

export async function photoUrl(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const blob = await db.getBlob(id);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urlCache.set(id, url);
  return url;
}
export function forgetPhotoUrl(id) { const u = urlCache.get(id); if (u) URL.revokeObjectURL(u); urlCache.delete(id); }

let pose = 'front';
let selA = null, selB = null;

export default async function photosView(el, { arg, params }) {
  if (arg === 'camera') return camera(el, params);
  if (arg) return single(el, arg);

  const [photos, weights] = await Promise.all([db.list('photo'), db.list('weight')]);
  const wBy = Object.fromEntries(weights.map(w => [w.date, w.kg]));
  const list = photos.filter(p => p.pose === pose);
  const has = Object.fromEntries(POSES.map(([k]) => [k, photos.filter(p => p.pose === k).length]));
  if (!list.find(p => p.id === selA)) selA = list[0]?.id || null;
  if (!list.find(p => p.id === selB)) selB = list[list.length - 1]?.id || null;
  const A = list.find(p => p.id === selA), B = list.find(p => p.id === selB);
  const urls = Object.fromEntries(await Promise.all(list.map(async p => [p.id, await photoUrl(p.id)])));
  const cap = p => p ? `${fmtDate(p.date, { day: 'numeric', month: 'short', year: '2-digit' })}${wBy[p.date] ? ` · ${fmt(wBy[p.date], 1)} kg` : ''}` : '';
  const takenToday = photos.some(p => p.date === todayStr());

  el.innerHTML = `
    <div class="page-head"><div><h1>Photos</h1><div class="sub">${photos.length} photo${photos.length === 1 ? '' : 's'}${takenToday ? ' · today done' : ''}</div></div>
      <a class="btn primary" href="#/photos/camera?pose=${pose}">${icon('camera', 'ic-sm')} Take photo</a></div>
    <div class="seg" style="margin-bottom:12px">${POSES.map(([k, l]) => `<button data-pose="${k}" class="${k === pose ? 'on' : ''}">${l}${has[k] ? ` · ${has[k]}` : ''}</button>`).join('')}</div>
    ${list.length >= 2 ? `
      <div class="desk-grid">
        <div class="col"><section class="card">
          <div class="card-head"><h2>Before and after</h2><span class="small muted">${A && B ? `${Math.abs(daysBetween(A.date, B.date))} days apart` : ''}</span></div>
          <div class="compare" id="cmp" style="max-width:420px">
            <img src="${urls[A.id]}" alt="Before">
            <div class="after-wrap" id="cmp-after" style="clip-path:inset(0 0 0 50%)"><img src="${urls[B.id]}" alt="After"></div>
            <div class="handle" id="cmp-h" style="left:50%"></div>
            <span class="tag" style="left:8px">${esc(cap(A))}</span><span class="tag" style="right:8px">${esc(cap(B))}</span>
          </div>
          <input type="range" id="cmp-r" min="0" max="100" value="50" aria-label="Drag to compare" style="margin-top:10px;padding:0;min-height:0">
          <p class="tiny faint" style="margin-top:4px">In the timeline, tap a photo to set "before". Hold one, or right-click it, to set "after".</p>
        </section></div>
        <div class="col"><section class="card">
          <div class="card-head"><h2>Timeline</h2></div>
          <div class="ph-grid">${list.map(p => `<button data-ph="${p.id}" class="${p.id === selA || p.id === selB ? 'sel' : ''}" aria-label="${esc(cap(p))}">
            <img src="${urls[p.id]}" alt="" loading="lazy"><span class="d">${esc(fmtDate(p.date))}</span></button>`).join('')}</div>
        </section></div>
      </div>`
    : `<section class="card">${list.length === 1 ? `<div class="row"><a href="#/photos/${list[0].id}"><img class="thumb" src="${urls[list[0].id]}" alt=""></a>
        <p class="small muted">One ${pose} photo so far. Take another tomorrow and the before/after view appears here.</p></div>`
      : `<div class="empty">${icon('camera')}<p>No ${pose} photos yet.</p><p class="small" style="margin-top:6px">Tip: same spot, same light, same time each morning. Use the timer and prop your phone up.</p></div>`}</section>`}`;

  el.onclick = e => {
    const p = e.target.closest('[data-pose]');
    if (p) { pose = p.dataset.pose; photosView(el, {}); return; }
    const ph = e.target.closest('[data-ph]');
    if (ph) { selA = ph.dataset.ph; photosView(el, {}); }
  };
  $$('[data-ph]', el).forEach(b => {
    let t;
    const setB = () => { selB = b.dataset.ph; photosView(el, {}); };
    b.addEventListener('contextmenu', e => { e.preventDefault(); setB(); });
    b.addEventListener('touchstart', () => { t = setTimeout(setB, 500); }, { passive: true });
    b.addEventListener('touchend', () => clearTimeout(t));
    b.addEventListener('touchmove', () => clearTimeout(t), { passive: true });
  });
  const r = $('#cmp-r', el);
  if (r) {
    const set = v => { $('#cmp-after', el).style.clipPath = `inset(0 0 0 ${v}%)`; $('#cmp-h', el).style.left = v + '%'; };
    r.oninput = () => set(r.value);
    const cmp = $('#cmp', el);
    const drag = e => { const b = cmp.getBoundingClientRect(); const x = ((e.touches ? e.touches[0].clientX : e.clientX) - b.left) / b.width * 100; const v = Math.max(0, Math.min(100, x)); r.value = v; set(v); };
    cmp.addEventListener('pointerdown', e => { drag(e); cmp.setPointerCapture(e.pointerId); cmp.onpointermove = drag; });
    cmp.addEventListener('pointerup', () => { cmp.onpointermove = null; });
    cmp.style.touchAction = 'none';
  }
}

async function single(el, id) {
  const p = await db.get(id);
  if (!p) { el.innerHTML = `<div class="card empty"><p>Photo not found.</p><a class="btn" href="#/photos">Back</a></div>`; return; }
  const url = await photoUrl(id);
  const w = await db.get('w-' + p.date);
  el.innerHTML = `
    <div class="page-head"><a class="btn ghost sm" href="#/photos">${icon('left', 'ic-sm')} Photos</a>
      <button class="btn ghost sm danger" id="ph-del">${icon('trash', 'ic-sm')} Delete</button></div>
    <div class="card" style="max-width:480px;margin:0 auto">
      ${url ? `<img src="${url}" alt="${esc(p.pose)} photo" style="width:100%;border-radius:8px;display:block">` : `<div class="empty"><p>This photo hasn't downloaded to this device yet. Sync from Settings.</p></div>`}
      <div class="row between" style="margin-top:10px"><span><b>${esc(fmtDay(p.date))}</b> · ${esc(p.pose)}</span><span class="muted">${w ? fmt(w.kg, 1) + ' kg' : ''}</span></div>
    </div>`;
  $('#ph-del', el).onclick = async () => {
    if (await confirmSheet('Delete this photo from all your devices? This cannot be undone.')) {
      await db.remove(id); forgetPhotoUrl(id); toast('Photo deleted'); location.hash = '#/photos';
    }
  };
}

// ---------- camera ----------
async function camera(el, params) {
  const date = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : todayStr();
  if (params.pose && POSES.some(p => p[0] === params.pose)) pose = params.pose;
  let facing = localStorage.getItem('ll-facing') || 'user';
  let timer = +(localStorage.getItem('ll-timer') || 0);
  let opacity = +(localStorage.getItem('ll-ghost') || 35);
  let stream = null, closed = false, ghostUrl = null;
  const back = () => { location.hash = date === todayStr() ? '#/photos' : `#/today/${date}`; };

  el.innerHTML = `<div class="cam" id="cam">
    <div class="cam-stage" id="stage">
      <div id="frame" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);aspect-ratio:3/4;height:100%;max-width:100%;overflow:hidden">
        <video id="vid" playsinline muted autoplay></video>
        <img class="ghost" id="ghost" alt="" style="display:none">
        <div class="guide"></div>
        <div class="count" id="count"></div>
      </div>
      <div class="cam-top">
        <button class="btn icon" id="c-close" aria-label="Close" style="background:rgba(0,0,0,.45);color:#fff;border:0">${icon('x')}</button>
        <div class="seg">${POSES.map(([k, l]) => `<button data-pose="${k}" class="${k === pose ? 'on' : ''}">${l}</button>`).join('')}</div>
        <span style="width:40px"></span>
      </div>
      <div style="position:absolute;bottom:12px;left:0;right:0;display:flex;justify-content:center;z-index:2">
        <label class="cam-op">Ghost <input type="range" id="c-op" min="0" max="70" value="${opacity}"></label></div>
    </div>
    <div class="cam-bar">
      <button class="btn" id="c-timer" style="min-width:76px">⏱ ${timer ? timer + 's' : 'Off'}</button>
      <button class="shutter" id="c-shoot" aria-label="Take photo"></button>
      <button class="btn icon" id="c-flip" aria-label="Switch camera">${icon('flip')}</button>
    </div>
    <input type="file" accept="image/*" capture="user" id="c-file" hidden>
  </div>`;

  const vid = $('#vid', el), ghost = $('#ghost', el), countEl = $('#count', el);

  const loadGhost = async () => {
    const last = (await db.list('photo')).filter(p => p.pose === pose).pop();
    ghostUrl = last ? await photoUrl(last.id) : null;
    ghost.style.display = ghostUrl ? 'block' : 'none';
    if (ghostUrl) ghost.src = ghostUrl;
    ghost.style.opacity = opacity / 100;
    ghost.style.transform = facing === 'user' ? 'scaleX(-1)' : '';
  };

  const start = async () => {
    stream && stream.getTracks().forEach(t => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      if (closed) { stream.getTracks().forEach(t => t.stop()); return; }
      vid.srcObject = stream;
      vid.classList.toggle('mirror', facing === 'user');
      await vid.play().catch(() => {});
    } catch (e) {
      // No camera permission or no camera (e.g. laptop without webcam) — fall back to picking a file.
      countEl.innerHTML = `<div style="font-size:15px;font-weight:500;text-align:center;padding:20px;max-width:300px">Camera not available.<br><br><button class="btn" id="c-pick" style="background:#fff;color:#000">Choose a photo instead</button></div>`;
      countEl.style.pointerEvents = 'auto';
      $('#c-pick', el).onclick = () => $('#c-file', el).click();
    }
  };

  const savePhoto = async (canvas) => {
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.82));
    const id = uid('ph-');
    await db.putBlob(id, blob);
    await db.put({ id, type: 'photo', date, pose, w: canvas.width, h: canvas.height, size: blob.size });
    toast(`${POSES.find(p => p[0] === pose)[1]} photo saved`);
  };

  // Crop the center 3:4 of the frame (matches what's on screen), max 1280px tall, un-mirrored.
  const frameToCanvas = (src, sw, sh) => {
    const target = 3 / 4;
    let cw = sw, ch = sh;
    if (sw / sh > target) cw = sh * target; else ch = sw / target;
    const sx = (sw - cw) / 2, sy = (sh - ch) / 2;
    const outH = Math.min(1280, ch), outW = Math.round(outH * target);
    const c = document.createElement('canvas'); c.width = outW; c.height = Math.round(outH);
    c.getContext('2d').drawImage(src, sx, sy, cw, ch, 0, 0, c.width, c.height);
    return c;
  };

  const shoot = async () => {
    if (!vid.videoWidth) { $('#c-file', el).click(); return; }
    for (let s = timer; s > 0; s--) { countEl.textContent = s; await new Promise(r => setTimeout(r, 1000)); if (closed) return; }
    countEl.textContent = '';
    const c = frameToCanvas(vid, vid.videoWidth, vid.videoHeight);
    await review(c);
  };

  const review = async (c) => {
    const url = c.toDataURL('image/jpeg', 0.8);
    const wrap = document.createElement('div');
    wrap.className = 'cam';
    wrap.innerHTML = `<div class="cam-stage" style="display:flex;align-items:center;justify-content:center"><img src="${url}" style="max-width:100%;max-height:100%;object-fit:contain" alt="Preview"></div>
      <div class="cam-bar"><button class="btn" id="r-retake">Retake</button><span>${esc(POSES.find(p => p[0] === pose)[1])} · ${esc(fmtDay(date))}</span><button class="btn" id="r-save" style="background:#fff;color:#000">Save</button></div>`;
    document.body.appendChild(wrap);
    await new Promise(res => {
      $('#r-retake', wrap).onclick = () => { wrap.remove(); res(); };
      $('#r-save', wrap).onclick = async () => {
        await savePhoto(c); wrap.remove(); res();
        // Next pose, or leave if all done today.
        const today = (await db.list('photo', date, date)).map(p => p.pose);
        const next = POSES.find(([k]) => !today.includes(k));
        if (next) { pose = next[0]; updatePoseUi(); await loadGhost(); toast(`Saved. Now the ${next[1].toLowerCase()} photo, or close.`); }
        else back();
      };
    });
  };

  const updatePoseUi = () => $$('[data-pose]', el).forEach(b => b.classList.toggle('on', b.dataset.pose === pose));

  $('#c-file', el).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const img = new Image(); img.src = URL.createObjectURL(f);
    await img.decode();
    await review(frameToCanvas(img, img.naturalWidth, img.naturalHeight));
    URL.revokeObjectURL(img.src);
  };
  $('#c-shoot', el).onclick = shoot;
  $('#c-close', el).onclick = back;
  $('#c-flip', el).onclick = async () => { facing = facing === 'user' ? 'environment' : 'user'; localStorage.setItem('ll-facing', facing); await start(); loadGhost(); };
  $('#c-timer', el).onclick = e => { timer = timer === 0 ? 3 : timer === 3 ? 10 : 0; localStorage.setItem('ll-timer', timer); e.currentTarget.textContent = '⏱ ' + (timer ? timer + 's' : 'Off'); };
  $('#c-op', el).oninput = e => { opacity = +e.target.value; ghost.style.opacity = opacity / 100; localStorage.setItem('ll-ghost', opacity); };
  el.querySelector('.cam-top .seg').onclick = e => { const b = e.target.closest('[data-pose]'); if (b) { pose = b.dataset.pose; updatePoseUi(); loadGhost(); } };

  await loadGhost();
  start();
  return () => { closed = true; stream && stream.getTracks().forEach(t => t.stop()); };
}
