// Couche "données" de l'application : garde tout en mémoire pour un affichage
// instantané et écrit chaque modification dans IndexedDB.
//
// Chaque enregistrement possède : id unique, createdAt, updatedAt, deviceId,
// et deletedAt (suppression "douce", jamais définitive). C'est ce qui permettra
// plus tard une synchronisation entre appareils : on fusionne par id et la
// version la plus récente (updatedAt) gagne.

import * as db from './db.js';
import { uid, nowISO, toDateInput } from './util.js';
import { BASE_BY_ID, baseNorm as normalize } from './foods.js';
import { SEED_PROGRAMS, PROGRAM_COLORS } from './seed.js';

export const SCHEMA_VERSION = 1;

export const data = {
  exercises: new Map(),
  programs: new Map(),
  sessions: new Map(),
  foods: new Map(),
  logs: new Map(),
  favorites: new Map(),
  profile: {},
  goals: {},
  meta: {},
};

// Objectifs nutritionnels par défaut (modifiables dans l'app)
export const DEFAULT_GOALS = {
  startWeight: 63,
  targetWeight: 70,
  proteinPerKg: 1.8,
  carbsPerKg: 5,
  fatPerKg: 1,
  basis: 'current', // 'current' = poids actuel, 'target' = poids cible
  macroMode: 'perkg', // 'perkg' = g par kg de poids, 'grams' = grammes fixes
  proteinG: null, carbsG: null, fatG: null,
  kcalMode: 'auto', // 'auto' = calculées depuis les macros, 'manual' = fixées à la main
  kcalManual: null,
};

const alive = o => o && !o.deletedAt;

// Prévient le module de synchronisation qu'un enregistrement a changé sur cet appareil
let changeHook = null;
export const onLocalChange = fn => { changeHook = fn; };
const touched = (kind, id) => changeHook?.(kind, id);

function stamp(o) {
  const t = nowISO();
  if (!o.createdAt) o.createdAt = t;
  o.updatedAt = t;
  o.deviceId = data.meta.deviceId;
  return o;
}

export async function init() {
  const [ex, pr, se, kv, fo, lo, fa] = await Promise.all([
    db.getAll('exercises'), db.getAll('programs'), db.getAll('sessions'), db.getAll('kv'),
    db.getAll('foods'), db.getAll('logs'), db.getAll('favorites'),
  ]);
  fa.forEach(f => data.favorites.set(f.id, f));
  fo.forEach(f => data.foods.set(f.id, f));
  lo.forEach(l => data.logs.set(l.id, l));
  ex.forEach(e => data.exercises.set(e.id, e));
  pr.forEach(p => data.programs.set(p.id, p));
  se.forEach(s => data.sessions.set(s.id, s));
  for (const k of kv) {
    if (k.key === 'profile') data.profile = k.value || {};
    if (k.key === 'meta') data.meta = k.value || {};
    if (k.key === 'nutrition') data.goals = k.value || {};
  }
  if (!data.meta.deviceId) {
    data.meta.deviceId = uid();
    data.meta.createdAt = nowISO();
  }
  data.meta.schemaVersion = SCHEMA_VERSION;
  if (!data.meta.seeded) {
    await seed();
    data.meta.seeded = true;
  }
  await db.setKV('meta', data.meta);
}

