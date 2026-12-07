// Synchronisation entre appareils via Supabase (sans librairie : simples requêtes HTTP).
//
// Principe :
//  - chaque appareil garde sa base locale (l'app marche hors ligne) ;
//  - chaque modification locale est notée "à envoyer" ;
//  - à chaque synchro : on récupère ce qui a changé sur le serveur depuis la dernière fois,
//    puis on envoie nos modifications ;
//  - conflit : la version la plus récente (updatedAt) gagne, côté appareil comme côté serveur.

import * as db from './db.js';
import * as store from './store.js';
import { SYNC_CONFIG } from './config.js';

let cfg = {};            // { url, key, session, cursor, dirty, lastSyncAt } enregistré dans kv 'sync'
let timer = null, running = null, saveTimer = null;
const listeners = new Set();
export const state = { status: 'off', error: null };

export const onEvent = fn => listeners.add(fn);
const emit = type => listeners.forEach(fn => fn(type));
const base = () => (cfg.url || '').trim().replace(/\/+$/, '');
export const config = () => ({ url: cfg.url || '', key: cfg.key || '' });
export const isConfigured = () => !!(cfg.url && cfg.key);
export const isLoggedIn = () => !!cfg.session?.access_token;
export const user = () => cfg.session?.user || null;
export const lastSyncAt = () => cfg.lastSyncAt || null;
export const pendingCount = () => Object.keys(cfg.dirty || {}).length;

function saveCfg(now = false) {
  clearTimeout(saveTimer);
  const write = () => db.setKV('sync', cfg);
  if (now) return write();
  saveTimer = setTimeout(write, 400);
}

export async function init() {
  cfg = (await db.getKV('sync')) || {};
  cfg.dirty ||= {};
  if (!cfg.url && SYNC_CONFIG.url) { cfg.url = SYNC_CONFIG.url; cfg.key = SYNC_CONFIG.key; }
  state.status = isLoggedIn() ? 'idle' : 'off';
  store.onLocalChange((kind, id) => {
    cfg.dirty[kind + '|' + id] = true;
    saveCfg();
    schedule();
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(300); });
  window.addEventListener('online', () => schedule(300));
  setInterval(() => { if (document.visibilityState === 'visible') schedule(0); }, 60000);
  if (isLoggedIn()) schedule(500);
}

export function schedule(delay = 2500) {
  if (!isLoggedIn()) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), delay);
}

export async function setServer(url, key) {
  cfg.url = url.trim();
  cfg.key = key.trim();
  await saveCfg(true);
}

// ---------- Authentification (Supabase Auth, e-mail + mot de passe)
function frenchError(msg = '', status) {
  const m = msg.toLowerCase();
  if (m.includes('invalid login') || m.includes('invalid_credentials')) return 'E-mail ou mot de passe incorrect';
  if (m.includes('already registered') || m.includes('already exists')) return 'Un compte existe déjà avec cet e-mail : connecte-toi';
  if (m.includes('password') && (m.includes('least') || m.includes('weak') || m.includes('short'))) return 'Mot de passe trop court (6 caractères minimum)';
  if (m.includes('not confirmed')) return 'Confirme d’abord ton e-mail (lien reçu par mail), puis connecte-toi';
  if (m.includes('invalid') && m.includes('email')) return 'Adresse e-mail invalide';
  if (m.includes('rate limit')) return 'Trop d’essais, réessaie dans quelques minutes';
  if (status === 401 || m.includes('api key') || m.includes('apikey')) return 'Clé du serveur refusée : vérifie la clé publique';
  if (status === 404) return 'Serveur introuvable : vérifie l’adresse, et que le script SQL a bien été exécuté';
  return msg || 'Erreur du serveur';
}
async function readError(r) {
  let j = {};
  try { j = await r.json(); } catch { /* rien */ }
  return frenchError(j.msg || j.error_description || j.message || j.error || '', r.status);
}

function setSession(j) {
  cfg.session = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
    user: { id: j.user?.id, email: j.user?.email },
  };
}

async function authCall(path, body) {
  let r;
  try {
    r = await fetch(base() + '/auth/v1/' + path, {
      method: 'POST',
      headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Serveur injoignable : vérifie ta connexion et l’adresse du serveur');
  }
  if (!r.ok) throw new Error(await readError(r));
  return r.json();
}

// Renvoie { ok: true } ou { needsConfirm: true } si Supabase attend la confirmation de l'e-mail
export async function signUp(email, password) {
  const j = await authCall('signup', { email, password });
  if (!j.access_token) return { needsConfirm: true };
  setSession(j);
  await afterLogin();
  return { ok: true };
}
export async function signIn(email, password) {
  const j = await authCall('token?grant_type=password', { email, password });
  setSession(j);
  await afterLogin();
  return { ok: true };
}
async function afterLogin() {
  cfg.cursor = null;
  cfg.dirty = {};
  await saveCfg(true);
}
export async function signOut() {
  const token = cfg.session?.access_token;
  cfg.session = null; cfg.cursor = null; cfg.dirty = {}; cfg.lastSyncAt = null;
  state.status = 'off'; state.error = null;
  await saveCfg(true);
  emit('status');
  if (token) fetch(base() + '/auth/v1/logout', { method: 'POST', headers: { apikey: cfg.key, Authorization: 'Bearer ' + token } }).catch(() => {});
}

async function refresh() {
  let r;
  try {
    r = await fetch(base() + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: cfg.session.refresh_token }),
    });
  } catch {
    throw new Error('Hors ligne');
  }
  if (r.status === 400 || r.status === 401 || r.status === 403) {
    cfg.session = null;
    state.status = 'off';
    await saveCfg(true);
    emit('status');
    throw new Error('Session expirée : reconnecte-toi');
  }
  if (!r.ok) throw new Error(await readError(r));
  setSession(await r.json());
  await saveCfg(true);
}

