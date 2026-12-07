// Calculs : volumes, historiques par exercice, records, fréquence.
import * as store from './store.js';
import { e1rm, startOfWeek } from './util.js';

export const isDone = s => s.done && (s.reps || 0) > 0;
export const doneSetsOf = en => en.sets.filter(isDone);
export const setVol = s => (s.weight || 0) * (s.reps || 0);
export const sessionVolume = sess =>
  sess.entries.reduce((a, en) => a + doneSetsOf(en).reduce((b, s) => b + setVol(s), 0), 0);
export const sessionSets = sess => sess.entries.reduce((a, en) => a + doneSetsOf(en).length, 0);
// Durée effective : le temps passé en pause n'est pas compté
export function elapsedMs(s, now = Date.now()) {
  const end = s.endedAt ? new Date(s.endedAt).getTime() : now;
  const openPause = s.pausedAt && !s.endedAt ? now - new Date(s.pausedAt).getTime() : 0;
  return Math.max(0, end - new Date(s.startedAt).getTime() - (s.pausedMs || 0) - openPause);
}
export const sessionDuration = s => (s.endedAt ? elapsedMs(s) : 0);

export function totals() {
  const ds = store.doneSessions();
  const now = new Date(), wk = startOfWeek(now);
  return {
    count: ds.length,
    volume: ds.reduce((a, s) => a + sessionVolume(s), 0),
    week: ds.filter(s => new Date(s.startedAt) >= wk).length,
    month: ds.filter(s => {
      const d = new Date(s.startedAt);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    }).length,
  };
}

// Performances de la dernière séance terminée sur cet exercice
export function lastPerformance(exId, { before = null, excludeId = null } = {}) {
  for (const s of store.doneSessions()) {
    if (excludeId && s.id === excludeId) continue;
    if (before && s.startedAt >= before) continue;
    const en = s.entries.find(e => e.exerciseId === exId);
    if (!en) continue;
    const sets = doneSetsOf(en);
    if (sets.length) return { session: s, sets };
  }
  return null;
}

export function summarizeSets(sets) {
  let maxWeight = -1, maxWeightReps = 0, best = 0, bestSet = sets[0], reps = 0, volume = 0;
  for (const s of sets) {
    const w = s.weight || 0;
    if (w > maxWeight || (w === maxWeight && s.reps > maxWeightReps)) { maxWeight = w; maxWeightReps = s.reps; }
    const e = e1rm(w, s.reps);
    if (e > best) { best = e; bestSet = s; }
    reps += s.reps;
    volume += setVol(s);
  }
  return { maxWeight, maxWeightReps, e1rm: best, bestSet, reps, volume };
}

// Historique chronologique (du plus ancien au plus récent)
export function exerciseHistory(exId) {
  const out = [];
  for (const s of store.doneSessions()) {
    const en = s.entries.find(e => e.exerciseId === exId);
    if (!en) continue;
    const sets = doneSetsOf(en);
    if (!sets.length) continue;
    out.push({ session: s, date: s.startedAt, sets, ...summarizeSets(sets) });
  }
  return out.reverse();
}

export function exerciseRecords(exId) {
  const h = exerciseHistory(exId);
  if (!h.length) return null;
  let w = h[0], e = h[0], v = h[0];
  for (const x of h) {
    if (x.maxWeight > w.maxWeight || (x.maxWeight === w.maxWeight && x.maxWeightReps > w.maxWeightReps)) w = x;
    if (x.e1rm > e.e1rm) e = x;
    if (x.volume > v.volume) v = x;
  }
  return { weight: w, e1rm: e, volume: v, count: h.length };
}

// Exercices ayant au moins une série enregistrée, dans l'ordre des programmes
export function exercisesWithHistory() {
  const has = new Map();
  for (const s of store.doneSessions()) {
    for (const en of s.entries) {
      if (!doneSetsOf(en).length) continue;
      const cur = has.get(en.exerciseId);
      if (cur) cur.count++;
      else has.set(en.exerciseId, { id: en.exerciseId, name: store.exName(en.exerciseId, en.name), count: 1, last: s.startedAt });
    }
  }
  const ordered = [];
  for (const p of store.programs()) for (const it of p.items) {
    if (has.has(it.exerciseId) && !ordered.includes(has.get(it.exerciseId))) {
      ordered.push({ ...has.get(it.exerciseId), program: p.name });
    }
  }
  const seen = new Set(ordered.map(o => o.id));
  for (const v of has.values()) if (!seen.has(v.id)) ordered.push({ ...v, program: 'Autres' });
  return ordered;
}

export function weeklyCounts(n = 12) {
  const start = startOfWeek(new Date());
  const weeks = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(start);
    d.setDate(d.getDate() - 7 * i);
    weeks.push({ start: d, count: 0 });
  }
  for (const s of store.doneSessions()) {
    const t = startOfWeek(new Date(s.startedAt)).getTime();
    const b = weeks.find(x => x.start.getTime() === t);
    if (b) b.count++;
  }
  return weeks;
}

export function monthlyCounts(n = 12) {
  const now = new Date();
  const months = [];
  for (let i = n - 1; i >= 0; i--) months.push({ start: new Date(now.getFullYear(), now.getMonth() - i, 1), count: 0 });
  for (const s of store.doneSessions()) {
    const d = new Date(s.startedAt);
    const b = months.find(m => m.start.getFullYear() === d.getFullYear() && m.start.getMonth() === d.getMonth());
    if (b) b.count++;
  }
  return months;
}

// Records battus, dans l'ordre chronologique
export function prEvents() {
  const best = new Map(), events = [];
  for (const s of [...store.doneSessions()].reverse()) {
    for (const en of s.entries) {
      const sets = doneSetsOf(en);
      if (!sets.length) continue;
      const sum = summarizeSets(sets), prev = best.get(en.exerciseId);
      if (prev) {
        if (sum.maxWeight > prev.maxWeight) {
          events.push({ type: 'weight', exerciseId: en.exerciseId, name: en.name, session: s, weight: sum.maxWeight, reps: sum.maxWeightReps });
        } else if (sum.e1rm > prev.e1rm + 0.01) {
          events.push({ type: 'e1rm', exerciseId: en.exerciseId, name: en.name, session: s, weight: sum.bestSet.weight, reps: sum.bestSet.reps, e1rm: sum.e1rm });
        }
      }
      best.set(en.exerciseId, {
        maxWeight: Math.max(prev?.maxWeight ?? 0, sum.maxWeight),
        e1rm: Math.max(prev?.e1rm ?? 0, sum.e1rm),
      });
    }
  }
  return events;
}
export const sessionPRs = sess => prEvents().filter(e => e.session.id === sess.id);
export const recentPRs = (n = 3) => prEvents().slice(-n).reverse();
