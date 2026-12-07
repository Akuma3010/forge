import * as store from './store.js';
import * as st from './stats.js';
import * as nu from './nutrition.js';
import * as sync from './sync.js';
import { lineChart, barChart, bindCharts } from './charts.js';
import { ICON } from './icons.js';
import {
  esc, fmtNum, fmtInt, fmtVolume, fmtInput, fmtDateLong, fmtDateShort, fmtDateFull, fmtMonth, fmtTime,
  fmtDuration, fmtClock, parseNum, capitalize, toDateInput, withDate, nowISO,
} from './util.js';

const $ = (s, r = document) => r.querySelector(s);
const view = $('#view'), overlay = $('#overlay'), tabbar = $('#tabbar');

const ui = {
  tab: 'home',
  progTab: 'stats',
  progEx: null,
  progMetric: 'weight',
  progRange: '3m',
  freq: 'week',
  calMonth: null,
  nutDate: null,
  stack: [],
};

// ============================================================ Petits helpers
const kg = n => `${fmtNum(n)} kg`;
const repRange = (a, b) => (b == null || a === b ? `${a}` : `${a}-${b}`);
const pColor = s => s.programColor || store.program(s.programId)?.color || 'var(--accent)';
const tickCompact = v => (v >= 1000 ? fmtNum(Math.round(v / 100) / 10) + 'k' : fmtNum(v));
const seg = (action, cur, opts, cls = '') =>
  `<div class="seg ${cls}">${opts.map(([v, l]) => `<button class="${v === cur ? 'on' : ''}" data-action="${action}" data-v="${v}">${l}</button>`).join('')}</div>`;
const empty = (title, text, icon = ICON.stack) =>
  `<div class="empty">${icon}<p>${title}</p><small>${text}</small></div>`;

function greeting() {
  const h = new Date().getHours();
  return h >= 18 || h < 5 ? 'Bonsoir' : 'Bonjour';
}

function suggestedProgram() {
  const ps = store.programs();
  if (!ps.length) return null;
  const last = store.doneSessions()[0];
  if (!last) return ps[0];
  const i = ps.findIndex(p => p.id === last.programId);
  return ps[(i + 1) % ps.length];
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

// Feuille d'action en bas de l'écran (remplace confirm()/prompt())
function sheet({ title, message, actions = [], input }) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    const cls = { primary: 'primary', danger: 'danger', cancel: 'ghost' };
    wrap.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet" role="dialog">
      <div class="sheet-grab"></div>
      ${title ? `<h3>${esc(title)}</h3>` : ''}${message ? `<p>${esc(message)}</p>` : ''}
      ${input ? `<input class="field sheet-input" type="text" inputmode="${input.inputmode || 'text'}" enterkeyhint="done" placeholder="${esc(input.placeholder || '')}" value="${esc(input.value || '')}">` : ''}
      <div class="sheet-actions">${actions.map((a, i) => `<button class="btn ${cls[a.style] || 'secondary'} block" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>
    </div>`;
    $('#sheet-root').appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('open'));
    const inp = wrap.querySelector('.sheet-input');
    if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 60);
    const close = v => {
      wrap.classList.remove('open');
      setTimeout(() => wrap.remove(), 220);
      resolve(v);
    };
    wrap.addEventListener('click', e => {
      if (e.target.classList.contains('sheet-backdrop')) return close(null);
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const a = actions[+b.dataset.i];
      if (input) close(a.value == null ? null : { value: a.value, text: inp.value.trim() });
      else close(a.value);
    });
  });
}

// ============================================================ Navigation
const TABS = [
  { id: 'home', label: 'Accueil', icon: ICON.home },
  { id: 'train', label: 'Entraînement', icon: ICON.dumbbell },
  { id: 'nutrition', label: 'Nutrition', icon: ICON.apple },
  { id: 'progress', label: 'Progression', icon: ICON.chart },
  { id: 'profile', label: 'Profil', icon: ICON.user },
];

function renderTabbar() {
  tabbar.innerHTML = TABS.map(t =>
    `<button class="tab ${ui.tab === t.id ? 'on' : ''}" data-action="tab" data-tab="${t.id}">${t.icon}<span>${t.label}</span></button>`).join('');
}

function renderTab(resetScroll) {
  const fn = { home: homeHTML, train: trainHTML, nutrition: nutritionHTML, progress: progressHTML, profile: profileHTML }[ui.tab];
  view.innerHTML = `<div class="page${resetScroll ? ' fade-in' : ''}">${fn()}</div>`;
  if (resetScroll) view.scrollTop = 0;
  bindCharts(view);
  if (ui.tab === 'profile') updateStorageInfo();
}

function go(tab) {
  ui.tab = tab;
  renderTabbar();
  renderTab(true);
}

// Pile d'écrans par-dessus les onglets (séance, détail, éditeur…)
function push(scr, anim = true) {
  const el = document.createElement('div');
  el.className = 'screen' + (scr.up ? ' up' : '') + (anim ? ' enter' : '');
  overlay.appendChild(el);
  scr.el = el;
  ui.stack.push(scr);
  drawScreen(scr);
  if (anim) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('enter')));
}
function drawScreen(scr) {
  const body = scr.el.querySelector('.scr-body');
  const y = body ? body.scrollTop : 0;
  scr.el.innerHTML = scr.render(scr);
  const nb = scr.el.querySelector('.scr-body');
  if (nb) nb.scrollTop = y;
  bindCharts(scr.el);
  scr.mount?.(scr);
}
const top = () => ui.stack[ui.stack.length - 1];
function pop({ refresh = true } = {}) {
  const scr = ui.stack.pop();
  if (!scr) return;
  scr.unmount?.(scr);
  scr.el.classList.add('leave');
  setTimeout(() => scr.el.remove(), 300);
  if (refresh) refreshAll();
}
function removeTopInstant() {
  const scr = ui.stack.pop();
  if (!scr) return;
  scr.unmount?.(scr);
  scr.el.remove();
}
function refreshAll() {
  renderTab(false);
  ui.stack.forEach(s => { if (s.key !== 'logger') drawScreen(s); });
}

function head(title, eyebrow = '', right = '') {
  return `<header class="scr-head"><button class="icon-btn" data-action="back" aria-label="Retour">${ICON.chevronL}</button>
  <div class="scr-title">${eyebrow ? `<small>${eyebrow}</small>` : ''}<h2>${title}</h2></div>${right || '<span class="icon-btn ghost"></span>'}</header>`;
}

// ============================================================ Composants
function sessionCardHTML(s) {
  const vol = st.sessionVolume(s), sets = st.sessionSets(s);
  const names = s.entries.filter(e => st.doneSetsOf(e).length).map(e => store.exName(e.exerciseId, e.name));
  return `<button class="card session-card" style="--pc:${pColor(s)}" data-action="open-session" data-id="${s.id}">
    <div class="sc-top"><span class="tag">${esc(s.programName)}</span><span class="muted small">${capitalize(fmtDateFull(s.startedAt))}</span></div>
    <div class="sc-metrics">
      <div><b>${fmtVolume(vol)}</b><small>Volume</small></div>
      <div><b>${sets}</b><small>Séries</small></div>
      <div><b>${fmtDuration(st.sessionDuration(s))}</b><small>Durée</small></div>
    </div>
    ${names.length ? `<p class="sc-names">${esc(names.slice(0, 3).join(' · '))}${names.length > 3 ? ` · +${names.length - 3}` : ''}</p>` : ''}
  </button>`;
}

function prRowHTML(e) {
  const name = store.exName(e.exerciseId, e.name);
  const value = e.type === 'weight' ? `${kg(e.weight)} × ${e.reps}` : `${kg(e.weight)} × ${e.reps}`;
  const label = e.type === 'weight' ? 'Record de charge' : `Record 1RM est. ${fmtNum(Math.round(e.e1rm * 10) / 10)} kg`;
  return `<button class="pr-row" data-action="open-exercise" data-id="${e.exerciseId}">
    <span class="pr-ic">${ICON.trophy}</span>
    <span class="pr-txt"><b>${esc(name)}</b><small>${label} · ${fmtDateShort(e.session.startedAt)}</small></span>
    <span class="pr-val">${value}</span></button>`;
}

// ============================================================ ACCUEIL
function homeHTML() {
  const name = (store.data.profile.firstName || '').trim();
  const active = store.activeSession();
  const done = store.doneSessions();
  const last = done[0];
  const t = st.totals();
  const sugg = suggestedProgram();

  let hero = '';
  if (active) {
    const tot = active.entries.reduce((a, e) => a + e.sets.length, 0);
    const dn = active.entries.reduce((a, e) => a + e.sets.filter(s => s.done).length, 0);
    hero = `<button class="hero" style="--pc:${pColor(active)}" data-action="resume-session">
      <div class="hero-main"><span class="pill live"><i></i>Séance en cours</span><h2>${esc(active.programName)}</h2>
      <p>${dn}/${tot} séries validées · ${fmtDuration(Date.now() - new Date(active.startedAt))}</p></div>
      <span class="hero-cta">Reprendre ${ICON.chevronR}</span></button>`;
  } else if (sugg) {
    const sets = sugg.items.reduce((a, it) => a + it.sets, 0);
    hero = `<button class="hero" style="--pc:${sugg.color}" data-action="start-program" data-id="${sugg.id}">
      <div class="hero-main"><span class="pill">${last ? 'Prochaine séance' : 'Première séance'}</span><h2>${esc(sugg.name)}</h2>
      <p>${sugg.items.length} exercices · ${sets} séries</p></div>
      <span class="hero-cta">Commencer ${ICON.play}</span></button>`;
  }

  const quick = `<section class="section"><div class="sec-head"><h3>Accès rapide</h3></div>
    <div class="quick-grid">${store.programs().map(p => `<button class="quick" style="--pc:${p.color}" data-action="start-program" data-id="${p.id}">
      <span class="quick-dot"></span><b>${esc(p.name)}</b><small>${p.items.length} exos</small></button>`).join('')}</div></section>`;

  const stats = `<div class="stat-row">
    <div class="stat"><small>Séances</small><b>${t.count}</b></div>
    <div class="stat"><small>Volume total</small><b>${fmtVolume(t.volume)}</b></div>
    <div class="stat"><small>Cette semaine</small><b>${t.week}</b></div></div>`;

  const lastBlock = `<section class="section"><div class="sec-head"><h3>Dernière séance</h3>${last ? '<button class="link" data-action="go-history">Historique</button>' : ''}</div>
    ${last ? sessionCardHTML(last) : `<div class="card">${empty('Aucune séance pour l’instant', 'Ton historique se remplira automatiquement après ta première séance.', ICON.calendar)}</div>`}</section>`;

  const weeks = st.weeklyCounts(8);
  const prs = st.recentPRs(3);
  const prog = `<section class="section"><div class="sec-head"><h3>Progression récente</h3><button class="link" data-action="tab" data-tab="progress">Tout voir</button></div>
    <div class="card"><div class="card-label">Séances par semaine</div>
    ${barChart(weeks.map((w, i) => ({ label: `${w.start.getDate()}/${w.start.getMonth() + 1}`, value: w.count, on: i === weeks.length - 1 })), { height: 110 })}
    ${prs.length ? `<div class="card-label mt">Derniers records</div><div class="pr-list">${prs.map(prRowHTML).join('')}</div>` : `<p class="hint">Tes records personnels apparaîtront ici dès que tu battras une ancienne performance.</p>`}
    </div></section>`;

  return `<header class="hello"><p class="eyebrow">${capitalize(fmtDateLong(new Date()))}</p>
    <h1>${greeting()}${name ? ' ' + esc(name) : ''}</h1></header>
    ${hero}${quick}${nutritionCardHTML()}${stats}${lastBlock}${prog}`;
}

