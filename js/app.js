// App shell: hash router, nav highlighting, re-render on data change, service worker.
import { $, $$ } from './util.js';
import * as db from './db.js';
import * as sync from './sync.js';
import today from './views/today.js';
import food from './views/food.js';
import train from './views/train.js';
import progress from './views/progress.js';
import photos from './views/photos.js';
import settings from './views/settings.js';
import review from './views/review.js';

const routes = { today, food, train, progress, photos, settings, review };
let currentHash = null;
let cleanup = null;
let rendering = Promise.resolve();

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, ...rest] = h.split('/');
  const params = Object.fromEntries(new URLSearchParams(rest.join('/').split('?')[1] || ''));
  return { name: routes[name] ? name : 'today', arg: rest[0] ? decodeURIComponent(rest[0].split('?')[0]) : null, params };
}

// Renders are serialized so a screen's cleanup (e.g. dropping an empty workout) finishes before the next draws.
export function render() {
  rendering = rendering.then(doRender, doRender);
  return rendering;
}

async function doRender() {
  const { name, arg, params } = parseHash();
  const navName = name === 'review' ? 'progress' : name;
  $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === navName));
  const view = $('#view');
  const same = currentHash === location.hash;
  if (!same && cleanup) { try { await cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  const scroll = same ? window.scrollY : 0;
  view.onclick = view.oninput = view.onchange = null;
  try {
    const c = await routes[name](view, { arg, params });
    if (typeof c === 'function') cleanup = c;
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card"><h2>Something went wrong</h2><p class="muted small" style="margin-top:6px">${String(e.message || e)}</p></div>`;
  }
  currentHash = location.hash; // views may rewrite the hash (e.g. a new workout gets its id)
  window.scrollTo(0, scroll);
}

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });

// Re-render when data arrives from sync (but not for edits made on this screen — views handle those).
db.onChange(info => { if (info.kind === 'merge') render(); });

if (!location.hash) location.replace('#/today');
render();
sync.init();

// Ask Chrome to keep our data even when the phone is low on space (no prompt on Android; granted for installed apps).
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {});
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW failed', e));
}
