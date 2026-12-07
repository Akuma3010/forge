// Graphiques SVG faits maison (aucune librairie externe : l'app reste 100 % hors ligne).
import { esc, fmtNum, fmtDateShort } from './util.js';

const REG = new Map();
let seq = 0;
const W = 340;

function niceTicks(a, b, n = 4) {
  const span = b - a;
  if (span <= 0) return [a];
  const raw = span / n, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

export function lineChart(points, opts = {}) {
  if (!points.length) return `<div class="chart-empty">Aucune donnée sur cette période</div>`;
  const id = 'lc' + (++seq);
  const H = opts.height || 170, L = 40, R = 14, T = 14, B = 24;
  const xs = points.map(p => new Date(p.x).getTime()), ys = points.map(p => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x1 - x0 < 1) { x0 -= 3 * 864e5; x1 += 3 * 864e5; }
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 1e-9) { const d = Math.max(1, Math.abs(y1) * 0.1); y0 -= d; y1 += d; }
  else { const pd = (y1 - y0) * 0.18; y0 -= pd; y1 += pd; }
  if (Math.min(...ys) >= 0) y0 = Math.max(0, y0);
  const sx = x => L + (x - x0) / (x1 - x0) * (W - L - R);
  const sy = y => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const pts = points.map((p, i) => ({ ...p, px: sx(xs[i]), py: sy(ys[i]) }));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.px.toFixed(1)} ${p.py.toFixed(1)}`).join('');
  const area = `${line}L${pts.at(-1).px.toFixed(1)} ${H - B}L${pts[0].px.toFixed(1)} ${H - B}Z`;
  const tick = opts.tick || (v => fmtNum(v));
  const grid = niceTicks(y0, y1, 4).map(v => {
    const y = sy(v).toFixed(1);
    return `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="g"/><text x="${L - 7}" y="${(+y + 3.5).toFixed(1)}" class="yl">${tick(v)}</text>`;
  }).join('');
  const lab = [];
  lab.push({ p: pts[0], a: 'start' });
  if (pts.length > 2) lab.push({ p: pts[Math.floor((pts.length - 1) / 2)], a: 'middle' });
  if (pts.length > 1) lab.push({ p: pts.at(-1), a: 'end' });
  const xl = lab.map(({ p, a }) => `<text x="${p.px.toFixed(1)}" y="${H - 6}" text-anchor="${a}" class="xl">${fmtDateShort(p.x)}</text>`).join('');
  const dots = pts.length <= 40 ? pts.map(p => `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="2.6" class="d"/>`).join('') : '';
  REG.set(id, { pts, fmt: opts.fmt || (v => fmtNum(v)) });
  return `<div class="chart" data-chart="${id}"><div class="chart-tip"></div>
<svg viewBox="0 0 ${W} ${H}" role="img"><defs><linearGradient id="${id}g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:var(--accent);stop-opacity:.28"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient></defs>
${grid}<path d="${area}" fill="url(#${id}g)"/><path d="${line}" class="ln"/>${dots}${xl}
<g class="mk"><line class="mkl" y1="${T}" y2="${H - B}"/><circle class="mkc" r="5.5"/></g></svg></div>`;
}

export function barChart(bars, opts = {}) {
  const H = opts.height || 120, T = 18, B = 20, L = 4, R = 4, n = bars.length;
  const max = Math.max(1, ...bars.map(b => b.value));
  const slot = (W - L - R) / n, bw = Math.min(26, slot * 0.58);
  const every = n > 8 ? 2 : 1;
  const out = bars.map((b, i) => {
    const h = (b.value / max) * (H - T - B), cx = L + slot * i + slot / 2, x = cx - bw / 2, y = H - B - h;
    const showLabel = (n - 1 - i) % every === 0;
    return (b.value
      ? `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="5" class="b${b.on ? ' on' : ''}"/><text x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" class="bv">${b.value}</text>`
      : `<rect x="${x.toFixed(1)}" y="${H - B - 2}" width="${bw.toFixed(1)}" height="2" rx="1" class="b0"/>`)
      + (showLabel ? `<text x="${cx.toFixed(1)}" y="${H - 5}" class="bl${b.on ? ' on' : ''}">${esc(b.label)}</text>` : '');
  }).join('');
  return `<svg class="bars" viewBox="0 0 ${W} ${H}" role="img">${out}</svg>`;
}

// Rend les courbes interactives : toucher ou glisser le doigt affiche la valeur
export function bindCharts(root) {
  root.querySelectorAll('[data-chart]').forEach(el => {
    if (el._bound) return;
    const c = REG.get(el.dataset.chart);
    if (!c) return;
    el._bound = true;
    const svg = el.querySelector('svg'), tip = el.querySelector('.chart-tip');
    const mkl = el.querySelector('.mkl'), mkc = el.querySelector('.mkc');
    const select = i => {
      const p = c.pts[i];
      mkl.setAttribute('x1', p.px); mkl.setAttribute('x2', p.px);
      mkc.setAttribute('cx', p.px); mkc.setAttribute('cy', p.py);
      tip.innerHTML = `<b>${c.fmt(p.y)}</b><span>${p.sub ? esc(p.sub) + ' · ' : ''}${fmtDateShort(p.x)}</span>`;
      tip.style.left = `clamp(70px, ${(p.px / W * 100).toFixed(2)}%, calc(100% - 70px))`;
    };
    const nearest = e => {
      const r = svg.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width * W;
      let bi = 0, bd = Infinity;
      c.pts.forEach((p, i) => { const d = Math.abs(p.px - x); if (d < bd) { bd = d; bi = i; } });
      select(bi);
    };
    svg.addEventListener('pointerdown', nearest);
    svg.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' || e.buttons) nearest(e); });
    select(c.pts.length - 1);
  });
  if (REG.size > 150) for (const id of REG.keys()) if (!document.querySelector(`[data-chart="${id}"]`)) REG.delete(id);
}
