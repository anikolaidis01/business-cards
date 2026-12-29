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

/** Returns one side per PDF page (two at most) or the single image: its picture and, for a PDF, the text stored in it. */
export async function openCardFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return openPdf(file);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error('That file could not be opened. Try a JPG, PNG or PDF.'); });
    return [{ picture: toCanvas(img, img.naturalWidth || 1050, img.naturalHeight || 680, MAX_IN), lines: [] }];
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
      sides.push({ picture: cv, lines: await pdfLines(page) });
    }
    return sides;
  } catch { throw new Error('That PDF could not be opened. Try a screenshot of it instead.'); } finally { task.destroy(); }
}

async function pdfLines(page) {
  const { items } = await page.getTextContent().catch(() => ({ items: [] })), rows = [];
  for (const { str, transform: [a, b, , , x, y], width } of items) {
    if (!str.trim()) continue;
    const size = Math.hypot(a, b), row = rows.find(r => Math.abs(r.base - y) < size * .3 && x >= r.end - size && x - r.end < size * 3);
    if (row) { row.text += (x - row.end > size * .9 ? '   ' : x - row.end > size * .12 ? ' ' : '') + str; row.end = x + width; } else rows.push({ text: str, base: y, end: x + width, x, size, conf: 99 });
  }
  const top = Math.max(0, ...rows.map(r => r.base));
  return rows.map(r => ({ ...r, y: top - r.base })).sort((p, q) => p.y - q.y || p.x - q.x);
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

/** Four draggable corners over the photo, with a magnifier because fingers cover the corner being placed. */
export const wholePicture = cv => [{ x: 0, y: 0 }, { x: cv.width, y: 0 }, { x: cv.width, y: cv.height }, { x: 0, y: cv.height }];

export function cropper(src, start) {
  const p = (start || wholePicture(src)).map(q => ({ ...q }));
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
  return { el: box, corners: () => p.map(q => ({ ...q })) };
}

/* ---------- Finding the card in a photo ---------- */

const area = p => Math.abs(p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]; return t + a.x * b.y - b.x * a.y; }, 0)) / 2;

/** Finds the card's four corners in a photo, or returns null when no card clearly stands out from its background. */
export function findCard(src) {
  const k = Math.min(1, 480 / Math.max(src.width, src.height)), w = Math.round(src.width * k), h = Math.round(src.height * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(src, 0, 0, w, h);
  const raw = ctx.getImageData(0, 0, w, h).data, n = w * h;
  // Smooth out grain, then measure how sharply the colour changes at every point.
  const chan = [0, 1, 2].map(c => {
    const a = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = raw[i * 4 + c];
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; b[i] = (a[y * w + Math.max(0, x - 1)] + a[i] * 2 + a[y * w + Math.min(w - 1, x + 1)]) / 4; }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; a[i] = (b[Math.max(0, y - 1) * w + x] + b[i] * 2 + b[Math.min(h - 1, y + 1) * w + x]) / 4; }
    }
    return a;
  });
  const edge = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; let m = 0;
    for (const a of chan) m = Math.max(m, Math.hypot(a[i + 1] - a[i - 1], a[i + w] - a[i - w]));
    edge[i] = m;
  }
  // Prefer the strongest edge that still gives a clean shape: weaker ones stop at the card's shadow instead.
  const quads = [6, 9, 13, 19, 28, 40, 56, 76].map(limit => quadAt(edge, w, h, limit)).filter(Boolean);
  const cleanest = Math.max(...quads.map(q => q.fill)), best = quads.filter(q => q.fill > cleanest - .01).at(-1);
  if (!best) return null;
  const p = best.p.map(q => ({ x: Math.min(src.width, Math.max(0, q.x / k)), y: Math.min(src.height, Math.max(0, q.y / k)) }));
  let ratio; try { ratio = trueRatio(src, p); } catch { return null; }
  const long = Math.max(ratio, 1 / ratio);
  if (!(long > 1.25 && long < 2.3)) return null;
  // A frame printed inside the design sits evenly within a picture that is already card-shaped. Leave that alone.
  const whole = src.width / src.height, xs = p.map(q => q.x / src.width), ys = p.map(q => q.y / src.height);
  const even = Math.abs(Math.min(...xs) - (1 - Math.max(...xs))) < .03 && Math.abs(Math.min(...ys) - (1 - Math.max(...ys))) < .03;
  if (even && CARD_SHAPES.some(s => Math.abs(Math.log(Math.max(whole, 1 / whole) / s)) < .025)) return null;
  return p;
}

