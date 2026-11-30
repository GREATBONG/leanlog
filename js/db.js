// IndexedDB storage. Everything lives on the device; sync.js mirrors it to Google Drive.
// Records: { id, type, date?, updatedAt, deleted?, ...fields }
// Blobs (photos): { id, blob }
// KV: small device-local settings (sync tokens, UI prefs). Never synced.

const DB_NAME = 'leanlog';
const DB_VERSION = 1;
let dbp = null;
const listeners = new Set();

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const recs = db.createObjectStore('records', { keyPath: 'id' });
      recs.createIndex('type', 'type');
      recs.createIndex('type_date', ['type', 'date']);
      db.createObjectStore('blobs', { keyPath: 'id' });
      db.createObjectStore('kv', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const req2p = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(info) { listeners.forEach(fn => { try { fn(info); } catch (e) { console.error(e); } }); }

export async function get(id) {
  const r = await tx('records', 'readonly', s => req2p(s.get(id)));
  return r && !r.deleted ? r : null;
}

/** All live records of a type, optionally within [from, to] dates (inclusive), sorted by date. */
export async function list(type, from, to) {
  const rows = await tx('records', 'readonly', s => {
    if (from || to) {
      const range = IDBKeyRange.bound([type, from || ''], [type, to || '￿']);
      return req2p(s.index('type_date').getAll(range));
    }
    return req2p(s.index('type').getAll(type));
  });
  return rows.filter(r => !r.deleted).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0));
}

export async function put(rec, { silent = false } = {}) {
  const now = Date.now();
  const r = { ...rec, updatedAt: now };
  if (!r.createdAt) r.createdAt = now;
  delete r.deleted;
  await tx('records', 'readwrite', s => req2p(s.put(r)));
  if (!silent) emit({ kind: 'put', rec: r });
  return r;
}

export async function remove(id) {
  const old = await tx('records', 'readonly', s => req2p(s.get(id)));
  if (!old) return;
  // Tombstone so the deletion syncs to other devices.
  const tomb = { id, type: old.type, date: old.date, deleted: true, updatedAt: Date.now() };
  await tx('records', 'readwrite', s => req2p(s.put(tomb)));
  if (old.type === 'photo') await delBlob(id);
  emit({ kind: 'remove', rec: tomb });
}

/** Raw dump including tombstones — used by sync and export. */
export function allRaw() { return tx('records', 'readonly', s => req2p(s.getAll())); }

/** Merge records from elsewhere (sync/import). Newer updatedAt wins. Returns number changed. */
export async function mergeRaw(rows) {
  let changed = 0;
  await tx('records', 'readwrite', async s => {
    for (const r of rows) {
      if (!r || !r.id) continue;
      const cur = await req2p(s.get(r.id));
      if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) { s.put(r); changed++; }
    }
  });
  if (changed) emit({ kind: 'merge', count: changed });
  return changed;
}

export async function putBlob(id, blob) { await tx('blobs', 'readwrite', s => req2p(s.put({ id, blob }))); }
export async function getBlob(id) { const r = await tx('blobs', 'readonly', s => req2p(s.get(id))); return r ? r.blob : null; }
export async function delBlob(id) { await tx('blobs', 'readwrite', s => req2p(s.delete(id))); }
export async function blobIds() { return tx('blobs', 'readonly', s => req2p(s.getAllKeys())); }

export async function kvGet(k, dflt = null) { const r = await tx('kv', 'readonly', s => req2p(s.get(k))); return r ? r.v : dflt; }
export async function kvSet(k, v) { await tx('kv', 'readwrite', s => req2p(s.put({ k, v }))); }

export async function wipeAll() {
  await tx('records', 'readwrite', s => req2p(s.clear()));
  await tx('blobs', 'readwrite', s => req2p(s.clear()));
  emit({ kind: 'wipe' });
}

// ---------- typed helpers ----------
export const DEFAULT_PROFILE = {
  id: 'profile', type: 'profile',
  sex: 'male', heightCm: null, birthYear: null,
  startWeight: null, goalWeight: null,
  kcalTarget: 2000, proteinTarget: 130, carbsTarget: null, fatTarget: null,
  goalRate: 0.5, // kg lost per week you're aiming for
  units: 'kg', startDate: null,
};

export async function getProfile() {
  const p = await get('profile');
  return { ...DEFAULT_PROFILE, ...(p || {}) };
}
export function saveProfile(p) { return put({ ...p, id: 'profile', type: 'profile' }); }