// ============================================================ ENTRAÎNEMENT
function trainHTML() {
  const active = store.activeSession();
  const done = store.doneSessions();
  const banner = active ? `<button class="banner" style="--pc:${pColor(active)}" data-action="resume-session">
      <span class="pill live"><i></i>En cours</span><b>${esc(active.programName)}</b><span class="banner-cta">Reprendre ${ICON.chevronR}</span></button>` : '';
  const cards = store.programs().map(p => {
    const lastDone = done.find(s => s.programId === p.id);
    const sets = p.items.reduce((a, it) => a + it.sets, 0);
    return `<article class="card prog-card" style="--pc:${p.color}">
      <div class="pc-head"><div><h3>${esc(p.name)}</h3><small>${p.items.length} exercices · ${sets} séries${lastDone ? ` · dernière le ${fmtDateShort(lastDone.startedAt)}` : ''}</small></div></div>
      <ol class="pc-list">${p.items.map(it => `<li><span>${esc(store.exName(it.exerciseId))}</span><em>${it.sets} × ${repRange(it.repMin, it.repMax)}</em></li>`).join('')}</ol>
      <button class="btn primary block" data-action="start-program" data-id="${p.id}">${active?.programId === p.id ? 'Reprendre' : 'Commencer'} ${ICON.play}</button>
    </article>`;
  }).join('');
  return `<header class="page-head"><h1>Entraînement</h1><p class="muted">Choisis ta séance du jour</p></header>${banner}${cards || empty('Aucun programme', 'Crée un programme depuis ton profil.')}`;
}

async function startProgram(id) {
  const active = store.activeSession();
  if (active) {
    if (active.programId === id) return openLogger(active, 'live');
    const v = await sheet({
      title: `Séance ${active.programName} en cours`,
      message: 'Tu as déjà une séance ouverte.',
      actions: [
        { label: 'Reprendre la séance en cours', value: 'resume', style: 'primary' },
        { label: `Abandonner et démarrer ${store.program(id).name}`, value: 'replace', style: 'danger' },
        { label: 'Annuler', value: null, style: 'cancel' },
      ],
    });
    if (v === 'resume') return openLogger(active, 'live');
    if (v !== 'replace') return;
    await store.deleteSession(active.id);
  }
  const s = await store.startSession(id);
  openLogger(s, 'live');
}

// ============================================================ SAISIE DE SÉANCE
let saveTimer = null, pendingSave = null;
function scheduleSave(scr) {
  if (scr.mode !== 'live') return;
  pendingSave = scr.session;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 300);
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (!pendingSave) return;
  const s = pendingSave;
  pendingSave = null;
  await store.saveSession(s);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
window.addEventListener('pagehide', flushSave);

function openLogger(session, mode = 'live') {
  const work = mode === 'edit' ? structuredClone(session) : session;
  push({ key: 'logger', up: true, session: work, mode, dirty: false, prev: [], render: loggerHTML, mount: mountLogger, unmount: s => clearInterval(s.timer) });
}

function loggerHTML(scr) {
  const s = scr.session;
  scr.prev = s.entries.map(en => st.lastPerformance(en.exerciseId, { before: s.startedAt, excludeId: s.id }));
  const right = scr.mode === 'live'
    ? `<div class="timer" id="lg-timer">${fmtClock(Date.now() - new Date(s.startedAt))}</div>`
    : `<input class="date-input" type="date" data-change="logger-date" value="${toDateInput(s.startedAt)}">`;
  return `<header class="scr-head">
      <button class="icon-btn" data-action="logger-close" aria-label="Fermer">${scr.mode === 'live' ? ICON.chevronD : ICON.chevronL}</button>
      <div class="scr-title"><small>${scr.mode === 'live' ? 'Séance en cours' : 'Modifier la séance'}</small><h2 style="color:${pColor(s)}">${esc(s.programName)}</h2></div>
      ${right}</header>
    <div class="progress"><i id="lg-progress"></i></div>
    <div class="scr-body logger">${s.entries.map((_, i) => exCardHTML(scr, i)).join('')}
      <p class="hint center">Astuce : touche ✓ sans rien écrire pour reprendre les valeurs grisées.</p></div>
    <footer class="scr-foot">${scr.mode === 'live'
      ? `<button class="btn primary block lg" data-action="logger-finish">Terminer la séance</button>`
      : `<button class="btn primary block lg" data-action="logger-save">Enregistrer les modifications</button>`}</footer>`;
}

function exCardHTML(scr, i) {
  const en = scr.session.entries[i];
  const prev = scr.prev[i];
  const done = en.sets.filter(s => s.done).length;
  const prevHTML = prev
    ? `<div class="ex-prev"><span class="lbl">Dernière séance · ${fmtDateShort(prev.session.startedAt)}</span>
       <div class="chips">${prev.sets.map((s, j) => `<span class="chip"><em>S${j + 1}</em>${fmtNum(s.weight)} kg × ${s.reps}${s.rir != null ? ` <i>RIR ${s.rir}</i>` : ''}</span>`).join('')}</div></div>`
    : `<div class="ex-prev"><span class="lbl">Première fois sur cet exercice</span></div>`;
  return `<section class="card ex-card${done && done === en.sets.length ? ' complete' : ''}" data-card="${i}">
    <div class="ex-head"><div><h3>${esc(store.exName(en.exerciseId, en.name))}</h3>
      <small>${en.plannedSets} × ${repRange(en.repMin, en.repMax)} reps prévues</small></div>
      <span class="ex-count" data-count="${i}">${done}/${en.sets.length}</span></div>
    ${prevHTML}
    ${en.sets.length ? `<div class="set-grid set-labels"><span>Série</span><span>kg</span><span>Reps</span><span>RIR</span><span></span></div>` : ''}
    ${en.sets.map((s, j) => setRowHTML(scr, i, j)).join('')}
    <div class="ex-actions">
      <button class="btn-soft" data-action="set-add" data-ex="${i}">${ICON.plus} Série</button>
      ${en.sets.length ? `<button class="btn-soft" data-action="set-remove-last" data-ex="${i}">${ICON.minus} Retirer</button>` : ''}
    </div></section>`;
}

function placeholderFor(scr, i, j) {
  const en = scr.session.entries[i];
  const prevSets = scr.prev[i]?.sets || [];
  const before = en.sets[j - 1];
  const weight = before && before.weight != null ? before.weight : (prevSets[j]?.weight ?? prevSets.at(-1)?.weight ?? null);
  const reps = prevSets[j]?.reps ?? (before?.reps ?? null);
  return { weight, reps, rir: prevSets[j]?.rir ?? null };
}

function setRowHTML(scr, i, j) {
  const s = scr.session.entries[i].sets[j];
  const ph = placeholderFor(scr, i, j);
  return `<div class="set-grid set-row${s.done ? ' done' : ''}" data-row="${i}-${j}">
    <button class="set-num" data-action="set-menu" data-ex="${i}" data-set="${j}">${j + 1}</button>
    <input class="num" data-field="weight" data-ex="${i}" data-set="${j}" inputmode="decimal" autocomplete="off" value="${fmtInput(s.weight)}" placeholder="${fmtInput(ph.weight)}">
    <input class="num" data-field="reps" data-ex="${i}" data-set="${j}" inputmode="numeric" autocomplete="off" value="${s.reps ?? ''}" placeholder="${ph.reps ?? ''}">
    <input class="num rir" data-field="rir" data-ex="${i}" data-set="${j}" inputmode="numeric" autocomplete="off" value="${s.rir ?? ''}" placeholder="${ph.rir ?? '-'}">
    <button class="check" data-action="set-check" data-ex="${i}" data-set="${j}" aria-label="Valider la série">${ICON.check}</button>
  </div>`;
}

function mountLogger(scr) {
  const el = scr.el;
  updateProgress(scr);
  if (scr.mode === 'live') {
    clearInterval(scr.timer);
    scr.timer = setInterval(() => {
      const t = el.querySelector('#lg-timer');
      if (t) t.textContent = fmtClock(Date.now() - new Date(scr.session.startedAt));
    }, 1000);
  }
  if (el._wired) return;
  el._wired = true;
  el.addEventListener('input', e => {
    const t = e.target;
    if (!t.dataset.field) return;
    const i = +t.dataset.ex, j = +t.dataset.set;
    const set = scr.session.entries[i].sets[j];
    const v = parseNum(t.value);
    set[t.dataset.field] = t.dataset.field === 'weight' ? v : (v == null ? null : Math.round(v));
    scr.dirty = true;
    refreshPlaceholders(scr, i);
    scheduleSave(scr);
  });
  el.addEventListener('focusin', e => {
    if (e.target.matches('input.num')) setTimeout(() => e.target.select(), 0);
  });
}

function refreshPlaceholders(scr, i) {
  const en = scr.session.entries[i];
  en.sets.forEach((_, j) => {
    const row = scr.el.querySelector(`[data-row="${i}-${j}"]`);
    if (!row) return;
    const ph = placeholderFor(scr, i, j);
    row.querySelector('[data-field=weight]').placeholder = fmtInput(ph.weight);
    row.querySelector('[data-field=reps]').placeholder = ph.reps ?? '';
  });
}

function updateProgress(scr) {
  const all = scr.session.entries.flatMap(e => e.sets);
  const pct = all.length ? all.filter(s => s.done).length / all.length * 100 : 0;
  const bar = scr.el.querySelector('#lg-progress');
  if (bar) bar.style.width = pct + '%';
}

function redrawCard(scr, i) {
  const card = scr.el.querySelector(`[data-card="${i}"]`);
  card.outerHTML = exCardHTML(scr, i);
  updateProgress(scr);
}

function toggleSet(scr, i, j) {
  const en = scr.session.entries[i], s = en.sets[j];
  const row = scr.el.querySelector(`[data-row="${i}-${j}"]`);
  if (s.done) {
    s.done = false;
  } else {
    const ph = placeholderFor(scr, i, j);
    if (s.weight == null && ph.weight != null) s.weight = ph.weight;
    if (s.reps == null && ph.reps != null) s.reps = ph.reps;
    if (!s.reps) {
      toast('Indique le nombre de répétitions');
      row.querySelector('[data-field=reps]').focus();
      return;
    }
    if (s.weight == null) s.weight = 0;
    s.done = true;
    if (document.activeElement && row.contains(document.activeElement)) document.activeElement.blur();
  }
  row.querySelector('[data-field=weight]').value = fmtInput(s.weight);
  row.querySelector('[data-field=reps]').value = s.reps ?? '';
  row.classList.toggle('done', s.done);
  const dn = en.sets.filter(x => x.done).length;
  scr.el.querySelector(`[data-count="${i}"]`).textContent = `${dn}/${en.sets.length}`;
  scr.el.querySelector(`[data-card="${i}"]`).classList.toggle('complete', dn === en.sets.length);
  refreshPlaceholders(scr, i);
  updateProgress(scr);
  scr.dirty = true;
  scheduleSave(scr);
}

async function setMenu(scr, i, j) {
  const v = await sheet({
    title: `Série ${j + 1}`,
    actions: [
      { label: 'Supprimer cette série', value: 'del', style: 'danger' },
      { label: 'Annuler', value: null, style: 'cancel' },
    ],
  });
  if (v !== 'del') return;
  scr.session.entries[i].sets.splice(j, 1);
  scr.dirty = true;
  redrawCard(scr, i);
  scheduleSave(scr);
}

// Séries remplies mais pas cochées : on demande quoi en faire
async function resolveUnchecked(s) {
  const pending = s.entries.flatMap(en => en.sets.filter(x => !x.done && x.reps > 0));
  if (!pending.length) return 'none';
  const v = await sheet({
    title: `${pending.length} série${pending.length > 1 ? 's' : ''} remplie${pending.length > 1 ? 's' : ''} sans être validée${pending.length > 1 ? 's' : ''}`,
    message: 'Veux-tu les compter dans la séance ?',
    actions: [
      { label: 'Oui, les valider', value: 'validate', style: 'primary' },
      { label: 'Non, les ignorer', value: 'ignore' },
      { label: 'Revenir à la séance', value: null, style: 'cancel' },
    ],
  });
  if (v === 'validate') pending.forEach(x => { x.done = true; if (x.weight == null) x.weight = 0; });
  return v;
}
const cleanSets = s => s.entries.forEach(en => { en.sets = en.sets.filter(st.isDone); });