// Requête vers l'API de la base (PostgREST), avec renouvellement automatique du jeton
async function api(path, opts = {}, retry = true) {
  if (cfg.session.expires_at * 1000 - Date.now() < 60000) await refresh();
  let r;
  try {
    r = await fetch(base() + path, {
      ...opts,
      headers: { apikey: cfg.key, Authorization: 'Bearer ' + cfg.session.access_token, 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
  } catch {
    throw new Error('Hors ligne');
  }
  if (r.status === 401 && retry) { await refresh(); return api(path, opts, false); }
  if (!r.ok) throw new Error(await readError(r));
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// ---------- Synchronisation
const PAGE = 1000;

async function pull() {
  // On reprend 10 s avant le dernier curseur pour ne rien rater (les doublons sont ignorés)
  let since = cfg.cursor ? new Date(new Date(cfg.cursor).getTime() - 10000).toISOString() : null;
  let applied = 0;
  for (;;) {
    const q = `/rest/v1/records?select=kind,id,data,server_at&order=server_at.asc&limit=${PAGE}` +
      (since ? `&server_at=gt.${encodeURIComponent(since)}` : '');
    const rows = await api(q);
    applied += await store.applyRemote(rows);
    if (rows.length) cfg.cursor = rows.at(-1).server_at;
    if (rows.length < PAGE) break;
    since = rows.at(-1).server_at;
  }
  return applied;
}

async function push() {
  const keys = Object.keys(cfg.dirty);
  if (!keys.length) return 0;
  const rows = [], snap = {};
  for (const k of keys) {
    const [kind, id] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    const rec = store.getRecord(kind, id);
    if (!rec) { delete cfg.dirty[k]; continue; }
    snap[k] = rec.updatedAt;
    rows.push({ kind, id, data: rec, updated_at: rec.updatedAt });
  }
  for (let i = 0; i < rows.length; i += 200) {
    await api('/rest/v1/rpc/sync_push', { method: 'POST', body: JSON.stringify({ rows: rows.slice(i, i + 200) }) });
  }
  // On ne retire de la file que ce qui n'a pas été modifié pendant l'envoi
  for (const [k, at] of Object.entries(snap)) {
    const [kind, id] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    if (store.getRecord(kind, id)?.updatedAt === at) delete cfg.dirty[k];
  }
  return rows.length;
}

export function syncNow() {
  if (!isLoggedIn()) return Promise.resolve();
  if (running) return running;
  clearTimeout(timer);
  running = (async () => {
    state.status = 'syncing';
    emit('status');
    try {
      const applied = await pull();
      await push();
      cfg.lastSyncAt = new Date().toISOString();
      state.status = 'idle';
      state.error = null;
      if (applied) emit('data');
    } catch (e) {
      if (isLoggedIn()) state.status = navigator.onLine === false || e.message === 'Hors ligne' ? 'offline' : 'error';
      state.error = e.message;
    }
    await saveCfg(true);
    emit('status');
    running = null;
    if (pendingCount() && state.status === 'idle') schedule();
  })();
  return running;
}

// Appel d'une fonction SQL du serveur (utilisé par les rappels)
export async function rpc(name, body) {
  if (!isLoggedIn()) throw new Error('Connecte d’abord la synchronisation (Profil > Synchronisation)');
  return api('/rest/v1/rpc/' + name, { method: 'POST', body: JSON.stringify(body) });
}

// ---------- Premier branchement d'un appareil sur le compte
export async function remoteHasData() {
  const rows = await api('/rest/v1/records?select=id&limit=1');
  return rows.length > 0;
}

// Envoie tout ce que contient cet appareil et récupère tout le compte
export async function mergeAll() {
  for (const k of store.allKeys()) cfg.dirty[k] = true;
  cfg.cursor = null;
  await saveCfg(true);
  await syncNow();
  emit('data');
}

// Remplace cet appareil par le contenu du compte
//  'seed' : n'efface que les programmes de départ (appareil vierge)
//  'all'  : efface toutes les données locales
export async function adoptRemote(scope) {
  await store.wipeLocal(scope === 'all' ? [...store.COLLECTIONS, 'kv'] : ['exercises', 'programs']);
  cfg.dirty = {};
  cfg.cursor = null;
  await saveCfg(true);
  await syncNow();
  emit('data');
}
