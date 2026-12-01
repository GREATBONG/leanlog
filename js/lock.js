// Photo lock: a PIN (and optionally your phone's fingerprint/face unlock) before progress photos show.
// It keeps casual viewers out on a shared or unlocked phone. It does not encrypt the photos.
// Settings are per device (kv store) and never synced: each device has its own lock.
import * as db from './db.js';
import { $, sheet, toast } from './util.js';

let unlockedUntilHidden = false;
let hiddenAt = 0;
const RELOCK_MS = 60 * 1000; // re-lock after the app has been in the background for a minute

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > RELOCK_MS) unlockedUntilHidden = false;
});

export async function lockConfig() { return (await db.kvGet('photoLock')) || null; } // { salt, hash, bio?: credentialId }
export async function isLocked() { return !!(await lockConfig()) && !unlockedUntilHidden; }
export function relock() { unlockedUntilHidden = false; }

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function hashPin(pin, salt) {
  // PBKDF2 so a copied database can't be brute-forced instantly.
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 150000 }, key, 256);
  return hex(bits);
}

export async function biometricsAvailable() {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}

export async function setPin(pin) {
  const old = await lockConfig();
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  await db.kvSet('photoLock', { salt, hash: await hashPin(pin, salt), bio: old?.bio || null });
  unlockedUntilHidden = true;
}
export async function checkPin(pin) {
  const c = await lockConfig();
  return !!c && (await hashPin(pin, c.salt)) === c.hash;
}
export async function disableLock() { await db.kvSet('photoLock', null); unlockedUntilHidden = false; }

/** Registers this phone's fingerprint/face unlock (a local passkey) for the photo lock. */
export async function enableBiometrics() {
  const c = await lockConfig(); if (!c) throw new Error('Set a PIN first.');
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: 'LeanLog' },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'LeanLog photo lock', displayName: 'LeanLog photo lock' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000,
  } });
  await db.kvSet('photoLock', { ...c, bio: b64u(cred.rawId) });
}
export async function disableBiometrics() { const c = await lockConfig(); if (c) await db.kvSet('photoLock', { ...c, bio: null }); }

async function tryBiometrics(c) {
  try {
    await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: 'public-key', id: unb64u(c.bio) }],
      userVerification: 'required', timeout: 60000,
    } });
    return true; // the phone only returns after the user passed fingerprint/face/screen-lock verification
  } catch { return false; }
}

/** Ensures photos are unlocked; shows the unlock sheet if needed. Resolves true when unlocked. */
export async function requireUnlock(reason = 'Your progress photos are locked.') {
  const c = await lockConfig();
  if (!c || unlockedUntilHidden) return true;
  const ok = await sheet({
    title: 'Unlock photos',
    render(body, close) {
      body.innerHTML = `
        <p class="muted small" style="margin-bottom:14px">${reason}</p>
        ${c.bio ? `<button class="btn primary block" id="lk-bio" style="margin-bottom:12px">Use fingerprint or face</button>` : ''}
        <input class="big-input" id="lk-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="PIN" aria-label="PIN">
        <p class="err" id="lk-err" style="margin-top:6px;text-align:center"></p>
        <button class="btn block" id="lk-go" style="margin-top:8px">Unlock</button>`;
      const pin = $('#lk-pin', body);
      const go = async () => {
        if (await checkPin(pin.value)) { unlockedUntilHidden = true; close(true); }
        else { $('#lk-err', body).textContent = 'Wrong PIN'; pin.value = ''; pin.focus(); }
      };
      $('#lk-go', body).onclick = go;
      pin.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      pin.addEventListener('input', () => { $('#lk-err', body).textContent = ''; });
      const bio = $('#lk-bio', body);
      const runBio = async () => { if (await tryBiometrics(c)) { unlockedUntilHidden = true; close(true); } else toast('Not recognised. Use your PIN.'); };
      if (bio) { bio.onclick = runBio; setTimeout(runBio, 250); } else setTimeout(() => pin.focus(), 60);
    },
  });
  return !!ok;
}