async function finishSession(scr) {
  const s = scr.session;
  const r = await resolveUnchecked(s);
  if (r === null) return;
  const count = s.entries.reduce((a, en) => a + en.sets.filter(st.isDone).length, 0);
  if (!count) {
    const v = await sheet({
      title: 'Aucune série validée',
      message: 'Cette séance ne contient aucune série terminée.',
      actions: [
        { label: 'Abandonner la séance', value: 'discard', style: 'danger' },
        { label: 'Revenir à la séance', value: null, style: 'cancel' },
      ],
    });
    if (v === 'discard') {
      pendingSave = null;
      await store.deleteSession(s.id);
      pop();
      toast('Séance abandonnée');
    }
    return;
  }
  if (r === 'none') {
    const v = await sheet({
      title: 'Terminer la séance ?',
      message: `${count} série${count > 1 ? 's' : ''} validée${count > 1 ? 's' : ''}. Elle sera enregistrée dans ton historique.`,
      actions: [
        { label: 'Terminer et enregistrer', value: 'ok', style: 'primary' },
        { label: 'Revenir à la séance', value: null, style: 'cancel' },
      ],
    });
    if (v !== 'ok') return;
  }
  pendingSave = null;
  cleanSets(s);
  s.status = 'done';
  s.endedAt = nowISO();
  await store.saveSession(s);
  removeTopInstant();
  openSummary(s.id);
}

async function closeLogger(scr) {
  if (scr.mode === 'live') {
    await flushSave();
    pop();
    return;
  }
  if (scr.dirty) {
    const v = await sheet({
      title: 'Quitter sans enregistrer ?',
      actions: [
        { label: 'Quitter sans enregistrer', value: 'quit', style: 'danger' },
        { label: 'Continuer la modification', value: null, style: 'cancel' },
      ],
    });
    if (v !== 'quit') return;
  }
  pop();
}

async function saveEdit(scr) {
  const s = scr.session;
  const r = await resolveUnchecked(s);
  if (r === null) return;
  cleanSets(s);
  if (!st.sessionSets(s)) {
    const v = await sheet({
      title: 'Séance vide',
      message: 'Il ne reste aucune série. Supprimer cette séance ?',
      actions: [
        { label: 'Supprimer la séance', value: 'del', style: 'danger' },
        { label: 'Annuler', value: null, style: 'cancel' },
      ],
    });
    if (v === 'del') {
      await store.deleteSession(s.id);
      removeTopInstant();
      pop();
      toast('Séance supprimée');
    } else {
      drawScreen(scr);
    }
    return;
  }
  await store.saveSession(s);
  scr.dirty = false;
  pop();
  toast('Séance mise à jour');
}

function loggerDate(scr, ymd) {
  if (!ymd) return;
  const s = scr.session;
  const dur = s.endedAt ? new Date(s.endedAt) - new Date(s.startedAt) : 0;
  s.startedAt = withDate(s.startedAt, ymd);
  if (s.endedAt) s.endedAt = new Date(new Date(s.startedAt).getTime() + dur).toISOString();
  scr.dirty = true;
  drawScreen(scr);
}

// ============================================================ RÉSUMÉ DE FIN
function openSummary(id) {
  push({
    key: 'summary', up: true, id,
    render: scr => {
      const s = store.session(scr.id);
      const prs = st.sessionPRs(s);
      return `<div class="scr-body summary">
        <div class="sum-badge">${ICON.check}</div>
        <h1>Séance terminée</h1>
        <p class="muted">${esc(s.programName)} · ${capitalize(fmtDateFull(s.startedAt))}</p>
        <div class="stat-row">
          <div class="stat"><small>Durée</small><b>${fmtDuration(st.sessionDuration(s))}</b></div>
          <div class="stat"><small>Volume</small><b>${fmtVolume(st.sessionVolume(s))}</b></div>
          <div class="stat"><small>Séries</small><b>${st.sessionSets(s)}</b></div>
        </div>
        ${prs.length ? `<div class="card"><div class="card-label">Nouveaux records</div><div class="pr-list">${prs.map(prRowHTML).join('')}</div></div>` : ''}
        <p class="hint center">Tout est enregistré dans ton historique.</p>
      </div>
      <footer class="scr-foot two">
        <button class="btn secondary block" data-action="summary-detail" data-id="${s.id}">Voir le détail</button>
        <button class="btn primary block" data-action="back">Terminé</button>
      </footer>`;
    },
  });
}

// ============================================================ PROGRESSION
const METRICS = {
  weight: { label: 'Charge', get: h => h.maxWeight, fmt: v => kg(v), sub: h => `× ${h.maxWeightReps} reps`, delta: v => kg(v) },
  e1rm: { label: '1RM est.', get: h => Math.round(h.e1rm * 10) / 10, fmt: v => kg(v), sub: h => `${fmtNum(h.bestSet.weight)} kg × ${h.bestSet.reps}`, delta: v => kg(v) },
  reps: { label: 'Reps', get: h => h.reps, fmt: v => `${v} reps`, sub: h => `${h.sets.length} séries`, delta: v => `${fmtNum(v)} reps` },
  volume: { label: 'Volume', get: h => h.volume, fmt: v => fmtVolume(v), sub: h => `${h.sets.length} séries`, delta: v => fmtVolume(v), tick: tickCompact },
};
const RANGES = { '1m': 30, '3m': 91, '6m': 182, '1y': 365, all: null };
function inRange(list, dateOf) {
  const d = RANGES[ui.progRange];
  if (!d) return list;
  const cut = Date.now() - d * 864e5;
  return list.filter(x => new Date(dateOf(x)).getTime() >= cut);
}

function exerciseChartHTML(exId) {
  const M = METRICS[ui.progMetric];
  const h = inRange(st.exerciseHistory(exId), x => x.date);
  const pts = h.map(x => ({ x: x.date, y: M.get(x), sub: M.sub(x) }));
  let delta = '';
  if (pts.length >= 2) {
    const d = pts.at(-1).y - pts[0].y;
    const cls = d > 0 ? 'up' : d < 0 ? 'down' : '';
    delta = `<span class="delta ${cls}">${d > 0 ? '+' : d < 0 ? '−' : ''}${M.delta(Math.abs(Math.round(d * 10) / 10))}</span> <span class="muted small">depuis le ${fmtDateShort(pts[0].x)}</span>`;
  } else if (pts.length === 1) delta = `<span class="muted small">1 séance sur la période</span>`;
  return `${seg('prog-metric', ui.progMetric, Object.entries(METRICS).map(([k, m]) => [k, m.label]), 'small')}
    <div class="chart-meta">${delta}</div>
    ${lineChart(pts, { fmt: M.fmt, tick: M.tick })}
    ${seg('prog-range', ui.progRange, [['1m', '1M'], ['3m', '3M'], ['6m', '6M'], ['1y', '1A'], ['all', 'Tout']], 'small chips')}`;
}

function recordTilesHTML(exId) {
  const r = st.exerciseRecords(exId);
  if (!r) return '';
  return `<div class="rec-grid">
    <div class="rec"><small>Charge max</small><b>${kg(r.weight.maxWeight)}</b><em>× ${r.weight.maxWeightReps} · ${fmtDateShort(r.weight.date)}</em></div>
    <div class="rec"><small>1RM estimé</small><b>${kg(Math.round(r.e1rm.e1rm * 10) / 10)}</b><em>${fmtNum(r.e1rm.bestSet.weight)} × ${r.e1rm.bestSet.reps}</em></div>
    <div class="rec"><small>Meilleur volume</small><b>${fmtVolume(r.volume.volume)}</b><em>${fmtDateShort(r.volume.date)}</em></div>
  </div>`;
}

function progressHTML() {
  return `<header class="page-head"><h1>Progression</h1></header>
    ${seg('prog-tab', ui.progTab, [['stats', 'Statistiques'], ['history', 'Historique']], 'big')}
    ${ui.progTab === 'stats' ? statsHTML() : historyHTML()}`;
}