/** Spreads in from the picture's border until it meets an edge; what it can't reach is the card. */
function quadAt(edge, w, h, limit) {
  const n = w * h, seen = new Uint8Array(n), stack = [];
  const visit = i => { if (!seen[i] && edge[i] < limit) { seen[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { visit(x); visit(n - 1 - x); }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
  const flood = step => { while (stack.length) { const i = stack.pop(), x = i % w; if (x) step(i - 1); if (x < w - 1) step(i + 1); if (i >= w) step(i - w); if (i < n - w) step(i + w); } };
  flood(visit);
  let shape = null;
  for (let i = 0; i < n; i++) if (!seen[i]) {
    const part = [], add = j => { if (!seen[j]) { seen[j] = 2; stack.push(j); part.push(j); } };
    add(i); flood(add);
    if (!shape || part.length > shape.length) shape = part;
  }
  if (!shape || shape.length < n * .1 || shape.length > n * .97) return null;
  // Outline: the leftmost and rightmost point of every row is enough to build the surrounding hull.
  const lo = new Int32Array(h).fill(w), hi = new Int32Array(h).fill(-1);
  for (const i of shape) { const x = i % w, y = (i / w) | 0; if (x < lo[y]) lo[y] = x; if (x > hi[y]) hi[y] = x; }
  const pts = []; for (let y = 0; y < h; y++) if (hi[y] >= 0) pts.push({ x: lo[y], y }, { x: hi[y] + 1, y });
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const half = list => { const o = []; for (const q of list) { while (o.length > 1 && (o.at(-1).x - o.at(-2).x) * (q.y - o.at(-2).y) - (o.at(-1).y - o.at(-2).y) * (q.x - o.at(-2).x) <= 0) o.pop(); o.push(q); } o.pop(); return o; };
  const hull = [...half(pts), ...half([...pts].reverse())];
  let poly = hull.slice();
  while (poly.length > 8) { // drop the points that matter least to the outline
    let at = 0, least = Infinity;
    poly.forEach((q, i) => { const s = area([poly.at(i - 1), q, poly[(i + 1) % poly.length]]); if (s < least) { least = s; at = i; } });
    poly.splice(at, 1);
  }
  let quad = null, size = 0;
  for (let a = 0; a < poly.length; a++) for (let b = a + 1; b < poly.length; b++) for (let c = b + 1; c < poly.length; c++) for (let d = c + 1; d < poly.length; d++) {
    const q = [poly[a], poly[b], poly[c], poly[d]], s = area(q); if (s > size) { size = s; quad = q; }
  }
  if (!quad) return null;
  // Rounded corners and grain pull the corners in, so fit a line along the middle of each side and meet them up.
  const mid = { x: quad.reduce((s, q) => s + q.x, 0) / 4, y: quad.reduce((s, q) => s + q.y, 0) / 4 };
  const lines = quad.map((a, i) => {
    const b = quad[(i + 1) % 4], len = dist(a, b), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, near = [];
    for (const q of pts) { const t = ((q.x - a.x) * ux + (q.y - a.y) * uy) / len, off = Math.abs((q.x - a.x) * uy - (q.y - a.y) * ux); if (t > .12 && t < .88 && off < 4) near.push(q); }
    for (let t = .12; near.length < 8 && t < .88; t += .1) near.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const mx = near.reduce((s, q) => s + q.x, 0) / near.length, my = near.reduce((s, q) => s + q.y, 0) / near.length;
    let xx = 0, yy = 0, xy = 0; for (const q of near) { xx += (q.x - mx) ** 2; yy += (q.y - my) ** 2; xy += (q.x - mx) * (q.y - my); }
    const angle = Math.atan2(2 * xy, xx - yy) / 2, vx = Math.cos(angle), vy = Math.sin(angle);
    // The colour change is a few points wide, so step past it into the card.
    const inward = Math.sign((mid.x - mx) * -vy + (mid.y - my) * vx) * 2.6;
    return { x: mx - vy * inward, y: my + vx * inward, ux: vx, uy: vy };
  });
  let p = lines.map((b, i) => {
    const a = lines.at(i - 1), z = a.ux * b.uy - a.uy * b.ux; if (Math.abs(z) < .3) return quad[i];
    const t = ((b.x - a.x) * b.uy - (b.y - a.y) * b.ux) / z, q = { x: a.x + a.ux * t, y: a.y + a.uy * t };
    return dist(q, quad[i]) < Math.max(w, h) * .05 ? q : quad[i];
  });
  const fill = Math.min(shape.length / area(p), area(p) / area(hull), area(hull) / area(p));
  if (fill < .93) return null;
  // List corners clockwise from the top left.
  const cx = p.reduce((s, q) => s + q.x, 0) / 4, cy = p.reduce((s, q) => s + q.y, 0) / 4;
  p = p.map(q => ({ x: q.x + (cx - q.x) * .004, y: q.y + (cy - q.y) * .004 })).sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  const first = p.reduce((m, q, i) => q.x + q.y < p[m].x + p[m].y ? i : m, 0);
  return { p: [...p.slice(first), ...p.slice(0, first)], fill };
}

/** True when a picture has the proportions of a business card, so it can be used whole. */
export const cardShaped = cv => { const r = Math.max(cv.width / cv.height, cv.height / cv.width); return r > 1.4 && r < 2.1; };
