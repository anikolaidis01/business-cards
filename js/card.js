// Everything about a card that both the app and the public card page need:
// its fields, how it is drawn, its contact file and its share link.
import qrcode from '../vendor/qrcode.js';

qrcode.stringToBytes = s => Array.from(new TextEncoder().encode(s));

export const TEXT_FIELDS = ['name', 'title', 'business', 'phone', 'whatsapp', 'email', 'website',
  'address', 'instagram', 'linkedin', 'facebook', 'tiktok', 'note', 'phone2'];
const STYLE_FIELDS = ['theme', 'custom', 'layout', 'font'];

export const THEMES = {
  ink: ['Ink', '#1b1e24', '#f4f4f1', '#e7a84e'],
  pine: ['Pine', '#123c32', '#ecf5e9', '#f2b84b'],
  cobalt: ['Cobalt', '#1f3fd1', '#ffffff', '#ffd84d'],
  brick: ['Brick', '#a93a26', '#fff4ec', '#ffcf9f'],
  plum: ['Plum', '#43204f', '#f9ecf7', '#ff9e7a'],
  butter: ['Butter', '#f4cf4e', '#23201a', '#a3261c'],
  blush: ['Blush', '#f3c9cf', '#4a1526', '#b31d4a'],
  sky: ['Sky', '#bfdcf2', '#11314d', '#0b58a0'],
  white: ['White', '#ffffff', '#16181d', '#d6321f'],
};
export const LAYOUTS = { classic: 'Classic', split: 'Split', centered: 'Centered', headline: 'Headline' };
export const FONTS = {
  sans: ['Clean', 'Commissioner'],
  serif: ['Serif', 'Literata'],
  mono: ['Technical', 'JetBrains Mono'],
};

export function blankCard(details = {}) {
  const now = Date.now();
  const card = { id: crypto.randomUUID(), niche: '', logo: '', qr: 'contact', theme: 'pine', custom: '#2b6f77',
    layout: 'classic', font: 'sans', own: false, front: '', back: '', faceColor: '#ffffff', createdAt: now, updatedAt: now };
  for (const f of TEXT_FIELDS) card[f] = details[f] || '';
  return card;
}

