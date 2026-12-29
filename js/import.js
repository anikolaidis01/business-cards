// Brings in a business card someone already has: opens a photo, image or PDF and straightens it.
const MAX_IN = 2400, MAX_OUT = 1600;

function toCanvas(src, w, h, limit) {
  const k = Math.min(1, limit / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}

/** Returns one canvas per side found: a PDF's first two pages, or the single image. */
export async function openCardFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return openPdf(file);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error('That file could not be opened. Try a JPG, PNG or PDF.'); });
    return [toCanvas(img, img.naturalWidth || 1050, img.naturalHeight || 680, MAX_IN)];
  } finally { URL.revokeObjectURL(url); }
}
async function openPdf(file) {
  let pdfjs;
  try { pdfjs = await import('../vendor/pdf.js'); } catch { throw new Error('Opening a PDF needs internet the first time. Connect and try again.'); }
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.js', import.meta.url).href;
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, disableFontFace: true });
  try {
    const doc = await task.promise, sides = [];
    for (let n = 1; n <= Math.min(2, doc.numPages); n++) {
      const page = await doc.getPage(n), size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: MAX_OUT / Math.max(size.width, size.height) });
      const cv = document.createElement('canvas');
      cv.width = Math.round(viewport.width); cv.height = Math.round(viewport.height);
      await page.render({ canvasContext: cv.getContext('2d'), viewport }).promise;
      sides.push(cv);
    }
    return sides;
  } catch { throw new Error('That PDF could not be opened. Try a screenshot of it instead.'); } finally { task.destroy(); }
}

