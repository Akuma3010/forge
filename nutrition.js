// Calculs nutrition : objectifs, totaux du jour, suivi du poids.
import * as store from './store.js';
import { parseNum, toDateInput } from './util.js';
import { BASE_FOODS, normalize } from './foods.js';
import { codeVariants } from './barcode.js';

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
export function perKgTargets(g = store.goals()) {
  const weight = g.basis === 'target' ? g.targetWeight : currentWeight();
  return { weight, p: g.proteinPerKg * weight, c: g.carbsPerKg * weight, f: g.fatPerKg * weight };
}
export function targets() {
  const g = store.goals();
  const k = perKgTargets(g);
  const grams = g.macroMode === 'grams';
  const p = grams ? (g.proteinG ?? k.p) : k.p;
  const c = grams ? (g.carbsG ?? k.c) : k.c;
  const f = grams ? (g.fatG ?? k.f) : k.f;
  const macroKcal = p * 4 + c * 4 + f * 9;
  const manual = g.kcalMode === 'manual' && g.kcalManual > 0;
  return { weight: k.weight, p, c, f, macroKcal, kcal: manual ? g.kcalManual : macroKcal, manual, grams };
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
  const digits = q.replace(/\s/g, '');
  if (/^\d{8,14}$/.test(digits)) {
    const v = codeVariants(digits);
    return store.customFoods().filter(f => v.includes(f.barcode));
  }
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
    if (l.quick || seen.has(l.foodId)) continue;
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
const OFF_FIELDS = 'code,product_name,product_name_fr,brands,nutriments,serving_quantity,serving_size,quantity,product_quantity,product_quantity_unit';
function fromOFF(prod) {
  const n = prod.nutriments || {};
  const kcal = n['energy-kcal_100g'] ?? (n.energy_100g != null ? n.energy_100g / 4.184 : null);
  const name = (prod.product_name_fr || prod.product_name || '').trim();
  if (!name || kcal == null) return null;
  const sq = parseFloat(prod.serving_quantity);
  const pack = parsePackage(prod);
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
    unit: pack?.unit || 'g',
    portion: sq > 0 ? { label: '1 portion', grams: Math.round(sq) } : null,
    package: pack && pack.amount > 0 && pack.amount <= 5000 ? { label: 'Le paquet', grams: pack.amount } : null,
  };
}

// Contenance du paquet : "200 g", "4 x 125 g", "1,5 L", "33 cl"
export function parsePackage(prod) {
  const unitOf = u => (/^(ml|cl|l|dl)$/i.test(u || '') ? 'ml' : 'g');
  const toBase = (v, u) => {
    u = (u || 'g').toLowerCase();
    return u === 'kg' || u === 'l' ? v * 1000 : u === 'cl' ? v * 10 : u === 'dl' ? v * 100 : v;
  };
  const q = String(prod.quantity || '').toLowerCase().replace(',', '.');
  const multi = q.match(/(\d+)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|dl|l)\b/);
  if (multi) return { amount: Math.round(toBase(+multi[1] * +multi[2], multi[3])), unit: unitOf(multi[3]) };
  const single = q.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|dl|l)\b/);
  if (single) return { amount: Math.round(toBase(+single[1], single[2])), unit: unitOf(single[2]) };
  const pq = parseFloat(prod.product_quantity);
  if (pq > 0) return { amount: Math.round(pq), unit: unitOf(prod.product_quantity_unit) };
  return null;
}

