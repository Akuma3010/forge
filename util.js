export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

export const nowISO = () => new Date().toISOString();

// Accepte "47,5" comme "47.5"
export function parseNum(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
export const fmtNum = n => (n == null ? '' : nf.format(n));
export const fmtInt = n => nf0.format(Math.round(n || 0));
export function fmtVolume(kg) {
  kg = kg || 0;
  if (kg >= 10000) return nf1.format(kg / 1000) + ' t';
  return nf0.format(Math.round(kg)) + ' kg';
}
export const fmtInput = n => (n == null ? '' : String(n).replace('.', ','));

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const dLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const dShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const dFull = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const dMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const dTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
export const fmtDateLong = d => dLong.format(new Date(d));
export const fmtDateShort = d => dShort.format(new Date(d));
export const fmtDateFull = d => dFull.format(new Date(d));
export const fmtMonth = d => dMonth.format(new Date(d));
export const fmtTime = d => dTime.format(new Date(d));
export const capitalize = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export function fmtDuration(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
}
export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function startOfWeek(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // lundi
  return x;
}

// 1RM estimé (formule d'Epley)
export const e1rm = (w, r) => (!w || !r ? 0 : r === 1 ? w : w * (1 + r / 30));

export function toDateInput(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function withDate(iso, ymd) {
  const d = new Date(iso);
  const [y, m, day] = ymd.split('-').map(Number);
  d.setFullYear(y, m - 1, day);
  return d.toISOString();
}
