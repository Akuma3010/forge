// Calculs nutrition : objectifs, totaux du jour, suivi du poids.
import * as store from './store.js';
import { parseNum, toDateInput } from './util.js';
import { BASE_FOODS, normalize } from './foods.js';

export const MEALS = [
  ['breakfast', 'Petit-déjeuner'],
  ['lunch', 'Déjeuner'],
  ['snack', 'Collation'],
  ['dinner', 'Dîner'],
];
export const mealLabel = k => (MEALS.find(m => m[0] === k) || [, 'Repas'])[1];

// Repas proposé selon l'heure
export function mealForNow() {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h < 18 ? 'snack' : 'dinner';
}

export function currentWeight() {
  const log = store.data.profile.weightLog || [];
  if (log.length) return log.at(-1).value;
  const w = parseNum(store.data.profile.weight);
  return w ?? store.goals().startWeight;
}

// Protéines et glucides : 4 kcal/g, lipides : 9 kcal/g
export function targets() {
  const g = store.goals();
  const weight = g.basis === 'target' ? g.targetWeight : currentWeight();
  const p = g.proteinPerKg * weight, c = g.carbsPerKg * weight, f = g.fatPerKg * weight;
  return { weight, p, c, f, kcal: p * 4 + c * 4 + f * 9 };
}

export const entryValues = l => {
  const k = l.grams / 100;
  return { kcal: l.per100.kcal * k, p: l.per100.p * k, c: l.per100.c * k, f: l.per100.f * k };
};

export function sumEntries(list) {
  const t = { kcal: 0, p: 0, c: 0, f: 0 };
  for (const l of list) {
    const v = entryValues(l);
    t.kcal += v.kcal; t.p += v.p; t.c += v.c; t.f += v.f;
  }
  return t;
}
export const dayTotals = date => sumEntries(store.logsFor(date));

export function lastDays(n = 7) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = toDateInput(d);
    out.push({ date: d, key, ...dayTotals(key) });
  }
  return out;
}

// Recherche dans la base intégrée + les aliments créés (sans tenir compte des accents)
export function searchLocal(q, limit = 40) {
  const words = normalize(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const all = [...store.customFoods(), ...BASE_FOODS];
  const scored = [];
  for (const f of all) {
    const name = normalize(f.name + ' ' + (f.brand || ''));
    if (!words.every(w => name.includes(w))) continue;
    let score = name.startsWith(words[0]) ? 0 : 1;
    if (f.source !== 'base') score -= 0.5; // tes aliments d'abord
    scored.push([score, name.length, f]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map(x => x[2]);
}

// Aliments utilisés récemment (du plus récent au plus ancien)
export function recentFoods(limit = 15) {
  const seen = new Set(), out = [];
  for (const l of store.logs().sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (seen.has(l.foodId)) continue;
    seen.add(l.foodId);
    const f = store.food(l.foodId) || { id: l.foodId, name: l.name, brand: l.brand, unit: l.unit, ...l.per100, source: 'snapshot' };
    out.push({ food: f, lastGrams: l.grams });
    if (out.length >= limit) break;
  }
  return out;
}

// Tendance du poids sur les 28 derniers jours (kg par semaine, régression linéaire)
export function weightTrend() {
  const log = (store.data.profile.weightLog || []).filter(x => Date.now() - new Date(x.date) <= 28 * 864e5);
  if (log.length < 2) return null;
  const xs = log.map(x => new Date(x.date).getTime() / (7 * 864e5)), ys = log.map(x => x.value);
  const span = (xs.at(-1) - xs[0]) * 7;
  if (span < 6) return null;
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  return { perWeek: den ? num / den : 0, days: Math.round(span) };
}

// Recherche en ligne dans Open Food Facts (base collaborative gratuite)
const OFF_FIELDS = 'code,product_name,product_name_fr,brands,nutriments,serving_quantity,serving_size,quantity';
function fromOFF(prod) {
  const n = prod.nutriments || {};
  const kcal = n['energy-kcal_100g'] ?? (n.energy_100g != null ? n.energy_100g / 4.184 : null);
  const name = (prod.product_name_fr || prod.product_name || '').trim();
  if (!name || kcal == null) return null;
  const sq = parseFloat(prod.serving_quantity);
  return {
    id: 'off:' + prod.code,
    source: 'off',
    barcode: prod.code,
    name,
    brand: (prod.brands || '').split(',')[0].trim(),
    kcal: Math.round(kcal),
    p: +(n.proteins_100g || 0).toFixed(1),
    c: +(n.carbohydrates_100g || 0).toFixed(1),
    f: +(n.fat_100g || 0).toFixed(1),
    unit: 'g',
    portion: sq > 0 ? { label: '1 portion', grams: Math.round(sq) } : null,
  };
}

export async function searchOnline(q) {
  const code = q.replace(/\s/g, '');
  if (/^\d{8,14}$/.test(code)) {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${OFF_FIELDS}`);
    const j = await r.json();
    const f = j.product ? fromOFF({ ...j.product, code }) : null;
    return f ? [f] : [];
  }
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=25&lc=fr&cc=fr&fields=${OFF_FIELDS}`;
  const r = await fetch(url);
  const j = await r.json();
  return (j.products || []).map(fromOFF).filter(Boolean);
}
