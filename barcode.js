// Lecture de codes-barres alimentaires (EAN-13, EAN-8, UPC-A) sans librairie.
// Safari sur iPhone n'a pas de lecteur intégré : on analyse nous-mêmes les images
// de la caméra, ligne par ligne. Si le navigateur a un lecteur natif
// (BarcodeDetector, ex. Chrome), on l'utilise en priorité.

// Largeurs des 4 barres/espaces de chaque chiffre (en modules)
const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map(s => [...s].map(Number));
const G = L.map(w => [...w].reverse());
const FIRST = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function checksumOk(code) {
  const d = [...code].map(Number);
  const check = d.pop();
  let sum = 0;
  d.reverse().forEach((x, i) => { sum += x * (i % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10 === check;
}

// Meilleur chiffre pour 4 largeurs mesurées (tolérant au flou)
function matchDigit(widths, unit) {
  const total = widths[0] + widths[1] + widths[2] + widths[3];
  if (Math.abs(total / unit - 7) > 1.6) return null;
  const n = widths.map(w => (w / total) * 7);
  let best = null, bestErr = Infinity, second = Infinity;
  for (const [table, parity] of [[L, 'L'], [G, 'G']]) {
    for (let d = 0; d < 10; d++) {
      const p = table[d];
      const err = Math.abs(n[0] - p[0]) + Math.abs(n[1] - p[1]) + Math.abs(n[2] - p[2]) + Math.abs(n[3] - p[3]);
      if (err < bestErr) { second = bestErr; bestErr = err; best = { d, parity }; }
      else if (err < second) second = err;
    }
  }
  if (bestErr > 1.8) return null;
  return best;
}

const guardOk = (runs, i, n, unit) => {
  for (let k = 0; k < n; k++) if (Math.abs(runs[i + k] / unit - 1) > 0.75) return false;
  return true;
};

// runs : largeurs alternées commençant par une barre sombre à l'index `start`
function decodeEAN13(runs, start) {
  if (start + 59 > runs.length) return null;
  let total = 0;
  for (let k = 0; k < 59; k++) total += runs[start + k];
  const unit = total / 95;
  // zone blanche avant le code
  if (start > 0 && runs[start - 1] < unit * 3) return null;
  if (!guardOk(runs, start, 3, unit) || !guardOk(runs, start + 27, 5, unit) || !guardOk(runs, start + 56, 3, unit)) return null;
  let parity = '', digits = '';
  for (let k = 0; k < 6; k++) {
    const m = matchDigit(runs.slice(start + 3 + k * 4, start + 7 + k * 4), unit);
    if (!m) return null;
    parity += m.parity; digits += m.d;
  }
  for (let k = 0; k < 6; k++) {
    const m = matchDigit(runs.slice(start + 32 + k * 4, start + 36 + k * 4), unit);
    if (!m || m.parity !== 'L') return null; // côté droit : codage R (mêmes largeurs que L)
    digits += m.d;
  }
  const first = FIRST.indexOf(parity);
  if (first < 0) return null;
  const code = first + digits;
  return checksumOk(code) ? code : null;
}

function decodeEAN8(runs, start) {
  if (start + 43 > runs.length) return null;
  let total = 0;
  for (let k = 0; k < 43; k++) total += runs[start + k];
  const unit = total / 67;
  if (start > 0 && runs[start - 1] < unit * 3) return null;
  if (!guardOk(runs, start, 3, unit) || !guardOk(runs, start + 19, 5, unit) || !guardOk(runs, start + 40, 3, unit)) return null;
  let digits = '';
  for (let k = 0; k < 4; k++) {
    const m = matchDigit(runs.slice(start + 3 + k * 4, start + 7 + k * 4), unit);
    if (!m || m.parity !== 'L') return null;
    digits += m.d;
  }
  for (let k = 0; k < 4; k++) {
    const m = matchDigit(runs.slice(start + 24 + k * 4, start + 28 + k * 4), unit);
    if (!m || m.parity !== 'L') return null;
    digits += m.d;
  }
  return checksumOk(digits) ? digits : null;
}

function decodeRuns(runs, firstDark) {
  // essaie chaque barre sombre comme début possible
  for (let s = firstDark ? 0 : 1; s < runs.length; s += 2) {
    const a = decodeEAN13(runs, s);
    if (a) return a;
    const b = decodeEAN8(runs, s);
    if (b) return b;
  }
  return null;
}

// Une ligne de pixels (niveaux de gris) -> code ou null.
// Les bords des barres sont localisés au sous-pixel près (passage par le seuil local),
// ce qui permet de lire des codes petits ou un peu flous.
function decodeLine(gray, winDiv = 14, mix = 0) {
  const n = gray.length;
  const sm = new Float32Array(n);
  for (let i = 0; i < n; i++) sm[i] = (gray[Math.max(0, i - 1)] + gray[i] * 2 + gray[Math.min(n - 1, i + 1)]) / 4;
  let min = 255, max = 0;
  for (let i = 0; i < n; i++) { if (sm[i] < min) min = sm[i]; if (sm[i] > max) max = sm[i]; }
  if (max - min < 30) return null; // pas assez de contraste
  const win = Math.max(8, Math.round(n / winDiv));
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + sm[i];
  const mid = (min + max) / 2;
  const diff = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - win), b = Math.min(n, i + win + 1);
    const local = (pre[b] - pre[a]) / (b - a);
    diff[i] = sm[i] - (local * (1 - mix) + mid * mix); // négatif = sombre
  }
  // positions des transitions, interpolées entre deux pixels
  const edges = [];
  for (let i = 0; i < n - 1; i++) {
    const a = diff[i], b = diff[i + 1];
    if ((a < 0) !== (b < 0)) edges.push(i + a / (a - b));
  }
  if (edges.length < 40) return null;
  const firstDark = diff[0] < 0;
  // runs[0] = du début de la ligne à la 1re transition (zone blanche si clair)
  const runs = [edges[0]];
  for (let k = 1; k < edges.length; k++) runs.push(edges[k] - edges[k - 1]);
  runs.push(n - edges[edges.length - 1]);
  return decodeRuns(runs, firstDark) || decodeRuns([...runs].reverse(), (runs.length % 2 === 1) === firstDark);
}

function decodeLineMulti(gray) {
  return decodeLine(gray, 14, 0) || decodeLine(gray, 14, 1) || decodeLine(gray, 8, 0) || decodeLine(gray, 24, 0.5);
}

// Analyse une image (ImageData ou {data,width,height}) : lignes horizontales puis verticales
export function decodeImageData(img) {
  const { data, width: w, height: h } = img;
  const lum = (x, y) => { const i = (y * w + x) * 4; return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114; };
  const rows = 21;
  for (let k = 0; k < rows; k++) {
    const y = Math.round(h * (0.5 + ((k % 2 ? 1 : -1) * Math.ceil(k / 2)) / (rows * 1.4)));
    if (y < 0 || y >= h) continue;
    const line = new Float32Array(w);
    for (let x = 0; x < w; x++) line[x] = lum(x, y);
    const c = decodeLineMulti(line);
    if (c) return c;
  }
  for (let k = 0; k < 11; k++) {
    const x = Math.round(w * (0.5 + ((k % 2 ? 1 : -1) * Math.ceil(k / 2)) / 16));
    if (x < 0 || x >= w) continue;
    const line = new Float32Array(h);
    for (let y = 0; y < h; y++) line[y] = lum(x, y);
    const c = decodeLineMulti(line);
    if (c) return c;
  }
  return null;
}

// UPC-A lu comme EAN-13 commence par 0 : on renvoie les deux formes à chercher
export const codeVariants = code => (code.length === 13 && code.startsWith('0') ? [code, code.slice(1)] : [code]);

// ---------- Caméra
export async function startCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Caméra non disponible sur ce navigateur');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  return stream;
}
export const stopCamera = stream => stream?.getTracks().forEach(t => t.stop());