export function rotate(cv) {
  const out = document.createElement('canvas');
  out.width = cv.height; out.height = cv.width;
  const ctx = out.getContext('2d');
  ctx.translate(out.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(cv, 0, 0);
  return out;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Solves for the transform that sends the output rectangle onto four corners of the photo. */
function homography(w, h, p) {
  const from = [[0, 0], [w, 0], [w, h], [0, h]], m = [];
  from.forEach(([x, y], i) => {
    m.push([x, y, 1, 0, 0, 0, -p[i].x * x, -p[i].x * y, p[i].x], [0, 0, 0, x, y, 1, -p[i].y * x, -p[i].y * y, p[i].y]);
  });
  for (let c = 0; c < 8; c++) {
    let best = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    [m[c], m[best]] = [m[best], m[c]];
    if (Math.abs(m[c][c]) < 1e-10) throw new Error('Those corners don’t make a card shape. Move them apart and try again.');
    for (let r = 0; r < 8; r++) if (r !== c) {
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 9; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[8] / row[i]);
}

const CARD_SHAPES = [85 / 55, 85.6 / 54, 3.5 / 2, 90 / 50];

/** The card's real width-to-height ratio. A tilted card looks squashed in a photo, so edge lengths alone are wrong. */
function trueRatio(src, p) {
  const [a, b, , d, e, , g, i] = homography(1, 1, p), cx = src.width / 2, cy = src.height / 2, long = Math.max(src.width, src.height);
  const ux = a - g * cx, uy = d - g * cy, vx = b - i * cx, vy = e - i * cy;
  const f2 = -(ux * vx + uy * vy) / (g * i);
  // Work out the lens from the photo when the tilt shows it; otherwise assume a typical phone camera.
  const f = f2 > (long * .5) ** 2 && f2 < (long * 3) ** 2 ? Math.sqrt(f2) : long * .75;
  const ratio = Math.hypot(ux / f, uy / f, g) / Math.hypot(vx / f, vy / f, i);
  const snap = CARD_SHAPES.flatMap(x => [x, 1 / x]).sort((x, y) => Math.abs(Math.log(x / ratio)) - Math.abs(Math.log(y / ratio)))[0];
  return Math.abs(Math.log(snap / ratio)) < .05 ? snap : ratio;
}

/** Cuts the card out. Corners run clockwise from the top left, in pixels of the source. */
export function cutOut(src, p) {
  const w0 = Math.max(dist(p[0], p[1]), dist(p[3], p[2])), h0 = Math.max(dist(p[0], p[3]), dist(p[1], p[2]));
  if (w0 < 40 || h0 < 40) throw new Error('That area is too small. Drag the corners out to the edges of your card.');
  const straight = [p[0].y - p[1].y, p[3].y - p[2].y, p[0].x - p[3].x, p[1].x - p[2].x].every(d => Math.abs(d) < 1.5);
  if (straight) { // already square-on: copy it untouched
    const cut = document.createElement('canvas');
    cut.width = Math.round(w0); cut.height = Math.round(h0);
    cut.getContext('2d').drawImage(src, -Math.round(p[0].x), -Math.round(p[0].y));
    return toCanvas(cut, cut.width, cut.height, MAX_OUT);
  }
  const ratio = trueRatio(src, p), w1 = Math.max(w0, h0 * ratio), k = Math.min(1, MAX_OUT / Math.max(w1, w1 / ratio));
  const w = Math.round(w1 * k), h = Math.round(w1 / ratio * k);
  const [a, b, c, d, e, f, g, i] = homography(w, h, p);
  const sw = src.width, sh = src.height, s = src.getContext('2d').getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const ctx = out.getContext('2d'), img = ctx.createImageData(w, h), o = img.data;
  for (let y = 0, n = 0; y < h; y++) for (let x = 0; x < w; x++, n += 4) {
    const z = g * x + i * y + 1;
    const u = Math.min(sw - 1.001, Math.max(0, (a * x + b * y + c) / z)), v = Math.min(sh - 1.001, Math.max(0, (d * x + e * y + f) / z));
    const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, q = (y0 * sw + x0) * 4, r = q + sw * 4;
    for (let ch = 0; ch < 3; ch++) {
      o[n + ch] = (s[q + ch] * (1 - fx) + s[q + 4 + ch] * fx) * (1 - fy) + (s[r + ch] * (1 - fx) + s[r + 4 + ch] * fx) * fy;
    }
    o[n + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** The card's own background colour, read from near its edges, so what surrounds it matches. */
export function edgeColor(cv) {
  const ctx = cv.getContext('2d'), seen = new Map();
  for (const [fx, fy] of [[.03, .04], [.97, .04], [.03, .96], [.97, .96], [.5, .03], [.5, .97], [.02, .5], [.98, .5]]) {
    const [r, g, b] = ctx.getImageData(Math.floor(fx * cv.width), Math.floor(fy * cv.height), 1, 1).data;
    const key = [r, g, b].map(v => v >> 4).join(), hit = seen.get(key) || { n: 0, hex: '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('') };
    hit.n++; seen.set(key, hit);
  }
  return [...seen.values()].sort((x, y) => y.n - x.n)[0].hex;
}

/** True when the card already carries a QR code; null when this browser can't tell. */
export async function hasQr(cv) {
  try { return (await new BarcodeDetector({ formats: ['qr_code'] }).detect(cv)).length > 0; } catch { return null; }
}

/** Four draggable corners over the photo, with a magnifier because fingers cover the corner being placed. */
export function cropper(src) {
  const p = [{ x: 0, y: 0 }, { x: src.width, y: 0 }, { x: src.width, y: src.height }, { x: 0, y: src.height }];
  const box = document.createElement('div'); box.className = 'crop';
  const stage = document.createElement('div'); stage.className = 'crop-stage';
  stage.style.aspectRatio = `${src.width} / ${src.height}`;
  stage.style.width = `min(100%, calc(46dvh * ${src.width / src.height}))`;
  src.className = 'crop-img'; src.setAttribute('role', 'img'); src.setAttribute('aria-label', 'Your card');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${src.width} ${src.height}`); svg.setAttribute('aria-hidden', 'true');
  const outline = document.createElementNS('http://www.w3.org/2000/svg', 'polygon'); svg.append(outline);
  const lens = document.createElement('canvas'); lens.width = lens.height = 220; lens.className = 'lens'; lens.hidden = true;
  const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
  const clamp = (v, max) => Math.min(max, Math.max(0, v));
  const handles = p.map((pt, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'corner'; b.setAttribute('aria-label', names[i] + ' corner. Use the arrow keys to move it.');
    const move = (x, y) => { pt.x = clamp(x, src.width); pt.y = clamp(y, src.height); draw(); };
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); b.focus({ preventScroll: true }); zoom(i); });
    b.addEventListener('pointermove', e => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const r = src.getBoundingClientRect();
      move((e.clientX - r.left) / r.width * src.width, (e.clientY - r.top) / r.height * src.height); zoom(i);
    });
    for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, () => { lens.hidden = true; });
    b.addEventListener('keydown', e => {
      const step = src.width / (e.shiftKey ? 25 : 200), d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) { e.preventDefault(); move(pt.x + d[0], pt.y + d[1]); }
    });
    return b;
  });
  function zoom(i) {
    const ctx = lens.getContext('2d'), span = Math.max(src.width, src.height) / 9, { x, y } = p[i];
    ctx.fillStyle = '#777'; ctx.fillRect(0, 0, 220, 220);
    ctx.drawImage(src, x - span / 2, y - span / 2, span, span, 0, 0, 220, 220);
    ctx.strokeStyle = '#1f5fd1'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(110, 80); ctx.lineTo(110, 140); ctx.moveTo(80, 110); ctx.lineTo(140, 110); ctx.stroke();
    lens.classList.toggle('left', x > src.width / 2); lens.hidden = false;
  }
  function draw() {
    outline.setAttribute('points', p.map(q => `${q.x},${q.y}`).join(' '));
    handles.forEach((b, i) => { b.style.left = p[i].x / src.width * 100 + '%'; b.style.top = p[i].y / src.height * 100 + '%'; });
  }
  stage.append(src, svg, ...handles, lens); box.append(stage); draw();
  return { el: box, result: () => cutOut(src, p) };
}