// Produit par code-barres : d'abord ceux déjà connus sur l'appareil, puis Open Food Facts
export async function lookupBarcode(code) {
  const variants = codeVariants(code);
  for (const v of variants) {
    const local = store.customFoods().find(f => f.barcode === v || f.id === 'off:' + v);
    if (local) return local;
  }
  for (const v of variants) {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${v}.json?fields=${OFF_FIELDS}`);
    if (!r.ok && r.status !== 404) throw new Error('Open Food Facts indisponible');
    const j = await r.json().catch(() => ({}));
    const f = j.product ? fromOFF({ ...j.product, code: v }) : null;
    if (f) return f;
  }
  return null;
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

// ---------- Saisie par phrase : « 200 g de riz, 150 g de poulet, 1 banane et 2 œufs »
const NUMBER_WORDS = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, demi: 0.5, 'demie': 0.5 };
const UNITS = [
  [/^(kg|kilos?|kilogrammes?)$/, 'kg'], [/^(g|gr|grs|grammes?)$/, 'g'],
  [/^(ml|millilitres?)$/, 'ml'], [/^(cl|centilitres?)$/, 'cl'], [/^(l|litres?)$/, 'l'],
  [/^(cas|cs|c\.?\s*a\.?\s*s\.?|c\.?\s*a\s*soupe|cuilleres?\s+a\s+soupe|cuil\.?\s+a\s+soupe)$/, 'cas'],
  [/^(cac|cc|c\.?\s*a\.?\s*c\.?|c\.?\s*a\s*cafe|cuilleres?\s+a\s+cafe|cuil\.?\s+a\s+cafe)$/, 'cac'],
  [/^(portions?|parts?|tranches?|verres?|bols?|pots?|poignees?|boites?|canettes?|barres?|sachets?|gourdes?|carres?|tasses?|assiettes?)$/, 'portion'],
];
const STOP = new Set(['de', 'd', 'du', 'des', 'la', 'le', 'les', 'l', 'un', 'une', 'au', 'aux', 'en', 'a']);

function readNumber(tok) {
  if (tok == null) return null;
  if (/^\d+([.,]\d+)?$/.test(tok)) return parseFloat(tok.replace(',', '.'));
  if (/^\d+\/\d+$/.test(tok)) { const [a, b] = tok.split('/').map(Number); return b ? a / b : null; }
  if (tok === '½') return 0.5;
  return NUMBER_WORDS[tok] ?? null;
}
function readUnit(words, i) {
  // unités en plusieurs mots (« cuillère à soupe »)
  for (const len of [4, 3, 2, 1]) {
    const chunk = words.slice(i, i + len).join(' ');
    for (const [re, u] of UNITS) if (re.test(chunk)) return { unit: u, used: len };
  }
  return null;
}

// Découpe un texte en éléments { qty, unit, name, raw }
export function parsePhrase(text) {
  const parts = normalize(text)
    .replace(/(\d)\s*(kg|g|gr|ml|cl|l)\b/g, '$1 $2') // « 200g » -> « 200 g »
    .split(/\s*(?:[,;\n+]|\bet\b|\bavec\b|\bplus\b)\s*/)
    .map(x => x.trim()).filter(Boolean);
  const out = [];
  for (const raw of parts) {
    let words = raw.split(/\s+/);
    let qty = null, unit = null;
    const n0 = readNumber(words[0]);
    if (n0 != null) {
      qty = n0; words = words.slice(1);
      if (words[0] === 'et' && /^demie?$/.test(words[1] || '')) { qty += 0.5; words = words.slice(2); }
      else if (/^demie?$/.test(words[0] || '')) { qty *= 0.5; words = words.slice(1); } // « une demi baguette »
      const u = readUnit(words, 0);
      if (u) { unit = u.unit; words = words.slice(u.used); }
    } else {
      // quantité à la fin : « riz 200 g »
      const k = words.findIndex((w, idx) => idx > 0 && readNumber(w) != null);
      if (k > 0) {
        qty = readNumber(words[k]);
        const u = readUnit(words, k + 1);
        if (u) unit = u.unit;
        words = words.slice(0, k);
      }
    }
    const name = words.filter(w => !STOP.has(w)).join(' ').trim();
    if (name) out.push({ raw, qty, unit, name });
  }
  return out;
}

const singular = w => (w.length > 3 ? w.replace(/(eaux|aux)$/, 'al').replace(/[sx]$/, '') : w);

// Trouve le meilleur aliment pour un nom (et des alternatives)
export function matchFood(name) {
  const recentIds = new Set(recentFoods(60).map(r => r.food.id));
  const tries = [name, name.split(' ').map(singular).join(' ')];
  const words = name.split(' ');
  for (let k = words.length - 1; k >= 1; k--) tries.push(words.slice(0, k).map(singular).join(' '));
  let found = [];
  for (const t of tries) { found = searchLocal(t, 12); if (found.length) break; }
  if (!found.length) return { food: null, alternatives: [] };
  const wantsRaw = /\bcru/.test(name);
  const scored = found.map((f, idx) => {
    const n = normalize(f.name);
    let score = idx;
    if (recentIds.has(f.id)) score -= 6;
    if (!wantsRaw && /\bcru/.test(n)) score += 4; // « riz » = riz cuit par défaut
    if (!wantsRaw && /\bcuit/.test(n)) score -= 1;
    return [score, f];
  }).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  return { food: scored[0], alternatives: scored.slice(0, 8) };
}

// Quantité en grammes (ou ml) pour un élément analysé et un aliment
export function gramsFor(item, food) {
  const q = item.qty ?? 1;
  const portion = food?.portion?.grams;
  switch (item.unit) {
    case 'kg': case 'l': return { grams: q * 1000, approx: false };
    case 'cl': return { grams: q * 10, approx: false };
    case 'g': case 'ml': return { grams: q, approx: false };
    case 'cas': return { grams: q * (food?.unit === 'ml' || /huile/i.test(food?.name || '') ? 13 : 15), approx: true };
    case 'cac': return { grams: q * 5, approx: true };
    default:
      if (/baguette/i.test(food?.name || '')) return { grams: q * 250, approx: true }; // une baguette entière ≈ 250 g
      if (portion) return { grams: q * portion, approx: item.qty == null };
      return { grams: q * 100, approx: true };
  }
}