function statsHTML() {
  const done = store.doneSessions();
  if (!done.length) return `<div class="card">${empty('Pas encore de statistiques', 'Termine ta première séance pour voir apparaître tes courbes, tes records et tes volumes.', ICON.chart)}</div>`;
  const t = st.totals();
  const exList = st.exercisesWithHistory();
  if (!exList.find(e => e.id === ui.progEx)) ui.progEx = exList[0]?.id;

  const groups = {};
  exList.forEach(e => { (groups[e.program] ||= []).push(e); });
  const select = `<label class="select-wrap"><select data-change="prog-ex">${Object.entries(groups).map(([g, list]) =>
    `<optgroup label="${esc(g)}">${list.map(e => `<option value="${e.id}" ${e.id === ui.progEx ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</optgroup>`).join('')}</select>${ICON.chevronD}</label>`;

  const volPts = inRange([...done].reverse(), s => s.startedAt).map(s => ({ x: s.startedAt, y: st.sessionVolume(s), sub: s.programName }));
  const freq = ui.freq === 'week'
    ? st.weeklyCounts(12).map((w, i, a) => ({ label: `${w.start.getDate()}/${w.start.getMonth() + 1}`, value: w.count, on: i === a.length - 1 }))
    : st.monthlyCounts(12).map((m, i, a) => ({ label: new Intl.DateTimeFormat('fr-FR', { month: 'narrow' }).format(m.start), value: m.count, on: i === a.length - 1 }));

  const records = exList.map(e => {
    const r = st.exerciseRecords(e.id);
    return `<button class="list-row" data-action="open-exercise" data-id="${e.id}">
      <span class="lr-main"><b>${esc(e.name)}</b><small>${e.count} séance${e.count > 1 ? 's' : ''} · 1RM est. ${kg(Math.round(r.e1rm.e1rm * 10) / 10)}</small></span>
      <span class="lr-val">${kg(r.weight.maxWeight)}<small>× ${r.weight.maxWeightReps}</small></span>${ICON.chevronR}</button>`;
  }).join('');

  return `<div class="stat-grid">
      <div class="stat"><small>Séances</small><b>${t.count}</b></div>
      <div class="stat"><small>Volume total</small><b>${fmtVolume(t.volume)}</b></div>
      <div class="stat"><small>Cette semaine</small><b>${t.week}</b></div>
      <div class="stat"><small>Ce mois</small><b>${t.month}</b></div>
    </div>
    <section class="section"><div class="sec-head"><h3>Par exercice</h3></div>
      <div class="card">${select}${exerciseChartHTML(ui.progEx)}${recordTilesHTML(ui.progEx)}
      <button class="btn secondary block mt" data-action="open-exercise" data-id="${ui.progEx}">Historique détaillé ${ICON.chevronR}</button></div></section>
    <section class="section"><div class="sec-head"><h3>Volume par séance</h3></div>
      <div class="card">${lineChart(volPts, { fmt: v => fmtVolume(v), tick: tickCompact })}</div></section>
    <section class="section"><div class="sec-head"><h3>Fréquence</h3>${seg('freq', ui.freq, [['week', 'Semaine'], ['month', 'Mois']], 'small inline')}</div>
      <div class="card">${barChart(freq, { height: 130 })}</div></section>
    <section class="section"><div class="sec-head"><h3>Records personnels</h3></div><div class="card list">${records}</div></section>`;
}

function calendarHTML() {
  const now = new Date();
  const m = ui.calMonth || new Date(now.getFullYear(), now.getMonth(), 1);
  ui.calMonth = m;
  const offset = (m.getDay() + 6) % 7;
  const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const byDay = new Map();
  store.doneSessions().forEach(s => {
    const d = new Date(s.startedAt);
    if (d.getFullYear() === m.getFullYear() && d.getMonth() === m.getMonth()) {
      if (!byDay.has(d.getDate())) byDay.set(d.getDate(), []);
      byDay.get(d.getDate()).push(s);
    }
  });
  const isThisMonth = now.getFullYear() === m.getFullYear() && now.getMonth() === m.getMonth();
  let cells = '<span></span>'.repeat(offset);
  for (let d = 1; d <= days; d++) {
    const list = byDay.get(d);
    const today = isThisMonth && d === now.getDate();
    cells += list
      ? `<button class="cal-day has${today ? ' today' : ''}" data-action="cal-day" data-day="${d}" style="--pc:${pColor(list[0])}">${d}<i></i></button>`
      : `<span class="cal-day${today ? ' today' : ''}">${d}</span>`;
  }
  return `<div class="card cal">
    <div class="cal-head"><button class="icon-btn sm" data-action="cal-prev">${ICON.chevronL}</button><b>${capitalize(fmtMonth(m))}</b><button class="icon-btn sm" data-action="cal-next">${ICON.chevronR}</button></div>
    <div class="cal-grid wd">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(x => `<span>${x}</span>`).join('')}</div>
    <div class="cal-grid">${cells}</div></div>`;
}

function historyHTML() {
  const done = store.doneSessions();
  if (!done.length) return `${calendarHTML()}<div class="card mt">${empty('Historique vide', 'Chaque séance terminée apparaîtra ici avec sa date, ses exercices, ses charges et son volume.', ICON.calendar)}</div>`;
  const groups = [];
  done.forEach(s => {
    const k = fmtMonth(s.startedAt);
    if (!groups.length || groups.at(-1).k !== k) groups.push({ k, list: [] });
    groups.at(-1).list.push(s);
  });
  return calendarHTML() + groups.map(g => `<h4 class="month">${capitalize(g.k)} <span>${g.list.length} séance${g.list.length > 1 ? 's' : ''}</span></h4>${g.list.map(sessionCardHTML).join('')}`).join('');
}

// ============================================================ DÉTAIL D'UNE SÉANCE
function openSessionDetail(id) {
  push({ key: 'session', id, render: sessionDetailHTML });
}
function sessionDetailHTML(scr) {
  const s = store.session(scr.id);
  if (!s || s.deletedAt) return `${head('Séance')}<div class="scr-body">${empty('Séance supprimée', '')}</div>`;
  const done = s.entries.filter(e => st.doneSetsOf(e).length);
  const skipped = s.entries.filter(e => !st.doneSetsOf(e).length);
  const blocks = done.map(en => {
    const sets = st.doneSetsOf(en);
    const vol = sets.reduce((a, x) => a + st.setVol(x), 0);
    return `<div class="card det-ex"><button class="det-title" data-action="open-exercise" data-id="${en.exerciseId}"><b>${esc(store.exName(en.exerciseId, en.name))}</b>${ICON.chevronR}</button>
      <table class="det-sets"><tbody>${sets.map((x, j) => `<tr><td class="muted">Série ${j + 1}</td><td><b>${fmtNum(x.weight)}</b> kg</td><td><b>${x.reps}</b> reps</td><td class="muted">${x.rir != null ? 'RIR ' + x.rir : ''}</td></tr>`).join('')}</tbody></table>
      <div class="det-foot"><span>Volume</span><b>${fmtVolume(vol)}</b></div></div>`;
  }).join('');
  return `${head(esc(s.programName), capitalize(fmtDateFull(s.startedAt)) + (s.endedAt ? ' · ' + fmtTime(s.startedAt) : ''))}
    <div class="scr-body">
      <div class="stat-row">
        <div class="stat"><small>Volume</small><b>${fmtVolume(st.sessionVolume(s))}</b></div>
        <div class="stat"><small>Séries</small><b>${st.sessionSets(s)}</b></div>
        <div class="stat"><small>Durée</small><b>${fmtDuration(st.sessionDuration(s))}</b></div>
      </div>
      ${blocks}
      ${skipped.length ? `<p class="hint">Non réalisés : ${skipped.map(e => esc(store.exName(e.exerciseId, e.name))).join(', ')}</p>` : ''}
      <div class="row-btns">
        <button class="btn secondary block" data-action="session-edit" data-id="${s.id}">${ICON.edit} Modifier</button>
        <button class="btn danger-soft block" data-action="session-delete" data-id="${s.id}">${ICON.trash} Supprimer</button>
      </div>
    </div>`;
}

// ============================================================ DÉTAIL D'UN EXERCICE
function openExercise(id) {
  push({ key: 'exercise', exId: id, render: exerciseDetailHTML });
}
function exerciseDetailHTML(scr) {
  const id = scr.exId;
  const h = st.exerciseHistory(id);
  const name = esc(store.exName(id, h[0]?.session.entries.find(e => e.exerciseId === id)?.name));
  if (!h.length) return `${head(name, 'Exercice')}<div class="scr-body">${empty('Aucune donnée', 'Cet exercice n’a pas encore été réalisé.')}</div>`;
  const rows = [...h].reverse().map(x => `<button class="card hist-row" data-action="open-session" data-id="${x.session.id}">
      <div class="hr-top"><b>${capitalize(fmtDateFull(x.date))}</b><span class="tag" style="--pc:${pColor(x.session)}">${esc(x.session.programName)}</span></div>
      <div class="chips">${x.sets.map(s => `<span class="chip">${fmtNum(s.weight)} × ${s.reps}${s.rir != null ? ` <i>RIR ${s.rir}</i>` : ''}</span>`).join('')}</div>
      <div class="hr-foot"><span>1RM est. <b>${kg(Math.round(x.e1rm * 10) / 10)}</b></span><span>Volume <b>${fmtVolume(x.volume)}</b></span></div>
    </button>`).join('');
  return `${head(name, 'Exercice')}<div class="scr-body">
    ${recordTilesHTML(id)}
    <div class="card mt">${exerciseChartHTML(id)}</div>
    <div class="sec-head"><h3>${h.length} séance${h.length > 1 ? 's' : ''}</h3></div>${rows}</div>`;
}

// ============================================================ NUTRITION
const MACRO = { p: ['Protéines', '#4DA8FF'], c: ['Glucides', '#FFC53D'], f: ['Lipides', '#FF5FA2'] };
const todayKey = () => toDateInput(new Date());
const r0 = n => Math.round(n || 0);
function shiftDay(key, d) {
  const x = new Date(key + 'T12:00:00');
  x.setDate(x.getDate() + d);
  return toDateInput(x);
}
function dayLabel(key) {
  if (key === todayKey()) return 'Aujourd’hui';
  if (key === shiftDay(todayKey(), -1)) return 'Hier';
  return capitalize(fmtDateFull(key + 'T12:00:00'));
}

function ringHTML(v, target) {
  const R = 54, C = 2 * Math.PI * R, pct = Math.min(1, target ? v / target : 0);
  return `<svg class="ring" viewBox="0 0 132 132"><circle cx="66" cy="66" r="${R}" class="ring-bg"/>
    ${pct > 0.005 ? '' : '<!--'}<circle cx="66" cy="66" r="${R}" class="ring-fg${v > target * 1.05 ? ' over' : ''}" stroke-dasharray="${(pct * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 66 66)"/>${pct > 0.005 ? '' : '-->'}</svg>`;
}
function macroBars(t, tg) {
  return `<div class="macros">${Object.entries(MACRO).map(([k, [label, col]]) => {
    const pct = Math.min(100, tg[k] ? t[k] / tg[k] * 100 : 0);
    return `<div class="macro" style="--mc:${col}"><div class="m-top"><span>${label}</span><b>${r0(t[k])}<small> / ${r0(tg[k])} g</small></b></div><div class="m-bar"><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
  }).join('')}</div>`;
}

function nutritionCardHTML() {
  const tg = nu.targets(), t = nu.dayTotals(todayKey());
  const pct = Math.min(100, t.kcal / tg.kcal * 100);
  return `<section class="section"><div class="sec-head"><h3>Nutrition du jour</h3><button class="link" data-action="tab" data-tab="nutrition">Ouvrir</button></div>
    <button class="card nut-mini" data-action="tab" data-tab="nutrition">
      <div class="nm-top"><b>${fmtInt(t.kcal)}</b><span>/ ${fmtInt(tg.kcal)} kcal</span><em>${tg.kcal - t.kcal >= 0 ? `reste ${fmtInt(tg.kcal - t.kcal)}` : `+${fmtInt(t.kcal - tg.kcal)}`}</em></div>
      <div class="m-bar kcal"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="nm-macros">${Object.entries(MACRO).map(([k, [l, c]]) => `<span style="--mc:${c}"><i></i>${l.charAt(0)} ${r0(t[k])}/${r0(tg[k])} g</span>`).join('')}</div>
    </button></section>`;
}

function nutritionHTML() {
  const key = ui.nutDate || todayKey();
  ui.nutDate = key;
  const tg = nu.targets(), tot = nu.dayTotals(key), rest = tg.kcal - tot.kcal;
  const summary = `<div class="card nut-sum">
    <div class="ns-top"><div class="ring-wrap">${ringHTML(tot.kcal, tg.kcal)}<div class="ring-txt"><b>${fmtInt(tot.kcal)}</b><small>/ ${fmtInt(tg.kcal)} kcal</small></div></div>
    <div class="nut-side"><small>${rest >= 0 ? 'Reste à manger' : 'Au-dessus de l’objectif'}</small><b class="${rest < 0 ? 'over' : ''}">${fmtInt(Math.abs(rest))} kcal</b>
    <small class="muted">Objectif calculé sur ${fmtNum(Math.round(tg.weight * 10) / 10)} kg</small></div></div>
    ${macroBars(tot, tg)}</div>`;
  const dayLogs = store.logsFor(key), yLogs = store.logsFor(shiftDay(key, -1));
  const meals = nu.MEALS.map(([mk, label]) => {
    const list = dayLogs.filter(l => l.meal === mk), t = nu.sumEntries(list);
    const canCopy = !list.length && yLogs.some(l => l.meal === mk);
    return `<section class="card meal"><div class="meal-head"><div><h3>${label}</h3>${list.length ? `<small>P ${r0(t.p)} · G ${r0(t.c)} · L ${r0(t.f)} g</small>` : ''}</div>${list.length ? `<b>${fmtInt(t.kcal)} <small>kcal</small></b>` : ''}</div>
      ${list.map(l => `<button class="food-row" data-action="nut-entry" data-id="${l.id}"><span class="fr-main"><b>${esc(l.name)}</b><small>${fmtNum(l.grams)} ${l.unit || 'g'}${l.brand ? ' · ' + esc(l.brand) : ''}</small></span><span class="fr-kcal">${fmtInt(nu.entryValues(l).kcal)}<small> kcal</small></span></button>`).join('')}
      <div class="meal-actions"><button class="btn-soft" data-action="nut-add" data-meal="${mk}">${ICON.plus} Ajouter</button>${canCopy ? `<button class="btn-soft" data-action="nut-copy" data-meal="${mk}">Copier d’hier</button>` : ''}</div></section>`;
  }).join('');
  const days = nu.lastDays(7);
  const logged = days.filter(d => d.kcal > 0);
  const avg = logged.length ? logged.reduce((a, d) => a + d.kcal, 0) / logged.length : 0;
  const week = `<section class="section"><div class="sec-head"><h3>7 derniers jours</h3></div><div class="card">
    ${barChart(days.map(d => ({ label: new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(d.date).replace('.', ''), value: Math.round(d.kcal), on: d.key === key })), { height: 120 })}
    <p class="hint">${logged.length ? `Moyenne : <b>${fmtInt(avg)} kcal</b> par jour renseigné (objectif ${fmtInt(tg.kcal)}).` : 'Tes apports des 7 derniers jours apparaîtront ici.'}</p></div></section>`;
  return `<header class="page-head nut-head"><h1>Nutrition</h1><button class="icon-btn" data-action="nut-goals" aria-label="Objectifs">${ICON.sliders}</button></header>
    <div class="day-nav"><button class="icon-btn sm" data-action="nut-day" data-d="-1" aria-label="Jour précédent">${ICON.chevronL}</button><b>${dayLabel(key)}</b>
    <button class="icon-btn sm" data-action="nut-day" data-d="1" ${key >= todayKey() ? 'disabled' : ''} aria-label="Jour suivant">${ICON.chevronR}</button></div>
    ${summary}${meals}${week}${weightCardHTML()}`;
}

function weightCardHTML() {
  const g = store.goals(), w = nu.currentWeight(), log = store.data.profile.weightLog || [];
  const span = g.targetWeight - g.startWeight;
  const pct = span ? Math.max(0, Math.min(100, (w - g.startWeight) / span * 100)) : 0;
  const diff = Math.round((w - g.startWeight) * 10) / 10;
  const tr = nu.weightTrend();
  let trend;
  if (tr) {
    const v = tr.perWeek, gaining = span > 0;
    let advice = '';
    if (gaining) {
      if (v < 0.15) advice = 'Prise lente : si ça dure 2 semaines, augmente tes glucides d’environ 0,5 g/kg.';
      else if (v > 0.6) advice = 'Prise rapide : tu peux baisser un peu les glucides pour limiter la prise de gras.';
      else advice = 'Bon rythme : environ 0,25 à 0,5 kg par semaine est une cible courante en prise de masse.';
    }
    const remaining = g.targetWeight - w;
    const eta = gaining && v > 0.05 && remaining > 0 ? Math.ceil(remaining / v) : null;
    trend = `<p class="hint">Tendance sur ${tr.days} jours : <b class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : '−'}${fmtNum(Math.abs(Math.round(v * 100) / 100))} kg/sem</b>${eta ? ` · objectif dans ~${eta} semaine${eta > 1 ? 's' : ''}` : ''}. ${advice}</p>`;
  } else {
    trend = `<p class="hint">Pèse-toi 1 à 2 fois par semaine dans les mêmes conditions (le matin, à jeun) : la tendance apparaîtra après une semaine.</p>`;
  }
  return `<section class="section"><div class="sec-head"><h3>Poids</h3><button class="link" data-action="nut-weigh">${ICON.plus} Pesée</button></div>
    <div class="card"><div class="w-row"><div><small>Actuel</small><b>${fmtNum(w)} kg</b></div><div class="w-mid">${diff >= 0 ? '+' : '−'}${fmtNum(Math.abs(diff))} kg</div><div class="right"><small>Objectif</small><b>${fmtNum(g.targetWeight)} kg</b></div></div>
    <div class="w-bar"><i style="width:${pct.toFixed(1)}%"></i></div><div class="w-legend"><span>Départ ${fmtNum(g.startWeight)} kg</span><span>${Math.round(pct)} %</span></div>
    ${log.length >= 2 ? lineChart(log.map(x => ({ x: x.date, y: x.value })), { fmt: v => kg(v), height: 150 }) : ''}${trend}</div></section>`;
}

// ---------- Ajout d'un aliment
function openAddFood(meal, date) {
  push({ key: 'addfood', up: true, meal, date, q: '', online: null, loading: false, render: addFoodHTML, mount: mountAddFood });
}
function foodRowHTML(f) {
  const badge = f.source === 'custom' ? '<span class="badge">Perso</span>' : f.source === 'off' ? '<span class="badge">OFF</span>' : '';
  return `<button class="food-row" data-action="nut-pick" data-id="${esc(f.id)}"><span class="fr-main"><b>${esc(f.name)}</b>
    <small>${f.brand ? esc(f.brand) + ' · ' : ''}${fmtInt(f.kcal)} kcal · P ${fmtNum(f.p)} · G ${fmtNum(f.c)} · L ${fmtNum(f.f)} <em>/100 ${f.unit || 'g'}</em></small></span>${badge}</button>`;
}
function addFoodHTML(scr) {
  const inMeal = store.logsFor(scr.date).filter(l => l.meal === scr.meal);
  const t = nu.sumEntries(inMeal);
  return `<header class="scr-head"><button class="icon-btn" data-action="back" aria-label="Fermer">${ICON.chevronD}</button>
      <div class="scr-title"><small>${dayLabel(scr.date)}</small><h2>${nu.mealLabel(scr.meal)}</h2></div>
      <button class="btn-done" data-action="back">OK</button></header>
    ${inMeal.length ? `<div class="meal-strip">${inMeal.length} aliment${inMeal.length > 1 ? 's' : ''} · <b>${fmtInt(t.kcal)} kcal</b> · P ${r0(t.p)} · G ${r0(t.c)} · L ${r0(t.f)} g</div>` : ''}
    <div class="search-bar">${ICON.search}<input data-nut-search type="search" enterkeyhint="search" autocomplete="off" placeholder="Aliment ou code-barres" value="${esc(scr.q)}"></div>
    <div class="scr-body" id="af-results">${addFoodResultsHTML(scr)}</div>`;
}
function addFoodResultsHTML(scr) {
  const q = scr.q.trim();
  const create = `<div class="card list mt"><button class="list-row" data-action="nut-create"><span class="lr-ic">${ICON.plus}</span><span class="lr-main"><b>Créer un aliment</b><small>Avec les valeurs de l’étiquette (pour 100 g)</small></span>${ICON.chevronR}</button></div>`;
  if (!q) {
    const rec = nu.recentFoods();
    return (rec.length
      ? `<div class="sec-head"><h3>Récents</h3></div><div class="card list">${rec.map(r => foodRowHTML(r.food)).join('')}</div>`
      : `<div class="card">${empty('Cherche ton premier aliment', 'Tape par exemple « riz », « poulet » ou « banane ». Les aliments que tu utilises apparaîtront ensuite ici.', ICON.search)}</div>`) + create;
  }
  const loc = nu.searchLocal(q);
  let online;
  if (scr.loading) online = `<div class="card hint center">Recherche en ligne…</div>`;
  else if (scr.online) online = scr.online.length
    ? `<div class="sec-head"><h3>En ligne · Open Food Facts</h3></div><div class="card list">${scr.online.map(foodRowHTML).join('')}</div>`
    : `<p class="hint">Aucun résultat en ligne pour « ${esc(q)} ».</p>`;
  else online = `<button class="btn secondary block mt" data-action="nut-online">${ICON.search} Chercher « ${esc(q)} » en ligne</button>`;
  return `${loc.length ? `<div class="card list">${loc.map(foodRowHTML).join('')}</div>` : `<p class="hint">Rien dans ta base pour « ${esc(q)} ».</p>`}
    ${online}<p class="hint">En ligne : produits de marque et codes-barres (Open Food Facts, réseau nécessaire).</p>${create}`;
}
function mountAddFood(scr) {
  const el = scr.el;
  if (el._wired) return;
  el._wired = true;
  el.addEventListener('input', e => {
    if (!e.target.matches('[data-nut-search]')) return;
    scr.q = e.target.value;
    scr.online = null;
    scr.loading = false;
    el.querySelector('#af-results').innerHTML = addFoodResultsHTML(scr);
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('[data-nut-search]') && scr.q.trim()) searchOnline(scr);
  });
}
async function searchOnline(scr) {
  const q = scr.q.trim();
  if (!q) return;
  scr.loading = true;
  scr.el.querySelector('#af-results').innerHTML = addFoodResultsHTML(scr);
  try {
    const res = await nu.searchOnline(q);
    if (scr.q.trim() !== q) return;
    scr.online = res;
  } catch {
    scr.online = null;
    toast('Recherche en ligne impossible (pas de réseau ?)');
  }
  scr.loading = false;
  const box = scr.el.querySelector('#af-results');
  if (box) box.innerHTML = addFoodResultsHTML(scr);
}
function findFood(id) {
  const scr = ui.stack.find(s => s.key === 'addfood');
  return store.food(id) || scr?.online?.find(f => f.id === id) || nu.recentFoods(100).find(r => r.food.id === id)?.food;
}

// ---------- Quantité
function openQty({ food, meal, date, entry = null }) {
  push({
    key: 'qty', food, meal, date, entry,
    grams: entry ? entry.grams : (food.portion?.grams ?? 100),
    render: qtyHTML, mount: mountQty,
  });
}
function qtyPreview(scr) {
  const f = scr.food, k = (scr.grams || 0) / 100;
  return `<div class="qp-kcal"><b>${fmtInt(f.kcal * k)}</b><span>kcal</span></div>
    <div class="qp-macros">${Object.entries(MACRO).map(([m, [l, c]]) => `<div style="--mc:${c}"><i></i><small>${l}</small><b>${fmtNum(Math.round(f[m] * k * 10) / 10)} g</b></div>`).join('')}</div>`;
}
function qtyHTML(scr) {
  const f = scr.food, unit = f.unit || 'g';
  const chips = [...(f.portion ? [[f.portion.grams, `${f.portion.label} · ${fmtNum(f.portion.grams)} ${unit}`]] : []), ...[50, 100, 150, 200, 250].map(g => [g, `${g} ${unit}`])];
  return `${head(esc(f.name), f.brand ? esc(f.brand) : (scr.entry ? 'Modifier' : 'Quantité'))}
    <div class="scr-body">
      <div class="card qty-card"><label class="qty-input"><input class="num" data-qty inputmode="decimal" autocomplete="off" value="${fmtInput(scr.grams)}"><span>${unit}</span></label>
        <div class="chip-row">${chips.map(([g, l]) => `<button class="chip-btn${g === scr.grams ? ' on' : ''}" data-action="qty-set" data-g="${g}">${esc(l)}</button>`).join('')}</div></div>
      <div class="card qty-prev" id="qty-prev">${qtyPreview(scr)}</div>
      <div class="card"><div class="card-label">Repas</div>${seg('qty-meal', scr.meal, nu.MEALS.map(([k, l]) => [k, l.replace('Petit-déjeuner', 'P.-déj.')]), 'small')}</div>
      <p class="hint">Pour 100 ${unit} : ${fmtInt(f.kcal)} kcal · P ${fmtNum(f.p)} g · G ${fmtNum(f.c)} g · L ${fmtNum(f.f)} g</p>
    </div>
    <footer class="scr-foot${scr.entry ? ' two' : ''}">${scr.entry
      ? `<button class="btn danger-soft block" data-action="qty-delete">${ICON.trash} Supprimer</button><button class="btn primary block" data-action="qty-save">Enregistrer</button>`
      : `<button class="btn primary block lg" data-action="qty-save">Ajouter</button>`}</footer>`;
}
function mountQty(scr) {
  const el = scr.el;
  if (el._wired) return;
  el._wired = true;
  el.addEventListener('input', e => {
    if (!e.target.matches('[data-qty]')) return;
    scr.grams = parseNum(e.target.value) || 0;
    el.querySelector('#qty-prev').innerHTML = qtyPreview(scr);
    el.querySelectorAll('.chip-btn').forEach(b => b.classList.toggle('on', +b.dataset.g === scr.grams));
  });
  el.addEventListener('focusin', e => { if (e.target.matches('[data-qty]')) setTimeout(() => e.target.select(), 0); });
}
async function saveQty(scr) {
  if (!(scr.grams > 0)) return toast('Indique une quantité');
  const f = scr.food;
  if (f.source === 'off' && !store.data.foods.has(f.id)) await store.saveFood({ ...f });
  const l = scr.entry ? { ...scr.entry } : {
    date: scr.date, foodId: f.id, name: f.name, brand: f.brand || '', unit: f.unit || 'g',
    per100: { kcal: f.kcal, p: f.p, c: f.c, f: f.f },
  };
  l.grams = scr.grams;
  l.meal = scr.meal;
  await store.saveLog(l);
  pop();
  const af = ui.stack.find(s => s.key === 'addfood');
  if (af) { af.q = ''; af.online = null; af.meal = scr.meal; drawScreen(af); }
  toast(scr.entry ? 'Modifié' : `Ajouté · ${fmtInt(f.kcal * scr.grams / 100)} kcal`);
}
function entryFood(l) {
  return { id: l.foodId, name: l.name, brand: l.brand, unit: l.unit || 'g', ...l.per100, portion: store.food(l.foodId)?.portion || null };
}

// ---------- Créer un aliment
function openCreateFood(from) {
  push({
    key: 'newfood', meal: from.meal, date: from.date,
    draft: { name: from.q || '', brand: '', unit: 'g', kcal: '', p: '', c: '', f: '', portionLabel: '', portionGrams: '' },
    render: createFoodHTML, mount: mountCreateFood,
  });
}
const draftKcal = d => (parseNum(d.p) || 0) * 4 + (parseNum(d.c) || 0) * 4 + (parseNum(d.f) || 0) * 9;
function createFoodHTML(scr) {
  const d = scr.draft;
  const f = (k, label, attrs = '', unit = '') => `<label class="f-row"><span>${label}</span><input data-nf="${k}" value="${esc(d[k])}" ${attrs}>${unit ? `<em>${unit}</em>` : ''}</label>`;
  const u = d.unit;
  return `${head('Nouvel aliment', 'Valeurs de l’étiquette')}
    <div class="scr-body">
      <div class="card form">${f('name', 'Nom', 'placeholder="Ex. : Pain suédois"')}${f('brand', 'Marque', 'placeholder="Facultatif"')}</div>
      <div class="card mt"><div class="card-label">Unité</div>${seg('nf-unit', u, [['g', 'Grammes'], ['ml', 'Millilitres']], 'small')}</div>
      <div class="sec-head mt"><h3>Pour 100 ${u}</h3></div>
      <div class="card form">
        ${f('kcal', 'Calories', `inputmode="decimal" placeholder="${draftKcal(d) ? fmtInt(draftKcal(d)) : '-'}" id="nf-kcal"`, 'kcal')}
        ${f('p', 'Protéines', 'inputmode="decimal" placeholder="0"', 'g')}
        ${f('c', 'Glucides', 'inputmode="decimal" placeholder="0"', 'g')}
        ${f('f', 'Lipides', 'inputmode="decimal" placeholder="0"', 'g')}
      </div>
      <p class="hint">Sans calories saisies, elles sont calculées à partir des macros.</p>
      <div class="sec-head"><h3>Portion habituelle</h3></div>
      <div class="card form">${f('portionLabel', 'Nom', 'placeholder="Ex. : 1 tranche"')}${f('portionGrams', 'Quantité', 'inputmode="decimal" placeholder="Facultatif"', u)}</div>
    </div>
    <footer class="scr-foot"><button class="btn primary block lg" data-action="nf-save">Enregistrer l’aliment</button></footer>`;
}
function mountCreateFood(scr) {
  const el = scr.el;
  if (el._wired) return;
  el._wired = true;
  el.addEventListener('input', e => {
    const k = e.target.dataset.nf;
    if (!k) return;
    scr.draft[k] = e.target.value;
    if (['p', 'c', 'f'].includes(k)) {
      const kc = draftKcal(scr.draft);
      el.querySelector('#nf-kcal').placeholder = kc ? fmtInt(kc) : '-';
    }
  });
}
async function saveCreateFood(scr) {
  const d = scr.draft;
  if (!d.name.trim()) return toast('Donne un nom à l’aliment');
  const kcal = parseNum(d.kcal) ?? draftKcal(d);
  if (!kcal) return toast('Indique les calories ou les macros');
  const pg = parseNum(d.portionGrams);
  const f = await store.saveFood({
    source: 'custom', name: d.name.trim(), brand: d.brand.trim(), unit: d.unit,
    kcal: Math.round(kcal), p: parseNum(d.p) || 0, c: parseNum(d.c) || 0, f: parseNum(d.f) || 0,
    portion: pg ? { label: d.portionLabel.trim() || '1 portion', grams: pg } : null,
  });
  removeTopInstant();
  openQty({ food: f, meal: scr.meal, date: scr.date });
}

// ---------- Objectifs
function openGoals() { push({ key: 'goals', render: goalsHTML }); }
function goalsHTML() {
  const g = store.goals(), tg = nu.targets();
  const f = (k, label, unit) => `<label class="f-row"><span>${label}</span><input data-goal="${k}" inputmode="decimal" value="${fmtInput(g[k])}"><em>${unit}</em></label>`;
  return `${head('Objectifs', 'Nutrition')}
    <div class="scr-body">
      <div class="card goal-res"><small>Ton objectif quotidien</small><b>${fmtInt(tg.kcal)} kcal</b>
        <div class="gr-macros">${Object.entries(MACRO).map(([k, [l, c]]) => `<span style="--mc:${c}"><i></i>${l} <b>${r0(tg[k])} g</b></span>`).join('')}</div>
        <small class="muted">Calculé sur ${fmtNum(Math.round(tg.weight * 10) / 10)} kg (${g.basis === 'target' ? 'poids cible' : 'poids actuel'})</small></div>
      <div class="sec-head mt"><h3>Poids</h3></div>
      <div class="card form">${f('startWeight', 'Poids de départ', 'kg')}
        <div class="f-row"><span>Poids actuel</span><button class="link" data-action="nut-weigh">${fmtNum(nu.currentWeight())} kg ${ICON.edit}</button></div>
        ${f('targetWeight', 'Poids cible', 'kg')}</div>
      <div class="sec-head mt"><h3>Macros par kg de poids de corps</h3></div>
      <div class="card form">${f('proteinPerKg', 'Protéines', 'g/kg')}${f('carbsPerKg', 'Glucides', 'g/kg')}${f('fatPerKg', 'Lipides', 'g/kg')}</div>
      <div class="card mt"><div class="card-label">Calculer sur</div>${seg('goal-basis', g.basis, [['current', 'Poids actuel'], ['target', 'Poids cible']], 'small')}</div>
      <p class="hint">Avec « Poids actuel », tes objectifs augmentent automatiquement à chaque pesée. Les calories viennent des macros : 4 kcal par gramme de protéines ou de glucides, 9 kcal par gramme de lipides. Si ton poids ne bouge pas pendant 2 semaines, monte les glucides par pas de 0,5 g/kg.</p>
    </div>`;
}
async function saveGoalField(t) {
  const v = parseNum(t.value);
  if (v == null || v <= 0) { toast('Valeur invalide'); return drawScreen(top()); }
  await store.saveGoals({ ...store.goals(), [t.dataset.goal]: v });
  refreshAll();
}

async function askWeight() {
  const r = await sheet({
    title: 'Nouvelle pesée', message: 'Ton poids ce matin, en kg.',
    input: { value: fmtInput(nu.currentWeight()), inputmode: 'decimal' },
    actions: [{ label: 'Enregistrer', value: 'ok', style: 'primary' }, { label: 'Annuler', value: null, style: 'cancel' }],
  });
  const v = r && parseNum(r.text);
  if (!v || v < 25 || v > 300) { if (r) toast('Poids invalide'); return; }
  await store.addWeight(v);
  refreshAll();
  toast('Pesée enregistrée');
}

// ============================================================ SYNCHRONISATION
function syncStatusText() {
  if (!sync.isLoggedIn()) return sync.isConfigured() ? 'Non connecté' : 'Désactivée';
  const s = sync.state;
  if (s.status === 'syncing') return 'Synchronisation…';
  if (s.status === 'offline') return 'Hors ligne · reprise automatique';
  if (s.status === 'error') return 'Erreur : ' + s.error;
  const t = sync.lastSyncAt();
  return t ? `À jour · ${fmtTime(t)}` : 'Connecté';
}

function openSync() {
  const c = sync.config();
  push({ key: 'sync', draft: { url: c.url, key: c.key, email: sync.user()?.email || '', password: '' }, editServer: false, busy: false, render: syncHTML, mount: mountSync });
}

function syncHTML(scr) {
  const d = scr.draft;
  const intro = `<div class="card sync-intro"><span class="lr-ic">${ICON.cloud}</span><div><b>Tes données sur iPhone et sur ordinateur</b>
    <small>Chaque appareil garde sa copie et marche hors ligne. Les modifications s’échangent automatiquement dès qu’il y a du réseau.</small></div></div>`;
  if (!sync.isConfigured() || scr.editServer) {
    return `${head('Synchronisation')}<div class="scr-body">${intro}
      <div class="sec-head"><h3>1. Ton serveur Supabase</h3></div>
      <div class="card form">
        <label class="f-col"><span>Adresse du projet</span><input class="field" data-sync="url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://xxxx.supabase.co" value="${esc(d.url)}"></label>
        <label class="f-col"><span>Clé publique</span><input class="field" data-sync="key" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="sb_publishable_…" value="${esc(d.key)}"></label>
      </div>
      <p class="hint">Les deux valeurs se trouvent dans ton projet Supabase : bouton « Connect », ou Settings > API Keys. Le guide LISEZMOI.md explique comment créer le projet (gratuit).</p>
      <button class="btn primary block" data-action="sync-save-server">Enregistrer</button></div>`;
  }
  if (!sync.isLoggedIn()) {
    return `${head('Synchronisation')}<div class="scr-body">${intro}
      <div class="sec-head"><h3>2. Ton compte</h3></div>
      <div class="card form">
        <label class="f-col"><span>E-mail</span><input class="field" data-sync="email" type="email" autocomplete="username" autocapitalize="off" value="${esc(d.email)}"></label>
        <label class="f-col"><span>Mot de passe</span><input class="field" data-sync="password" type="password" autocomplete="current-password" value="${esc(d.password)}"></label>
      </div>
      <div class="row-btns"><button class="btn secondary block" data-action="sync-signup" ${scr.busy ? 'disabled' : ''}>Créer le compte</button>
        <button class="btn primary block" data-action="sync-signin" ${scr.busy ? 'disabled' : ''}>${scr.busy ? 'Connexion…' : 'Se connecter'}</button></div>
      <p class="hint">Crée le compte une seule fois, sur le premier appareil. Sur l’autre, connecte-toi avec le même e-mail et le même mot de passe.</p>
      <button class="link block-link" data-action="sync-edit-server">Modifier le serveur</button></div>`;
  }
  const u = sync.user(), pend = sync.pendingCount(), last = sync.lastSyncAt();
  return `${head('Synchronisation')}<div class="scr-body">
    <div class="card sync-status"><span class="ss-dot ${sync.state.status}"></span><div><b>${esc(syncStatusText())}</b><small>${esc(u?.email || '')}</small></div></div>
    <div class="card list mt">
      <div class="list-row"><span class="lr-main"><b>Dernière synchronisation</b><small>${last ? capitalize(fmtDateFull(last)) + ' à ' + fmtTime(last) : 'Jamais'}</small></span></div>
      <div class="list-row"><span class="lr-main"><b>En attente d’envoi</b><small>${pend ? `${pend} modification${pend > 1 ? 's' : ''}` : 'Rien, tout est envoyé'}</small></span></div>
    </div>
    <button class="btn primary block mt" data-action="sync-now" ${sync.state.status === 'syncing' ? 'disabled' : ''}>Synchroniser maintenant</button>
    <p class="hint">C’est automatique : à l’ouverture de l’app, quelques secondes après chaque modification, puis toutes les minutes. Hors ligne, tout reste sur l’appareil et part dès que le réseau revient.</p>
    <button class="btn danger-soft block mt" data-action="sync-signout">Se déconnecter sur cet appareil</button></div>`;
}

function mountSync(scr) {
  const el = scr.el;
  if (el._wired) return;
  el._wired = true;
  el.addEventListener('input', e => { const k = e.target.dataset.sync; if (k) scr.draft[k] = e.target.value; });
}

async function connectSync(scr, mode) {
  const email = scr.draft.email.trim(), password = scr.draft.password;
  if (!email || !password) return toast('Renseigne ton e-mail et ton mot de passe');
  scr.busy = true;
  drawScreen(scr);
  try {
    if (mode === 'signup') {
      const r = await sync.signUp(email, password);
      if (r.needsConfirm) {
        scr.busy = false;
        drawScreen(scr);
        await sheet({
          title: 'Confirme ton e-mail',
          message: 'Supabase t’a envoyé un lien de confirmation. Ouvre-le, reviens ici, puis touche « Se connecter ».',
          actions: [{ label: 'OK', value: 'ok', style: 'primary' }],
        });
        return;
      }
    } else {
      await sync.signIn(email, password);
    }
    scr.draft.password = '';
    const remote = await sync.remoteHasData();
    if (remote && store.isLocalEmpty()) {
      await sync.adoptRemote('seed'); // appareil neuf : on récupère simplement le compte
    } else if (remote) {
      const v = await sheet({
        title: 'Ton compte contient déjà des données',
        message: 'Cet appareil en contient aussi. « Fusionner » garde tout des deux côtés. « Remplacer » efface les données de cet appareil et récupère celles du compte.',
        actions: [
          { label: 'Fusionner (recommandé)', value: 'merge', style: 'primary' },
          { label: 'Remplacer cet appareil par le compte', value: 'replace', style: 'danger' },
          { label: 'Annuler', value: null, style: 'cancel' },
        ],
      });
      if (!v) { await sync.signOut(); return; }
      if (v === 'replace') await sync.adoptRemote('all');
      else await sync.mergeAll();
    } else {
      await sync.mergeAll(); // compte vide : on envoie tout
    }
    toast(sync.state.status === 'idle' ? 'Synchronisation activée' : (sync.state.error || 'Synchronisation en attente'));
  } catch (e) {
    toast(e.message);
  } finally {
    scr.busy = false;
    refreshAll();
  }
}

// ============================================================ PROFIL
const GOALS = ['Prise de masse', 'Force', 'Sèche', 'Recomposition', 'Maintien', 'Remise en forme'];

function profileHTML() {
  const p = store.data.profile;
  const meta = store.data.meta;
  const initial = (p.firstName || '?').trim().charAt(0).toUpperCase() || '?';
  const lastW = (p.weightLog || []).at(-1);
  const field = (key, label, attrs = '', unit = '') =>
    `<label class="f-row"><span>${label}</span><input data-profile="${key}" value="${esc(key === 'weight' ? fmtInput(p[key] === '' ? null : p[key]) : (p[key] ?? ''))}" ${attrs}>${unit ? `<em>${unit}</em>` : ''}</label>`;
  return `<header class="page-head profile-head"><div class="avatar">${esc(initial)}</div>
      <div><h1>${esc(p.firstName || 'Mon profil')}</h1><p class="muted">${p.goal ? esc(p.goal) : 'Renseigne tes informations'}</p></div></header>
    <section class="section"><div class="sec-head"><h3>Informations personnelles</h3></div>
      <div class="card form">
        ${field('firstName', 'Prénom', 'autocomplete="given-name" placeholder="Ton prénom"')}
        ${field('age', 'Âge', 'inputmode="numeric" placeholder="-"', 'ans')}
        ${field('weight', 'Poids', 'inputmode="decimal" placeholder="-"', 'kg')}
        ${field('height', 'Taille', 'inputmode="numeric" placeholder="-"', 'cm')}
        <label class="f-row"><span>Objectif</span><select data-profile="goal"><option value="">Choisir</option>${GOALS.map(g => `<option ${p.goal === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
        <label class="f-col"><span>Notes sur mon objectif</span><textarea data-profile="goalNote" rows="2" placeholder="Ex. : 80 kg au développé incliné d’ici juin">${esc(p.goalNote || '')}</textarea></label>
      </div>
      ${lastW ? `<p class="hint">Dernière pesée : ${fmtNum(lastW.value)} kg le ${fmtDateShort(lastW.date)} (${p.weightLog.length} pesée${p.weightLog.length > 1 ? 's' : ''} enregistrée${p.weightLog.length > 1 ? 's' : ''})</p>` : ''}
    </section>
    <section class="section"><div class="sec-head"><h3>Mes programmes</h3><button class="link" data-action="program-new">${ICON.plus} Nouveau</button></div>
      <div class="card list">${store.programs().map(pr => `<button class="list-row" data-action="open-program" data-id="${pr.id}">
        <span class="dot" style="background:${pr.color}"></span><span class="lr-main"><b>${esc(pr.name)}</b><small>${pr.items.length} exercices</small></span>${ICON.chevronR}</button>`).join('')}</div>
    </section>
    <section class="section"><div class="sec-head"><h3>Nutrition</h3></div>
      <div class="card list"><button class="list-row" data-action="nut-goals"><span class="lr-ic">${ICON.sliders}</span><span class="lr-main"><b>Objectifs nutrition</b><small>${fmtInt(nu.targets().kcal)} kcal · ${fmtNum(store.goals().startWeight)} → ${fmtNum(store.goals().targetWeight)} kg</small></span>${ICON.chevronR}</button></div>
    </section>
    <section class="section"><div class="sec-head"><h3>Synchronisation</h3></div>
      <div class="card list"><button class="list-row" data-action="open-sync"><span class="lr-ic">${ICON.cloud}</span><span class="lr-main"><b>iPhone et ordinateur</b><small id="sync-status">${esc(syncStatusText())}</small></span>${ICON.chevronR}</button></div>
    </section>
    <section class="section"><div class="sec-head"><h3>Données et sauvegarde</h3></div>
      <div class="card list">
        <div class="list-row static"><span class="lr-ic">${ICON.shield}</span><span class="lr-main"><b>Stockage sur cet iPhone</b><small id="storage-info">Vérification…</small></span></div>
        <button class="list-row" data-action="export-json"><span class="lr-ic">${ICON.download}</span><span class="lr-main"><b>Exporter une sauvegarde</b><small>Dernière : ${meta.lastBackupAt ? fmtDateShort(meta.lastBackupAt) : 'jamais'} · fichier .json</small></span>${ICON.chevronR}</button>
        <button class="list-row" data-action="export-csv"><span class="lr-ic">${ICON.table}</span><span class="lr-main"><b>Exporter en tableur</b><small>Toutes les séries · fichier .csv (Excel, Numbers)</small></span>${ICON.chevronR}</button>
        <button class="list-row" data-action="import-json"><span class="lr-ic">${ICON.upload}</span><span class="lr-main"><b>Restaurer une sauvegarde</b><small>Fusionne sans rien écraser</small></span>${ICON.chevronR}</button>
      </div>
      <p class="hint center">Forge 1.2 · tes données restent sur ton appareil</p>
    </section>`;
}

async function updateStorageInfo() {
  const el = $('#storage-info');
  if (!el) return;
  const n = store.doneSessions().length;
  let txt = `${n} séance${n > 1 ? 's' : ''} enregistrée${n > 1 ? 's' : ''}`;
  try {
    if (navigator.storage?.persisted) txt += (await navigator.storage.persisted()) ? ' · stockage protégé' : ' · pense à exporter régulièrement';
  } catch { /* rien */ }
  el.textContent = txt;
}

async function saveProfileField(t) {
  const p = { ...store.data.profile };
  const k = t.dataset.profile;
  let v = t.value.trim();
  if (['age', 'height'].includes(k)) v = parseNum(v) == null ? '' : Math.round(parseNum(v));
  if (k === 'weight') {
    const n = parseNum(v);
    if (n != null) {
      await store.addWeight(n);
      toast('Enregistré');
      return refreshAll();
    }
    v = '';
  }
  p[k] = v;
  await store.saveProfile(p);
  toast('Enregistré');
  if (['firstName', 'goal', 'weight'].includes(k)) renderTab(false);
}

// ============================================================ ÉDITEUR DE PROGRAMME
function openProgram(id) {
  push({ key: 'program', programId: id, render: programEditorHTML });
}
function programEditorHTML(scr) {
  const p = store.program(scr.programId);
  if (!p || p.deletedAt) return `${head('Programme')}<div class="scr-body">${empty('Programme supprimé', '')}</div>`;
  const items = p.items.map((it, i) => `<div class="card pe-item">
      <div class="pe-top"><button class="pe-name" data-action="pe-rename" data-i="${i}"><b>${esc(store.exName(it.exerciseId))}</b>${ICON.edit}</button>
        <div class="pe-tools">
          <button class="icon-btn sm" data-action="pe-up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Monter">${ICON.up}</button>
          <button class="icon-btn sm" data-action="pe-down" data-i="${i}" ${i === p.items.length - 1 ? 'disabled' : ''} aria-label="Descendre">${ICON.down}</button>
          <button class="icon-btn sm danger" data-action="pe-delete" data-i="${i}" aria-label="Retirer">${ICON.trash}</button>
        </div></div>
      <div class="pe-fields">
        <label><small>Séries</small><input class="num" inputmode="numeric" data-pe="sets" data-i="${i}" value="${it.sets}"></label>
        <label><small>Reps min</small><input class="num" inputmode="numeric" data-pe="repMin" data-i="${i}" value="${it.repMin}"></label>
        <label><small>Reps max</small><input class="num" inputmode="numeric" data-pe="repMax" data-i="${i}" value="${it.repMax}"></label>
      </div></div>`).join('');
  return `${head(esc(p.name), 'Programme')}<div class="scr-body">
    <div class="card form"><label class="f-row"><span>Nom</span><input data-pe="name" value="${esc(p.name)}"></label></div>
    <p class="hint">Les changements s’appliquent aux prochaines séances. Ton historique ne change pas.</p>
    ${items || empty('Aucun exercice', 'Ajoute ton premier exercice.')}
    <button class="btn secondary block" data-action="pe-add">${ICON.plus} Ajouter un exercice</button>
    <button class="btn danger-soft block mt" data-action="pe-delete-program">${ICON.trash} Supprimer ce programme</button>
  </div>`;
}

async function programField(t) {
  const scr = top();
  const p = store.program(scr.programId);
  if (t.dataset.pe === 'name') {
    if (!t.value.trim()) return drawScreen(scr);
    p.name = t.value.trim();
  } else {
    const it = p.items[+t.dataset.i];
    const n = Math.max(t.dataset.pe === 'sets' ? 1 : 1, Math.min(100, Math.round(parseNum(t.value) || 0)));
    it[t.dataset.pe] = n || 1;
    if (it.repMax < it.repMin) it.repMax = it.repMin;
  }
  await store.saveProgram(p);
  drawScreen(scr);
  renderTab(false);
}

async function programAction(action, i) {
  const scr = top();
  const p = store.program(scr.programId);
  if (action === 'pe-up' && i > 0) [p.items[i - 1], p.items[i]] = [p.items[i], p.items[i - 1]];
  else if (action === 'pe-down' && i < p.items.length - 1) [p.items[i + 1], p.items[i]] = [p.items[i], p.items[i + 1]];
  else if (action === 'pe-delete') {
    const v = await sheet({
      title: `Retirer « ${store.exName(p.items[i].exerciseId)} » ?`,
      message: 'L’exercice quitte ce programme. Son historique est conservé.',
      actions: [{ label: 'Retirer', value: 'ok', style: 'danger' }, { label: 'Annuler', value: null, style: 'cancel' }],
    });
    if (v !== 'ok') return;
    p.items.splice(i, 1);
  } else if (action === 'pe-rename') {
    const ex = store.exercise(p.items[i].exerciseId);
    const r = await sheet({
      title: 'Renommer l’exercice', input: { value: ex.name },
      message: 'Le nouveau nom s’affichera aussi dans ton historique.',
      actions: [{ label: 'Enregistrer', value: 'ok', style: 'primary' }, { label: 'Annuler', value: null, style: 'cancel' }],
    });
    if (!r || !r.text) return;
    ex.name = r.text;
    await store.saveExercise(ex);
  } else if (action === 'pe-add') {
    const mode = await sheet({
      title: 'Ajouter un exercice',
      actions: [
        { label: 'Créer un nouvel exercice', value: 'new', style: 'primary' },
        { label: 'Choisir un exercice existant', value: 'pick' },
        { label: 'Annuler', value: null, style: 'cancel' },
      ],
    });
    let exId = null;
    if (mode === 'new') {
      const r = await sheet({
        title: 'Nouvel exercice', input: { placeholder: 'Ex. : Dips lestés' },
        actions: [{ label: 'Ajouter', value: 'ok', style: 'primary' }, { label: 'Annuler', value: null, style: 'cancel' }],
      });
      if (!r || !r.text) return;
      exId = (await store.createExercise(r.text)).id;
    } else if (mode === 'pick') {
      const inProg = new Set(p.items.map(x => x.exerciseId));
      const list = store.exercises().filter(e => !inProg.has(e.id));
      if (!list.length) return toast('Tous les exercices sont déjà dans ce programme');
      exId = await sheet({
        title: 'Choisir un exercice',
        actions: [...list.map(e => ({ label: e.name, value: e.id })), { label: 'Annuler', value: null, style: 'cancel' }],
      });
      if (!exId) return;
    } else return;
    p.items.push({ exerciseId: exId, sets: 3, repMin: 8, repMax: 12 });
  } else if (action === 'pe-delete-program') {
    const v = await sheet({
      title: `Supprimer le programme ${p.name} ?`,
      message: 'Les séances déjà réalisées restent dans ton historique.',
      actions: [{ label: 'Supprimer', value: 'ok', style: 'danger' }, { label: 'Annuler', value: null, style: 'cancel' }],
    });
    if (v !== 'ok') return;
    await store.deleteProgram(p.id);
    pop();
    toast('Programme supprimé');
    return;
  }
  await store.saveProgram(p);
  drawScreen(scr);
  renderTab(false);
}

// ============================================================ EXPORT / IMPORT
async function shareOrDownload(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  try {
    const file = new File([blob], name, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      return true;
    }
  } catch (e) {
    if (e.name === 'AbortError') return false;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}

async function exportJSON() {
  const ok = await shareOrDownload(`forge-sauvegarde-${toDateInput(nowISO())}.json`, JSON.stringify(store.exportAll(), null, 1), 'application/json');
  if (ok) {
    store.data.meta.lastBackupAt = nowISO();
    await store.saveMeta();
    renderTab(false);
    toast('Sauvegarde exportée');
  }
}

async function exportCSV() {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const num = v => (v == null ? '' : String(v).replace('.', ','));
  const lines = [['date', 'heure', 'programme', 'exercice', 'serie', 'poids_kg', 'repetitions', 'rir', 'volume_kg'].join(';')];
  [...store.doneSessions()].reverse().forEach(s => s.entries.forEach(en => st.doneSetsOf(en).forEach((x, j) => {
    lines.push([toDateInput(s.startedAt), fmtTime(s.startedAt), q(s.programName), q(store.exName(en.exerciseId, en.name)), j + 1, num(x.weight), x.reps, x.rir ?? '', num(st.setVol(x))].join(';'));
  })));
  await shareOrDownload(`forge-series-${toDateInput(nowISO())}.csv`, '﻿' + lines.join('\n'), 'text/csv');
}

function importJSON() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.onchange = async () => {
    const f = input.files[0];
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      const n = json.sessions?.filter(s => s.status === 'done' && !s.deletedAt).length ?? 0;
      const v = await sheet({
        title: 'Restaurer cette sauvegarde ?',
        message: `${n} séance${n > 1 ? 's' : ''} dans le fichier. Les données seront fusionnées : rien de plus récent ne sera écrasé.`,
        actions: [{ label: 'Restaurer', value: 'ok', style: 'primary' }, { label: 'Annuler', value: null, style: 'cancel' }],
      });
      if (v !== 'ok') return;
      const r = await store.importAll(json);
      refreshAll();
      toast(`${r.added} ajout${r.added > 1 ? 's' : ''}, ${r.updated} mise${r.updated > 1 ? 's' : ''} à jour`);
    } catch (e) {
      toast('Fichier illisible ou non reconnu');
    }
  };
  input.click();
}

// ============================================================ ÉVÉNEMENTS
const ACTIONS = {
  tab: el => go(el.dataset.tab),
  'go-history': () => { ui.progTab = 'history'; go('progress'); },
  'start-program': el => startProgram(el.dataset.id),
  'resume-session': () => { const a = store.activeSession(); if (a) openLogger(a, 'live'); },
  'open-session': el => openSessionDetail(el.dataset.id),
  'open-exercise': el => openExercise(el.dataset.id),
  back: () => pop(),
  'logger-close': () => closeLogger(top()),
  'logger-finish': () => finishSession(top()),
  'logger-save': () => saveEdit(top()),
  'set-check': el => toggleSet(top(), +el.dataset.ex, +el.dataset.set),
  'set-menu': el => setMenu(top(), +el.dataset.ex, +el.dataset.set),
  'set-add': el => {
    const scr = top(), i = +el.dataset.ex;
    scr.session.entries[i].sets.push(store.emptySet());
    scr.dirty = true; redrawCard(scr, i); scheduleSave(scr);
  },
  'set-remove-last': el => {
    const scr = top(), i = +el.dataset.ex;
    scr.session.entries[i].sets.pop();
    scr.dirty = true; redrawCard(scr, i); scheduleSave(scr);
  },
  'summary-detail': el => { removeTopInstant(); openSessionDetail(el.dataset.id); },
  'prog-tab': el => { ui.progTab = el.dataset.v; renderTab(false); },
  'prog-metric': el => { ui.progMetric = el.dataset.v; refreshAll(); },
  'prog-range': el => { ui.progRange = el.dataset.v; refreshAll(); },
  freq: el => { ui.freq = el.dataset.v; renderTab(false); },
  'cal-prev': () => { const m = ui.calMonth; ui.calMonth = new Date(m.getFullYear(), m.getMonth() - 1, 1); renderTab(false); },
  'cal-next': () => { const m = ui.calMonth; ui.calMonth = new Date(m.getFullYear(), m.getMonth() + 1, 1); renderTab(false); },
  'cal-day': async el => {
    const m = ui.calMonth, d = +el.dataset.day;
    const list = store.doneSessions().filter(s => { const x = new Date(s.startedAt); return x.getFullYear() === m.getFullYear() && x.getMonth() === m.getMonth() && x.getDate() === d; }).reverse();
    if (list.length === 1) return openSessionDetail(list[0].id);
    const id = await sheet({ title: `${d} ${fmtMonth(m)}`, actions: [...list.map(s => ({ label: `${s.programName} · ${fmtTime(s.startedAt)}`, value: s.id })), { label: 'Annuler', value: null, style: 'cancel' }] });
    if (id) openSessionDetail(id);
  },
  'session-edit': el => openLogger(store.session(el.dataset.id), 'edit'),
  'session-delete': async el => {
    const v = await sheet({
      title: 'Supprimer cette séance ?',
      message: 'Elle disparaîtra de ton historique et de tes statistiques.',
      actions: [{ label: 'Supprimer', value: 'ok', style: 'danger' }, { label: 'Annuler', value: null, style: 'cancel' }],
    });
    if (v !== 'ok') return;
    await store.deleteSession(el.dataset.id);
    pop();
    toast('Séance supprimée');
  },
  'open-program': el => openProgram(el.dataset.id),
  'program-new': async () => {
    const r = await sheet({ title: 'Nouveau programme', input: { placeholder: 'Ex. : UPPER' }, actions: [{ label: 'Créer', value: 'ok', style: 'primary' }, { label: 'Annuler', value: null, style: 'cancel' }] });
    if (!r || !r.text) return;
    const p = await store.createProgram(r.text);
    renderTab(false);
    openProgram(p.id);
  },
  'pe-up': el => programAction('pe-up', +el.dataset.i),
  'pe-down': el => programAction('pe-down', +el.dataset.i),
  'pe-delete': el => programAction('pe-delete', +el.dataset.i),
  'pe-rename': el => programAction('pe-rename', +el.dataset.i),
  'pe-add': () => programAction('pe-add'),
  'pe-delete-program': () => programAction('pe-delete-program'),
  'nut-day': el => { const k = shiftDay(ui.nutDate || todayKey(), +el.dataset.d); if (k <= todayKey()) { ui.nutDate = k; renderTab(false); } },
  'nut-add': el => openAddFood(el.dataset.meal, ui.nutDate || todayKey()),
  'nut-copy': async el => {
    const key = ui.nutDate || todayKey(), mk = el.dataset.meal;
    const src = store.logsFor(shiftDay(key, -1)).filter(l => l.meal === mk);
    for (const l of src) await store.saveLog({ date: key, meal: mk, foodId: l.foodId, name: l.name, brand: l.brand, unit: l.unit, per100: { ...l.per100 }, grams: l.grams });
    renderTab(false);
    toast(`${src.length} aliment${src.length > 1 ? 's' : ''} copié${src.length > 1 ? 's' : ''}`);
  },
  'nut-entry': el => { const l = store.data.logs.get(el.dataset.id); openQty({ food: entryFood(l), meal: l.meal, date: l.date, entry: l }); },
  'nut-pick': el => { const af = top(); const f = findFood(el.dataset.id); if (f) openQty({ food: f, meal: af.meal, date: af.date }); },
  'nut-online': () => searchOnline(top()),
  'nut-create': () => openCreateFood(top()),
  'nut-goals': openGoals,
  'nut-weigh': askWeight,
  'qty-set': el => { const scr = top(); scr.grams = +el.dataset.g; drawScreen(scr); },
  'qty-meal': el => { const scr = top(); scr.meal = el.dataset.v; drawScreen(scr); },
  'qty-save': () => saveQty(top()),
  'qty-delete': async () => { const scr = top(); await store.deleteLog(scr.entry.id); pop(); toast('Supprimé'); },
  'nf-unit': el => { const scr = top(); scr.draft.unit = el.dataset.v; drawScreen(scr); },
  'nf-save': () => saveCreateFood(top()),
  'goal-basis': async el => { await store.saveGoals({ ...store.goals(), basis: el.dataset.v }); refreshAll(); },
  'open-sync': openSync,
  'sync-save-server': async () => {
    const scr = top(), url = scr.draft.url.trim(), key = scr.draft.key.trim();
    if (!/^https?:\/\/[^/]+/.test(url)) return toast('Adresse invalide : elle commence par https://');
    if (key.length < 20) return toast('Clé publique manquante ou incomplète');
    await sync.setServer(url, key);
    scr.editServer = false;
    drawScreen(scr);
    renderTab(false);
  },
  'sync-edit-server': () => { const scr = top(); scr.editServer = true; drawScreen(scr); },
  'sync-signin': () => connectSync(top(), 'signin'),
  'sync-signup': () => connectSync(top(), 'signup'),
  'sync-now': async () => {
    await sync.syncNow();
    toast(sync.state.status === 'idle' ? 'Tout est à jour' : (sync.state.error || 'Synchronisation impossible'));
  },
  'sync-signout': async () => {
    const v = await sheet({
      title: 'Se déconnecter ?',
      message: 'Tes données restent sur cet appareil, mais ne seront plus synchronisées.',
      actions: [{ label: 'Se déconnecter', value: 'ok', style: 'danger' }, { label: 'Annuler', value: null, style: 'cancel' }],
    });
    if (v !== 'ok') return;
    await sync.signOut();
    refreshAll();
  },
  'export-json': exportJSON,
  'export-csv': exportCSV,
  'import-json': importJSON,
};

document.addEventListener('click', e => {
  const a = e.target.closest('[data-action]');
  if (!a || a.disabled) return;
  const fn = ACTIONS[a.dataset.action];
  if (fn) { e.preventDefault(); fn(a, e); }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.change === 'prog-ex') { ui.progEx = t.value; renderTab(false); }
  else if (t.dataset.change === 'logger-date') loggerDate(top(), t.value);
  else if (t.dataset.profile) saveProfileField(t);
  else if (t.dataset.pe) programField(t);
  else if (t.dataset.goal) saveGoalField(t);
});

// Touche "OK" du clavier : ferme le clavier
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('input')) e.target.blur();
});

// ============================================================ DÉMARRAGE
async function boot() {
  try {
    await store.init();
  } catch (e) {
    view.innerHTML = `<div class="page">${empty('Impossible d’ouvrir la base de données', 'Vérifie que la navigation privée est désactivée, puis relance l’app.')}</div>`;
    console.error(e);
    return;
  }
  try {
    await sync.init();
    sync.onEvent(type => {
      if (type === 'data') refreshAll();
      const t = top();
      if (t?.key === 'sync') drawScreen(t);
      const el = $('#sync-status');
      if (el) el.textContent = syncStatusText();
    });
  } catch (e) { console.error(e); }
  // Demande au navigateur de ne jamais effacer automatiquement les données
  try { await navigator.storage?.persist?.(); } catch { /* rien */ }
  renderTabbar();
  renderTab(true);
  document.body.classList.add('ready');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

window.__forge = { store, st, nu, sync }; // utile pour le débogage
boot();