/** Keeps only known fields with safe values. Used for anything that comes from a link or a file. */
export function cleanCard(raw) {
  const card = blankCard();
  if (!raw || typeof raw !== 'object') return card;
  for (const f of [...TEXT_FIELDS, 'niche']) if (typeof raw[f] === 'string') card[f] = raw[f].slice(0, 400);
  if (Object.hasOwn(THEMES, raw.theme) || raw.theme === 'custom') card.theme = raw.theme;
  if (/^#[0-9a-f]{6}$/i.test(raw.custom)) card.custom = raw.custom;
  if (Object.hasOwn(LAYOUTS, raw.layout)) card.layout = raw.layout;
  if (Object.hasOwn(FONTS, raw.font)) card.font = raw.font;
  if (['link', 'none'].includes(raw.qr)) card.qr = raw.qr;
  for (const f of ['logo', 'front', 'back']) {
    if (typeof raw[f] === 'string' && /^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/.test(raw[f])) card[f] = raw[f];
  }
  card.own = raw.own === true && !!card.front;
  if (/^#[0-9a-f]{6}$/i.test(raw.faceColor)) card.faceColor = raw.faceColor;
  if (typeof raw.id === 'string' && /^[\w-]{8,64}$/.test(raw.id)) card.id = raw.id;
  for (const f of ['createdAt', 'updatedAt']) if (Number.isFinite(raw[f])) card[f] = raw[f];
  return card;
}

/** True when the card shows an imported picture instead of a design made here. */
export const isOwn = c => !!(c.own && c.front);

export const displayName = c => c.name || c.business || c.niche || 'Untitled card';

/* ---------- Links ---------- */

export function webUrl(value) {
  const v = (value || '').trim();
  if (!v) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) && !/^[\w.-]+:\d/.test(v) ? v : 'https://' + v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch { return ''; }
}
const profile = base => v => {
  const s = (v || '').trim();
  if (!s) return '';
  if (/^https?:/i.test(s) || /^[\w-]+(\.[\w-]+)+\//.test(s)) return webUrl(s);
  return base + encodeURIComponent(s.replace(/^@/, ''));
};
const digits = v => (v || '').replace(/^\s*00/, '').replace(/\D/g, '');

/** Every way to reach the person on the card: [label, text shown, href]. */
export function contactLinks(c) {
  const wa = digits(c.whatsapp);
  return [
    c.phone && ['Call', c.phone, 'tel:' + c.phone.replace(/[^\d+*#]/g, '')],
    c.phone2 && ['Call', c.phone2, 'tel:' + c.phone2.replace(/[^\d+*#]/g, '')],
    wa && ['WhatsApp', c.whatsapp, 'https://wa.me/' + wa],
    c.email && ['Email', c.email, 'mailto:' + encodeURIComponent(c.email.trim()).replace('%40', '@')],
    webUrl(c.website) && ['Website', shortUrl(c.website), webUrl(c.website)],
    c.address && ['Map', c.address, 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(c.address)],
    ...socialLinks(c),
  ].filter(Boolean);
}
function socialLinks(c) {
  return [['Instagram', c.instagram, profile('https://instagram.com/')],
    ['LinkedIn', c.linkedin, profile('https://www.linkedin.com/in/')],
    ['Facebook', c.facebook, profile('https://facebook.com/')],
    ['TikTok', c.tiktok, v => /^https?:|\//.test(v) ? webUrl(v) : v ? 'https://www.tiktok.com/@' + encodeURIComponent(v.trim().replace(/^@/, '')) : '']]
    .map(([l, v, f]) => { const href = f(v); return href && [l, shortUrl(v), href]; }).filter(Boolean);
}
const shortUrl = v => v.trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/* ---------- Contact file ---------- */

const esc = v => v.trim().replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

export function vcard(c, eol = '\r\n') {
  const name = c.name.trim() || c.business.trim() || c.niche.trim() || 'Contact';
  const parts = c.name.trim().split(/\s+/).filter(Boolean);
  const last = parts.length > 1 ? parts.pop() : '';
  const wa = digits(c.whatsapp);
  return ['BEGIN:VCARD', 'VERSION:3.0',
    `N:${esc(last)};${esc(parts.join(' ') || name)};;;`,
    `FN:${esc(name)}`,
    c.business && `ORG:${esc(c.business)}`,
    c.title && `TITLE:${esc(c.title)}`,
    c.phone && `TEL;TYPE=CELL:${esc(c.phone)}`,
    c.phone2 && `TEL;TYPE=WORK:${esc(c.phone2)}`,
    wa && wa !== digits(c.phone) && wa !== digits(c.phone2) && `TEL;TYPE=CELL:+${wa}`,
    c.email && `EMAIL:${esc(c.email)}`,
    webUrl(c.website) && `URL:${webUrl(c.website)}`,
    ...socialLinks(c).map(l => `URL:${l[2]}`),
    c.address && `ADR;TYPE=WORK:;;${esc(c.address)};;;;`,
    c.note && `NOTE:${esc(c.note)}`,
    'END:VCARD'].filter(Boolean).join(eol) + eol;
}
export function vcardFile(c) {
  return new File([vcard(c)], fileBase(c) + '.vcf', { type: 'text/vcard' });
}

/* ---------- Share link: the whole card lives after the #, which browsers never send to a server ---------- */

// Links people have already shared depend on this order: only ever add to the end.
const LINK_FIELDS = [...TEXT_FIELDS.filter(f => f !== 'phone2'), ...STYLE_FIELDS, 'phone2'];

export function encodeCard(c) {
  const values = LINK_FIELDS.map(f => (f === 'custom' && c.theme !== 'custom') ? '' : c[f] || '');
  const bytes = new TextEncoder().encode(JSON.stringify(values));
  return '1' + b64url(bytes);
}
export function decodeCard(s) {
  if (s[0] !== '1') throw new Error('Unknown card format');
  const bin = atob(s.slice(1).replace(/-/g, '+').replace(/_/g, '/'));
  const values = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0))));
  if (!Array.isArray(values)) throw new Error('Not a card');
  return cleanCard(Object.fromEntries(LINK_FIELDS.map((f, i) => [f, values[i]])));
}
export function b64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const shareLink = c => new URL('c.html', document.baseURI).href.split('#')[0] + '#' + encodeCard(c);
/** What the QR code holds, or an empty string when the card goes without one. */
export const qrText = c => c.qr === 'link' ? shareLink(c) : c.qr === 'none' ? '' : vcard(c, '\n');

/* ---------- Drawing ---------- */

export const CARD_W = 1050, CARD_H = 680;

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const inkFor = hex => luminance(hex) > 0.2 ? '#16181d' : '#ffffff';

export function colors(c) {
  if (isOwn(c)) { const ink = inkFor(c.faceColor); return { bg: c.faceColor, ink, accent: ink }; }
  if (c.theme === 'custom') { const ink = inkFor(c.custom); return { bg: c.custom, ink, accent: ink }; }
  const [, bg, ink, accent] = THEMES[c.theme] || THEMES.pine;
  return { bg, ink, accent };
}

const logos = new Map();
function loadLogo(src) {
  if (!src) return null;
  if (!logos.has(src)) {
    if (logos.size > 40) logos.clear();
    logos.set(src, new Promise(res => {
      const img = new Image();
      img.onload = () => res(img); img.onerror = () => res(null); img.src = src;
    }));
  }
  return logos.get(src);
}

export async function drawCard(canvas, card, width = CARD_W, side = 'front') {
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', ([card.business, card.name, card.title].filter(Boolean).join(', ') || 'Business card') + (side === 'back' ? ', back' : ''));
  const own = isOwn(card);
  canvas.classList.toggle('own', own);
  if (own) {
    const img = await loadLogo(card[side] || card.front);
    if (!img) return;
    canvas.width = Math.round(Math.min(width, Math.max(img.width, 900)));
    canvas.height = Math.round(canvas.width * img.height / img.width);
    canvas.style.aspectRatio = `${img.width} / ${img.height}`;
    canvas.classList.toggle('tall', img.height > img.width);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return;
  }
  canvas.style.aspectRatio = ''; canvas.classList.remove('tall');
  const family = `"${(FONTS[card.font] || FONTS.sans)[1]}"`;
  const sample = TEXT_FIELDS.map(f => card[f]).join('') + 'Aa';
  const [logo] = await Promise.all([loadLogo(card.logo),
    ...[400, 500, 650, 750].map(w => document.fonts.load(`${w} 40px ${family}`, sample).catch(() => {}))]);
  canvas.width = Math.round(width);
  canvas.height = Math.round(width * CARD_H / CARD_W);
  const ctx = canvas.getContext('2d');
  ctx.scale(width / CARD_W, width / CARD_W);
  paint(ctx, card, family + ', system-ui, sans-serif', logo);
}

function paint(ctx, c, family, logo) {
  const { bg, ink, accent } = colors(c);
  const pad = 68, W = CARD_W, H = CARD_H;
  const font = (w, s) => { ctx.font = `${w} ${s}px ${family}`; };
  const text = (s, x, y, max, { w = 400, size = 28, min = 18, color = ink, align = 'left' } = {}) => {
    if (!s) return;
    font(w, size);
    while (size > min && ctx.measureText(s).width > max) font(w, --size);
    if (ctx.measureText(s).width > max) {
      while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
      s = s.trimEnd() + '…';
    }
    ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y);
  };
  const drawLogo = (x, y, maxW, maxH, ax = 0) => {
    const k = Math.min(maxW / logo.width, maxH / logo.height), w = logo.width * k, h = logo.height * k;
    ctx.drawImage(logo, x - w * ax, y, w, h);
    return w;
  };
  const lines = [c.phone || c.whatsapp, c.email, c.website && shortUrl(c.website), c.address]
    .map(s => (s || '').trim()).filter(Boolean);
  const name = c.name.trim(), business = c.business.trim(), title = c.title.trim();
  const main = name || business || 'Your name';
  const sub = name ? business : '';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  if (c.layout === 'split') {
    const pw = 320;
    ctx.fillStyle = accent; ctx.fillRect(0, 0, pw, H);
    if (logo) drawLogo(pw / 2, pad, pw - 90, 230, .5);
    else {
      const initials = main.split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase();
      text(initials, 44, H - pad + 6, pw - 80, { w: 750, size: 190, min: 60, color: c.theme === 'custom' ? bg : inkFor(accent) });
    }
    const x = pw + 60, max = W - x - 50;
    text(sub, x, pad + 34, max, { w: 650, size: 36, color: accent });
    text(main, x, 290, max, { w: 750, size: 74, min: 38 });
    text(title, x, 344, max, { size: 34, min: 24 });
    lines.forEach((l, i) => text(l, x, H - pad - (lines.length - 1 - i) * 44, max, { size: 29, min: 22 }));
  } else if (c.layout === 'centered') {
    const m = W / 2, max = W - pad * 2, o = { align: 'center' };
    if (logo) drawLogo(m, pad - 6, 420, 150, .5);
    else text(sub, m, pad + 44, max, { ...o, w: 650, size: 38, color: accent });
    text(main, m, 348, max, { ...o, w: 650, size: 88, min: 44 });
    text(title || (logo ? sub : ''), m, 408, max, { ...o, size: 35, min: 24, color: accent });
    const rows = [[lines[0], lines[1]], [lines[2], lines[3]]].map(r => r.filter(Boolean)).filter(r => r.length);
    rows.forEach((r, i) => text(r.join('\u2003\u2003'), m, H - pad - (rows.length - 1 - i) * 46, max, { ...o, size: 29, min: 20 }));
  } else if (c.layout === 'headline') {
    const big = business || main, max = W - pad * 2;
    const words = big.split(/\s+/);
    let rows = [big];
    if (words.length > 1 && big.length > 9) {
      let best = Infinity;
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
        if (Math.max(a.length, b.length) < best) { best = Math.max(a.length, b.length); rows = [a, b]; }
      }
    }
    let size = rows.length > 1 ? 168 : 210;
    font(750, size);
    while (size > 60 && Math.max(...rows.map(r => ctx.measureText(r).width)) > max) font(750, size -= 2);
    rows.forEach((r, i) => text(r, pad - 4, pad + size * .76 + i * size * .98, max + 8, { w: 750, size, min: size - 6, color: accent }));
    const half = (W - pad * 2 - 40) / 2;
    if (logo) drawLogo(pad, H - pad - (title ? 200 : 160), 260, 84);
    text(business ? name : '', pad, H - pad - (title ? 42 : 0), half, { w: 650, size: 40, min: 26 });
    text(title, pad, H - pad, half, { size: 30, min: 22 });
    lines.slice(0, 3).forEach((l, i, a) => text(l, W - pad, H - pad - (a.length - 1 - i) * 42, half, { size: 28, min: 20, align: 'right' }));
  } else {
    const lw = logo ? drawLogo(pad, pad - 8, 300, 104) + 28 : 0;
    text(sub, pad + lw, pad + (logo ? 56 : 32), W - pad * 2 - lw, { w: 650, size: 38, color: accent });
    text(main, pad - 3, 340, W - pad * 2, { w: 750, size: 92, min: 46 });
    text(title, pad, 398, W - pad * 2, { size: 36, min: 24 });
    const half = (W - pad * 2 - 50) / 2;
    lines.forEach((l, i) => text(l, pad + (i % 2) * (half + 50), H - pad - (i < 2 && lines.length > 2 ? 48 : 0), half, { size: 30, min: 21 }));
  }
}

/** Picks the strongest error correction that still keeps the code easy to scan. */
function makeQr(value) {
  let last;
  for (const level of ['M', 'L']) {
    try {
      const qr = qrcode(0, level); qr.addData(value); qr.make(); last = qr;
      if (qr.getModuleCount() <= 73) break;
    } catch { /* too long for this level: try the next */ }
  }
  if (!last) throw new Error('This card has too much text for a QR code. Shorten the note or remove a link.');
  return last;
}
function paintQr(ctx, value, x, y, size) {
  const qr = makeQr(value), n = qr.getModuleCount();
  const cell = Math.floor(size / (n + 8)), off = Math.floor((size - cell * n) / 2);
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(x, y, size, size, size * .045); ctx.fill();
  ctx.fillStyle = '#000000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) {
    if (qr.isDark(r, k)) ctx.fillRect(x + off + k * cell, y + off + r * cell, cell, cell);
  }
}
export function drawQr(canvas, value, size = 960) {
  canvas.width = canvas.height = size;
  paintQr(canvas.getContext('2d'), value, 0, 0, size);
  canvas.setAttribute('role', 'img');
}

/** The picture people save to Photos and import into their wallet: the card, both sides if it has them, and its QR code. */
export async function walletImage(card) {
  const sides = [];
  for (const side of isOwn(card) && card.back ? ['front', 'back'] : ['front']) {
    const cv = document.createElement('canvas');
    await drawCard(cv, card, 1600, side);
    const k = Math.min(960 / cv.width, 900 / cv.height);
    sides.push({ cv, w: Math.round(cv.width * k), h: Math.round(cv.height * k) });
  }
  const value = qrText(card), base = fileBase(card) + '-card.png';
  if (!value && sides.length === 1) return pngFile(sides[0].cv, base); // nothing to add: the card exactly as it is
  const cv = document.createElement('canvas');
  cv.width = 1080;
  cv.height = 40 + sides.reduce((t, s) => t + s.h + 40, 0) + (value ? 1060 : 0);
  const ctx = cv.getContext('2d'), { bg, ink } = colors(card);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.imageSmoothingQuality = 'high';
  let y = 40;
  for (const s of sides) { ctx.drawImage(s.cv, (1080 - s.w) / 2, y, s.w, s.h); y += s.h + 40; }
  if (value) {
    paintQr(ctx, value, 90, y, 900);
    ctx.fillStyle = ink; ctx.textAlign = 'center';
    ctx.font = '500 40px Commissioner, system-ui, sans-serif';
    ctx.fillText(card.qr === 'link' ? 'Scan to open my card' : 'Scan to save my contact', 540, y + 985);
  }
  return pngFile(cv, base);
}
/** The card's own sides as separate pictures, for sending. */
export async function cardPictures(card) {
  const files = [];
  for (const side of isOwn(card) && card.back ? ['front', 'back'] : ['front']) {
    const cv = document.createElement('canvas');
    await drawCard(cv, card, 1600, side);
    files.push(await pngFile(cv, `${fileBase(card)}-${side}.png`));
  }
  return files;
}
const fileBase = c => displayName(c).normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'card';
const pngFile = async (cv, name) => new File([await new Promise(r => cv.toBlob(r, 'image/png'))], name, { type: 'image/png' });
