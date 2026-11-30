// Google Drive sync, using the hidden per-app folder ("appDataFolder") in YOUR Google Drive.
// Only this app can see that folder; it doesn't show up in your Drive file list.
//   leanlog-data.json     all records (weights, food, workouts, measurements, photo info)
//   photo-<id>.jpg        one file per progress photo
// Merge rule: for each record, the most recently edited copy wins. Deletions sync as tombstones.
//
// Auth is browser-only (Google Identity Services token flow): no server, no password stored.
// Tokens last ~1 hour; after that you tap "Sync" once to refresh.
import * as db from './db.js';
import { CONFIG } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const DATA_NAME = 'leanlog-data.json';

let status = { state: 'off', last: null, msg: '' };
const listeners = new Set();
let tokenClient = null, gisLoaded = null, running = null, autoTimer = null;

export function onStatus(fn) { listeners.add(fn); fn(status); return () => listeners.delete(fn); }
function setStatus(s) { status = { ...status, ...s }; listeners.forEach(fn => fn(status)); }
export const getStatus = () => status;

export async function clientId() { return (await db.kvGet('gClientId')) || CONFIG.googleClientId || ''; }
export async function setClientId(id) { await db.kvSet('gClientId', id.trim()); tokenClient = null; }
export async function isConnected() { return !!(await db.kvGet('gConnected')); }

async function validToken() {
  const t = await db.kvGet('gToken');
  return t && t.exp > Date.now() + 60000 ? t.access_token : null;
}

function loadGis() {
  if (gisLoaded) return gisLoaded;
  gisLoaded = new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gisLoaded = null; reject(new Error("Couldn't load Google sign-in. Check your internet.")); };
    document.head.appendChild(s);
  });
  return gisLoaded;
}

/** Must be called from a click (opens Google's popup). */
async function requestToken(prompt) {
  const cid = await clientId();
  if (!cid) throw new Error('Add your Google OAuth Client ID first (see the setup guide).');
  await loadGis();
  return new Promise((resolve, reject) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: cid,
      scope: SCOPE,
      callback: async resp => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        await db.kvSet('gToken', { access_token: resp.access_token, exp: Date.now() + (resp.expires_in || 3600) * 1000 });
        await db.kvSet('gConnected', true);
        resolve(resp.access_token);
      },
      error_callback: err => reject(new Error(err?.type === 'popup_closed' ? 'Sign-in window was closed.' : (err?.message || 'Sign-in failed'))),
    });
    tokenClient.requestAccessToken({ prompt });
  });
}

/** Connect (first time) — call from a button click. */
export async function connect() {
  await requestToken('consent');
  return syncNow();
}

export async function disconnect() {
  const t = await db.kvGet('gToken');
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.access_token, () => {});
  await db.kvSet('gToken', null);
  await db.kvSet('gConnected', false);
  setStatus({ state: 'off', msg: '' });
}

async function api(token, url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (r.status === 401) { await db.kvSet('gToken', null); throw Object.assign(new Error('Google session expired. Tap Sync to sign in again.'), { auth: true }); }
  if (!r.ok) throw new Error(`Drive error ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r;
}

async function listFiles(token) {
  const files = [];
  let pageToken = '';
  do {
    const r = await api(token, `${API}/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name,size,modifiedTime)${pageToken ? '&pageToken=' + pageToken : ''}`);
    const j = await r.json();
    files.push(...j.files);
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return files;
}

async function upload(token, name, blob, existingId) {
  if (existingId) {
    return (await api(token, `${UPLOAD}/files/${existingId}?uploadType=media`, { method: 'PATCH', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } })).json();
  }
  const meta = { name, parents: ['appDataFolder'] };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob);
  return (await api(token, `${UPLOAD}/files?uploadType=multipart&fields=id,name`, { method: 'POST', body: form })).json();
}

/**
 * Run a sync. If `interactive` (called from a tap) and the token expired, re-auth with a popup.
 */
export async function syncNow({ interactive = true } = {}) {
  if (running) return running;
  running = (async () => {
    try {
      if (!(await isConnected())) { setStatus({ state: 'off' }); return; }
      let token = await validToken();
      if (!token) {
        if (!interactive) { setStatus({ state: 'auth', msg: 'Tap to sync' }); return; }
        token = await requestToken('');
      }
      setStatus({ state: 'busy', msg: 'Syncing…' });

      const files = await listFiles(token);
      const byName = new Map(files.map(f => [f.name, f]));

      // 1) Pull and merge records.
      const dataFile = byName.get(DATA_NAME);
      let remoteRecs = [];
      if (dataFile) {
        const j = await (await api(token, `${API}/files/${dataFile.id}?alt=media`)).json();
        remoteRecs = j.records || [];
        await db.mergeRaw(remoteRecs);
      }

      // 2) Push records if this device has anything newer or missing remotely.
      const local = await db.allRaw();
      const remoteMap = new Map(remoteRecs.map(r => [r.id, r.updatedAt || 0]));
      const needPush = !dataFile || local.length !== remoteRecs.length || local.some(r => (r.updatedAt || 0) > (remoteMap.get(r.id) || 0));
      if (needPush) {
        const body = new Blob([JSON.stringify({ app: 'leanlog', version: 1, savedAt: Date.now(), records: local })], { type: 'application/json' });
        await upload(token, DATA_NAME, body, dataFile?.id);
      }

      // 3) Photos: upload missing, download missing, delete remote copies of deleted photos.
      const localBlobIds = new Set(await db.blobIds());
      let up = 0, down = 0;
      for (const r of local.filter(r => r.type === 'photo')) {
        const fname = `photo-${r.id}.jpg`, remote = byName.get(fname);
        if (r.deleted) {
          if (remote) await api(token, `${API}/files/${remote.id}`, { method: 'DELETE' }).catch(() => {});
          continue;
        }
        if (localBlobIds.has(r.id) && !remote) {
          setStatus({ msg: `Uploading photos… ${++up}` });
          await upload(token, fname, await db.getBlob(r.id));
        } else if (!localBlobIds.has(r.id) && remote) {
          setStatus({ msg: `Downloading photos… ${++down}` });
          const blob = await (await api(token, `${API}/files/${remote.id}?alt=media`)).blob();
          await db.putBlob(r.id, blob);
        }
      }

      const last = Date.now();
      await db.kvSet('gLastSync', last);
      setStatus({ state: 'ok', last, msg: '' });
      return { up, down };
    } catch (e) {
      console.error('Sync failed', e);
      setStatus({ state: e.auth ? 'auth' : 'err', msg: e.message });
      throw e;
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Background sync: only when we still hold a valid token (no popups without a tap). */
async function autoSync() {
  if (!(await isConnected())) return;
  if (await validToken()) syncNow({ interactive: false }).catch(() => {});
  else setStatus({ state: 'auth', msg: 'Tap to sync' });
}

export async function init() {
  const last = await db.kvGet('gLastSync');
  setStatus({ state: (await isConnected()) ? 'idle' : 'off', last });
  autoSync();
  db.onChange(info => {
    if (info.kind === 'merge') return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(autoSync, 4000);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); });
}