const SEED_TIME = '2000-01-01T00:00:00.000Z';
const slug = s => normalize(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function seed() {
  const exRecs = [], prRecs = [];
  SEED_PROGRAMS.forEach((p, order) => {
    const items = p.exercises.map(([name, sets, reps]) => {
      const [a, b] = reps.split('-').map(Number);
      const ex = stamp({ id: 'seed:ex:' + slug(name), name });
      exRecs.push(ex);
      return { exerciseId: ex.id, sets, repMin: a, repMax: b ?? a };
    });
    prRecs.push(stamp({ id: 'seed:prog:' + slug(p.name), name: p.name, color: p.color, order, items }));
  });
  // Date très ancienne : à la synchronisation, toute vraie modification l'emporte sur ces valeurs de départ
  for (const r of [...exRecs, ...prRecs]) { r.createdAt = SEED_TIME; r.updatedAt = SEED_TIME; }
  await db.putMany('exercises', exRecs);
  await db.putMany('programs', prRecs);
  exRecs.forEach(e => data.exercises.set(e.id, e));
  prRecs.forEach(p => data.programs.set(p.id, p));
}

// ---------- Lecture
export const exercises = () => [...data.exercises.values()].filter(alive).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
export const exercise = id => data.exercises.get(id);
export const exName = (id, fallback = 'Exercice') => data.exercises.get(id)?.name ?? fallback;
export const programs = () => [...data.programs.values()].filter(alive).sort((a, b) => a.order - b.order);
export const program = id => data.programs.get(id);
export const sessions = () => [...data.sessions.values()].filter(alive);
export const session = id => data.sessions.get(id);
export const doneSessions = () =>
  sessions().filter(s => s.status === 'done').sort((a, b) => b.startedAt.localeCompare(a.startedAt));
export const activeSession = () => sessions().find(s => s.status === 'active') || null;

// ---------- Écriture
export async function saveExercise(e) {
  stamp(e);
  data.exercises.set(e.id, e);
  await db.put('exercises', e);
  touched('exercises', e.id);
  return e;
}
export const createExercise = name => saveExercise({ id: uid(), name: name.trim() });

export async function saveProgram(p) {
  stamp(p);
  data.programs.set(p.id, p);
  await db.put('programs', p);
  touched('programs', p.id);
  return p;
}
export function createProgram(name) {
  const ps = programs();
  return saveProgram({
    id: uid(), name: name.trim(), items: [],
    color: PROGRAM_COLORS[ps.length % PROGRAM_COLORS.length],
    order: (ps.at(-1)?.order ?? -1) + 1,
  });
}
export async function deleteProgram(id) {
  const p = data.programs.get(id);
  if (!p) return;
  p.deletedAt = nowISO();
  await saveProgram(p);
}

export const emptySet = () => ({ id: uid(), weight: null, reps: null, rir: null, done: false });

export async function saveSession(s) {
  stamp(s);
  data.sessions.set(s.id, s);
  await db.put('sessions', s);
  touched('sessions', s.id);
  return s;
}
export async function deleteSession(id) {
  const s = data.sessions.get(id);
  if (!s) return;
  s.deletedAt = nowISO();
  await saveSession(s);
}

// Une séance est une "photo" du programme au moment où elle commence :
// modifier le programme plus tard ne change jamais les anciennes séances.
export function startSession(programId) {
  const p = program(programId);
  return saveSession({
    id: uid(),
    programId: p.id,
    programName: p.name,
    programColor: p.color,
    status: 'active',
    startedAt: nowISO(),
    endedAt: null,
    entries: p.items.map(it => ({
      exerciseId: it.exerciseId,
      name: exName(it.exerciseId),
      plannedSets: it.sets,
      repMin: it.repMin,
      repMax: it.repMax,
      sets: Array.from({ length: it.sets }, emptySet),
    })),
  });
}

export async function saveProfile(p) {
  data.profile = { ...p, updatedAt: nowISO() };
  await db.setKV('profile', data.profile);
  touched('kv', 'profile');
}
export const saveMeta = () => db.setKV('meta', data.meta);

// ---------- Nutrition
export const goals = () => ({ ...DEFAULT_GOALS, ...data.goals });
export async function saveGoals(g) {
  data.goals = { ...g, updatedAt: nowISO() };
  await db.setKV('nutrition', data.goals);
  touched('kv', 'nutrition');
}

// Un aliment peut venir de la base intégrée, être créé à la main, ou venir d'Open Food Facts
export const food = id => BASE_BY_ID.get(id) || data.foods.get(id);
export const customFoods = () => [...data.foods.values()].filter(alive);
export async function saveFood(f) {
  if (!f.id) f.id = uid();
  stamp(f);
  data.foods.set(f.id, f);
  await db.put('foods', f);
  touched('foods', f.id);
  return f;
}

export const logs = () => [...data.logs.values()].filter(alive);
export const logsFor = date => logs().filter(l => l.date === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
export async function saveLog(l) {
  if (!l.id) l.id = uid();
  stamp(l);
  data.logs.set(l.id, l);
  await db.put('logs', l);
  touched('logs', l.id);
  return l;
}
export async function deleteLog(id) {
  const l = data.logs.get(id);
  if (!l) return;
  l.deletedAt = nowISO();
  await saveLog(l);
}

// Repas favoris : une liste d'aliments avec leurs quantités, ajoutée en une touche
export const favorites = () => [...data.favorites.values()].filter(alive).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
export async function saveFavorite(f) {
  if (!f.id) f.id = uid();
  stamp(f);
  data.favorites.set(f.id, f);
  await db.put('favorites', f);
  touched('favorites', f.id);
  return f;
}
export async function deleteFavorite(id) {
  const f = data.favorites.get(id);
  if (!f) return;
  f.deletedAt = nowISO();
  await saveFavorite(f);
}

// Pesées : une par jour maximum (la dernière saisie du jour remplace la précédente)
export async function addWeight(value, date = nowISO()) {
  const p = { ...data.profile };
  const log = [...(p.weightLog || [])];
  const day = toDateInput(date);
  const i = log.findIndex(x => toDateInput(x.date) === day);
  if (i >= 0) log[i] = { date, value };
  else log.push({ date, value });
  log.sort((a, b) => a.date.localeCompare(b.date));
  p.weightLog = log;
  p.weight = log.at(-1).value;
  await saveProfile(p);
}

// ---------- Sauvegarde / restauration
export function exportAll() {
  return {
    app: 'forge',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowISO(),
    deviceId: data.meta.deviceId,
    exercises: [...data.exercises.values()],
    programs: [...data.programs.values()],
    sessions: [...data.sessions.values()],
    foods: [...data.foods.values()],
    logs: [...data.logs.values()],
    favorites: [...data.favorites.values()],
    profile: data.profile,
    nutrition: data.goals,
  };
}

// Fusion : rien n'est jamais écrasé par une version plus ancienne.
export async function importAll(json) {
  if (!json || json.app !== 'forge' || !Array.isArray(json.sessions)) throw new Error('Fichier non reconnu');
  let added = 0, updated = 0;
  const groups = [
    ['exercises', data.exercises, json.exercises || []],
    ['programs', data.programs, json.programs || []],
    ['sessions', data.sessions, json.sessions || []],
    ['foods', data.foods, json.foods || []],
    ['logs', data.logs, json.logs || []],
    ['favorites', data.favorites, json.favorites || []],
  ];
  for (const [name, map, list] of groups) {
    const toPut = [];
    for (const rec of list) {
      if (!rec || !rec.id) continue;
      const cur = map.get(rec.id);
      if (!cur) { added++; toPut.push(rec); }
      else if ((rec.updatedAt || '') > (cur.updatedAt || '')) { updated++; toPut.push(rec); }
    }
    await db.putMany(name, toPut);
    toPut.forEach(r => map.set(r.id, r));
    toPut.forEach(r => touched(name, r.id));
  }
  if (json.profile && (json.profile.updatedAt || '') > (data.profile.updatedAt || '')) {
    data.profile = json.profile;
    await db.setKV('profile', data.profile);
    touched('kv', 'profile');
  }
  if (json.nutrition && (json.nutrition.updatedAt || '') > (data.goals.updatedAt || '')) {
    data.goals = json.nutrition;
    await db.setKV('nutrition', data.goals);
    touched('kv', 'nutrition');
  }
  return { added, updated };
}

// ---------- Accès pour la synchronisation
export const COLLECTIONS = ['exercises', 'programs', 'sessions', 'foods', 'logs', 'favorites'];
const KV_KEYS = { profile: 'profile', nutrition: 'goals' };

export function getRecord(kind, id) {
  if (kind === 'kv') return KV_KEYS[id] && data[KV_KEYS[id]]?.updatedAt ? data[KV_KEYS[id]] : null;
  return data[kind]?.get(id) || null;
}
export function allKeys() {
  const keys = [];
  for (const k of COLLECTIONS) for (const id of data[k].keys()) keys.push(k + '|' + id);
  for (const id of Object.keys(KV_KEYS)) if (getRecord('kv', id)) keys.push('kv|' + id);
  return keys;
}

// Applique les enregistrements reçus du serveur s'ils sont plus récents (le plus récent gagne)
export async function applyRemote(rows) {
  const byStore = {};
  let applied = 0;
  for (const r of rows) {
    const rec = r.data;
    if (!rec) continue;
    if (r.kind === 'kv') {
      const field = KV_KEYS[r.id];
      if (!field) continue;
      if ((rec.updatedAt || '') > (data[field].updatedAt || '')) {
        data[field] = rec;
        await db.setKV(r.id, rec);
        applied++;
      }
      continue;
    }
    if (!COLLECTIONS.includes(r.kind)) continue;
    const cur = data[r.kind].get(r.id);
    if (!cur || (rec.updatedAt || '') > (cur.updatedAt || '')) {
      data[r.kind].set(r.id, rec);
      (byStore[r.kind] ||= []).push(rec);
      applied++;
    }
  }
  for (const [k, list] of Object.entries(byStore)) await db.putMany(k, list);
  return applied;
}

// Appareil "vierge" : aucune séance, aucun repas, aucun aliment perso
export const isLocalEmpty = () => !data.sessions.size && !data.logs.size && !data.foods.size && !data.favorites.size;

// Efface des données locales (uniquement quand on remplace cet appareil par le compte)
export async function wipeLocal(kinds) {
  for (const k of kinds) {
    if (k === 'kv') {
      data.profile = {}; data.goals = {};
      await db.del('kv', 'profile'); await db.del('kv', 'nutrition');
    } else {
      data[k].clear();
      await db.clear(k);
    }
  }
}