let detector = null;
async function nativeDetector() {
  if (detector !== null) return detector;
  detector = false;
  try {
    if ('BarcodeDetector' in window) {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      const want = ['ean_13', 'ean_8', 'upc_a', 'upc_e'].filter(f => formats.includes(f));
      if (want.length) detector = new window.BarcodeDetector({ formats: want });
    }
  } catch { detector = false; }
  return detector;
}

// Boucle de lecture : appelle onCode(code) après 2 lectures identiques d'affilée
export function scanLoop(video, onCode) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stopped = false, last = null;
  const tick = async () => {
    if (stopped) return;
    if (video.readyState >= 2 && video.videoWidth) {
      let code = null;
      const det = await nativeDetector();
      if (det) {
        try { const r = await det.detect(video); code = r[0]?.rawValue || null; } catch { /* rien */ }
      } else {
        // bande centrale de l'image, réduite pour aller vite
        const vw = video.videoWidth, vh = video.videoHeight;
        const sw = vw * 0.9, sh = vh * 0.5;
        const scale = Math.min(1, 900 / sw);
        canvas.width = Math.round(sw * scale);
        canvas.height = Math.round(sh * scale);
        ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
        code = decodeImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
      }
      if (code && /^\d{8,14}$/.test(code)) {
        if (det || code === last) { stopped = true; onCode(code); return; }
        last = code;
      }
    }
    setTimeout(tick, 90);
  };
  tick();
  return () => { stopped = true; };
}

// Photo prise avec l'appareil (solution de secours) : essaie plusieurs tailles
export async function decodeFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const det = await nativeDetector();
    if (det) { try { const r = await det.detect(img); if (r[0]) return r[0].rawValue; } catch { /* rien */ } }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    for (const target of [1000, 1600, 700, 2200]) {
      const s = Math.min(1, target / img.naturalWidth);
      canvas.width = Math.round(img.naturalWidth * s);
      canvas.height = Math.round(img.naturalHeight * s);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const c = decodeImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (c) return c;
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
