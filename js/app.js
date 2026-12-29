import * as db from './db.js';
import { THEMES, LAYOUTS, FONTS, TEXT_FIELDS, blankCard, cardPictures, cleanCard, displayName, drawCard, drawQr, isOwn, qrText,
  shareLink, vcardFile, walletImage } from './card.js';
import { cardShaped, cropper, cutOut, edgeColor, findCard, openCardFile, rotate, wholePicture } from './import.js';
import { readKeyFile, saveUrl } from './google-wallet.js';

const view = document.getElementById('view');
const sheet = document.getElementById('sheet');
const toastBox = document.getElementById('toast');
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && typeof v !== 'object') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}
let toastTimer;
function toast(msg) {
  toastBox.textContent = msg; toastBox.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastBox.hidden = true; }, 4500);
}
const guard = fn => async (...a) => {
  try { return await fn(...a); } catch (e) { if (e?.name !== 'AbortError') { console.error(e); toast(e?.message || 'Something went wrong. Try again.'); } }
};
const btn = (label, onclick, cls = '') => h('button', { type: 'button', className: 'btn ' + cls, onclick: guard(onclick) }, label);
const link = (label, href, cls = '') => h('a', { href, className: cls }, label);
const go = hash => { location.hash = hash; };
const bar = (title, back, action) => h('header', { className: 'bar' },
  back != null && h('a', { href: back, className: 'back', 'aria-label': 'Back' }, h('span', { 'aria-hidden': 'true' }, '←')),
  h('h1', {}, title), action);

function openSheet(...content) {
  sheet.replaceChildren(h('div', { className: 'sheet-in' }, ...content, btn('Close', () => sheet.close(), 'quiet wide')));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

function download(file) {
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function shareFile(file, fallback) {
  const files = [file].flat();
  if (navigator.canShare?.({ files })) return navigator.share({ files });
  files.forEach(download); toast(fallback);
}

/* ---------- Home ---------- */

async function home() {
  const cards = await db.allCards();
  const list = cards.map(c => {
    const cv = h('canvas', { className: 'face' });
    drawCard(cv, c, 900);
    return h('li', {}, h('a', { href: '#/card/' + c.id, className: 'card-link' },
      c.niche && h('span', { className: 'niche' }, c.niche), cv));
  });
  return [
    bar('Pocket Cards', null, link('Settings', '#/settings', 'btn quiet')),
    cards.length
      ? h('ul', { className: 'stack' }, list)
      : h('section', { className: 'empty' }, sampleFace(),
        h('h2', {}, 'Your business cards, in your phone'),
        h('p', {}, 'Bring in the card you already have, or design one here. Make as many as you like. They stay on this phone.')),
    !installed() && installNote(),
    h('div', { className: 'dock' }, h('div', {},
      h('a', { href: '#/new/import', className: 'btn primary' }, 'Import my card'),
      h('a', { href: '#/new', className: 'btn' }, 'Design a card'))),
  ];
}
function sampleFace() {
  const cv = h('canvas', { className: 'face' });
  drawCard(cv, cleanCard({ name: 'Maria Ellis', title: 'Wedding photographer', business: 'North Light', phone: '+44 20 7946 0123',
    email: 'maria@example.com', website: 'example.com', theme: 'cobalt', layout: 'headline' }), 900);
  return cv;
}
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (['', '#/', '#'].includes(location.hash)) render(); });
addEventListener('appinstalled', () => { installPrompt = null; render(); });
function installNote() {
  if (installPrompt) return h('div', { className: 'note' }, h('p', {}, 'Install the app to open it from your home screen, even offline.'),
    btn('Install', async () => { const p = installPrompt; installPrompt = null; await p.prompt(); render(); }));
  if (isIOS) return h('div', { className: 'note' }, h('p', {}, 'Before you make cards, add this app to your Home Screen: tap Share, then Add to Home Screen. Safari can clear cards kept only in a browser tab.'));
  return null;
}

/* ---------- One card ---------- */

async function cardView(id) {
  const card = await db.getCard(id);
  if (!card) return [bar('Card not found', '#/'), h('p', { className: 'pad' }, 'This card is no longer on this phone.')];
  const face = h('canvas', { className: 'face' }), qr = h('canvas', { className: 'qr' });
  const hint = h('p', { className: 'hint', id: 'qr-hint' });
  const refresh = () => {
    qrBtn.hidden = card.qr === 'none';
    if (card.qr === 'none') { hint.textContent = 'Shows your card on its own, with nothing added.'; return; }
    try { drawQr(qr, qrText(card)); } catch (e) { toast(e.message); }
    qr.setAttribute('aria-label', 'QR code for ' + displayName(card));
    hint.textContent = card.qr === 'link'
      ? 'Opens a web page with your card, links and a Save contact button.'
      : 'Offers to save you as a contact. Works without internet.';
  };
  const pick = (value, label) => h('label', { className: 'seg' },
    h('input', { type: 'radio', name: 'qr', value, checked: card.qr === value, onchange: guard(async () => {
      card.qr = value; card.updatedAt = Date.now(); refresh(); await db.putCard(card);
    }) }), h('span', {}, label));
  const qrBtn = h('button', { type: 'button', className: 'qr-btn', 'aria-label': 'Show QR code full screen', 'aria-describedby': 'qr-hint', onclick: () => present(card) }, qr);
  drawCard(face, card, 1200); refresh();
  const back = isOwn(card) && card.back && h('canvas', { className: 'face' });
  if (back) drawCard(back, card, 1200, 'back');
  return [
    bar(card.niche || displayName(card), '#/', link('Edit', '#/edit/' + id, 'btn quiet')),
    h('div', { className: 'pad' },
      h('button', { type: 'button', className: 'face-btn', 'aria-label': 'Show card full screen', onclick: guard(() => presentCard(card)) }, face, back),
      h('fieldset', { className: 'segs' }, h('legend', {}, 'QR code'),
        pick('contact', 'Save contact'), pick('link', 'Web card'), pick('none', 'None')),
      qrBtn,
      hint,
      h('div', { className: 'actions' },
        btn('Add to wallet', () => walletSheet(card), 'primary wide'),
        btn('Send link', () => sendLink(card)),
        btn('Send picture', async () => shareFile(await cardPictures(card), 'Picture saved to your downloads.')),
        btn('Send contact', () => shareFile(vcardFile(card), 'Contact file saved to your downloads.')),
        btn('Duplicate', async () => {
          const copy = { ...card, id: crypto.randomUUID(), niche: (card.niche || displayName(card)) + ' copy', createdAt: Date.now(), updatedAt: Date.now() };
          await db.putCard(copy); go('#/edit/' + copy.id);
        }),
        btn('Delete', () => openSheet(h('h2', {}, `Delete “${card.niche || displayName(card)}”?`),
          h('p', {}, 'It will be removed from this app. A copy already in your wallet stays there until you remove it.'),
          btn('Delete card', async () => { await db.removeCard(id); sheet.close(); go('#/'); }, 'danger wide')), 'danger-text')),
    ),
  ];
}
async function sendLink(card) {
  const url = shareLink(card);
  if (navigator.share) return navigator.share({ title: displayName(card), url });
  await navigator.clipboard.writeText(url); toast('Link copied.');
}
async function present(card) {
  const cv = h('canvas', {}), box = document.getElementById('present');
  drawQr(cv, qrText(card), 1200);
  cv.setAttribute('aria-label', 'QR code for ' + displayName(card));
  box.replaceChildren(h('p', {}, displayName(card)), cv, h('div', { className: 'present-bar' }, h('button', { type: 'button', className: 'btn', onclick: () => box.close() }, 'Done')));
  await openPresent(box);
}
/** Fills the screen with the card itself, turned sideways when that makes it bigger. */
async function presentCard(card) {
  const box = document.getElementById('present'), stage = h('div', { className: 'present-card' });
  let side = 'front', turned = null;
  const draw = async () => {
    let cv = h('canvas');
    await drawCard(cv, card, 1600, side);
    turned ??= cv.width > cv.height && innerHeight > innerWidth;
    const label = cv.getAttribute('aria-label');
    if (turned) cv = rotate(cv);
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', label);
    stage.replaceChildren(cv);
  };
  await draw();
  const flip = isOwn(card) && card.back && btn('Show back', async () => {
    side = side === 'front' ? 'back' : 'front'; flip.textContent = side === 'front' ? 'Show back' : 'Show front'; await draw();
  });
  box.replaceChildren(stage, h('div', { className: 'present-bar' }, flip, btn('Turn', async () => { turned = !turned; await draw(); }), btn('Done', () => box.close())));
  await openPresent(box);
}
async function openPresent(box) {
  box.showModal();
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  box.addEventListener('close', () => lock?.release(), { once: true });
}

/* ---------- Wallet ---------- */

async function walletSheet(card, sendNow) {
  const platform = isIOS ? 'apple' : 'google';
  const [file, cfg] = await Promise.all([walletImage(card), db.getSetting('google')]);
  const preview = h('img', { src: URL.createObjectURL(file), alt: 'Your card with its QR code', className: 'wallet-img' });
  const body = h('div');
  const canSend = !!navigator.canShare?.({ files: [file] }), send = () => navigator.share({ files: [file] });
  const noQr = card.qr === 'none' && h('p', { className: 'hint' }, 'This card has no added QR code. If there isn’t one printed on it either, your wallet may not accept the picture.');
  const steps = (...s) => h('ol', { className: 'steps' }, s.map(t => h('li', {}, t)));
  const show = p => {
    for (const r of tabs.querySelectorAll('input')) r.checked = r.value === p;
    body.replaceChildren(...(p === 'apple' ? [
      steps(isIOS ? 'Tap Save picture, then choose Save Image.' : 'Send the image to your iPhone and save it to Photos.',
        'In Photos, open the image and tap Info, or swipe up.', 'Tap Add Pass to Wallet, check the details and add it.'),
      h('p', { className: 'hint' }, 'Apple Wallet makes its own pass from the picture. To show your card exactly as it is, open it here.'),
      btn(isIOS ? 'Save picture' : 'Send picture', () => shareFile(file, 'Image saved to your downloads.'), 'primary wide'),
      h('details', {}, h('summary', {}, 'I don’t see Add Pass to Wallet'),
        h('p', {}, 'That button needs iOS 27 and an iPhone 15 Pro or newer. On other iPhones with iOS 27, add it by hand:'),
        steps('Show this card’s QR code on another screen. Send link or the saved image will do.',
          'In Wallet, tap +, then Create a Pass, then Create Pass Manually.', 'Choose Custom, type your name and title, and pick a colour.',
          'Scan the QR code with the camera, then save the pass.'),
        h('p', {}, 'On older iOS, keep this app on your Home Screen and show the code from here.')),
    ] : [
      cfg && btn('Add to Google Wallet', async () => { location.href = await saveUrl(card, cfg); }, 'primary wide'),
      cfg && h('p', { className: 'hint' }, 'Or add it from the picture:'),
      canSend && btn('Send to Google Wallet', send, (cfg ? '' : 'primary ') + 'wide'),
      canSend && h('p', { className: 'hint' }, 'Choose Google Wallet in the list, check the details and tap Add. It isn’t in the list on every phone yet. If you don’t see it:'),
      steps('Save the picture to your phone.', 'In Google Wallet, tap Add to Wallet, then Everything else.', 'Choose the picture, check the details and tap Add.'),
      btn('Save picture', () => { download(file); toast('Picture saved. Now open Google Wallet.'); }, (cfg || canSend ? '' : 'primary ') + 'wide'),
      h('p', { className: 'hint' }, 'Google Wallet makes its own pass from the picture and keeps the picture with it. To show your card exactly as it is, open it here.'),
      h('details', {}, h('summary', {}, 'I don’t see Everything else'),
        h('p', {}, 'Update Google Wallet first. Google doesn’t offer this in every country; India, Australia and Japan have been left out.'),
        h('p', {}, 'You can still show the code from this app, or ', h('a', { href: '#/settings', onclick: () => sheet.close() }, 'connect your own Google Wallet account'), ' in Settings.')),
    ]).filter(Boolean));
  };
  const tab = (value, label) => h('label', { className: 'seg' }, h('input', { type: 'radio', name: 'wallet', value, onchange: () => show(value) }), h('span', {}, label));
  const tabs = h('fieldset', { className: 'segs' }, h('legend', { className: 'sr' }, 'Wallet'), tab('apple', 'Apple Wallet'), tab('google', 'Google Wallet'));
  show(platform);
  openSheet(h('h2', {}, 'Add to wallet'), tabs, preview, noQr, body);
  // Straight from the review: open the phone's share list at once. The steps stay on screen behind it.
  if (sendNow && canSend) await send().catch(e => { if (!['AbortError', 'NotAllowedError'].includes(e.name)) throw e; });
}

/* ---------- Edit ---------- */

const FIELD_INFO = {
  name: ['Name', { autocomplete: 'name', autocapitalize: 'words' }],
  title: ['Title', { autocomplete: 'organization-title' }],
  business: ['Business name', { autocomplete: 'organization', autocapitalize: 'words' }],
  phone: ['Phone', { type: 'tel', autocomplete: 'tel' }],
  phone2: ['Second phone', { type: 'tel' }],
  whatsapp: ['WhatsApp', { type: 'tel' }, 'Include the country code, like +44.'],
  email: ['Email', { type: 'email', autocomplete: 'email' }],
  website: ['Website', { inputMode: 'url', autocapitalize: 'none', autocomplete: 'url' }],
  address: ['Address', { autocomplete: 'street-address' }],
  instagram: ['Instagram', { autocapitalize: 'none' }, 'Username or link'],
  linkedin: ['LinkedIn', { autocapitalize: 'none' }, 'Username or link'],
  facebook: ['Facebook', { autocapitalize: 'none' }, 'Username or link'],
  tiktok: ['TikTok', { autocapitalize: 'none' }, 'Username or link'],
  note: ['Note', { maxLength: 140 }, 'Saved with your contact, for example your opening hours.'],
};
function field(target, key, onchange, label, attrs, hint) {
  [label, attrs, hint] = label ? [label, attrs, hint] : FIELD_INFO[key];
  const id = 'f-' + key;
  return h('div', { className: 'field' }, h('label', { htmlFor: id }, label),
    h('input', { id, type: 'text', maxLength: 200, ...attrs, value: target[key] || '', 'aria-describedby': hint && id + '-h',
      oninput: e => { target[key] = e.target.value; onchange(); } }),
    hint && h('p', { className: 'hint', id: id + '-h' }, hint));
}
const hasContent = c => [...TEXT_FIELDS, 'niche', 'logo', 'front'].some(f => c[f]);

let flushSave = async () => {};
async function editView(id) {
  const existing = id && await db.getCard(id);
  if (id && !existing) return cardView(id);
  const defaults = await db.getSetting('details') || {};
  const card = existing || blankCard(defaults);
  if (!existing) card.theme = Object.keys(THEMES)[(await db.allCards()).length % Object.keys(THEMES).length];
  const face = h('canvas', { className: 'face' });
  let timer, dirty = false, frame;
  const save = async () => {
    clearTimeout(timer);
    if (!dirty || !hasContent(card)) return;
    dirty = false; card.updatedAt = Date.now(); await db.putCard(card);
  };
  flushSave = save;
  const changed = () => {
    dirty = true; clearTimeout(timer); timer = setTimeout(guard(save), 500);
    cancelAnimationFrame(frame); frame = requestAnimationFrame(() => drawCard(face, card, 900));
  };
  const choice = (key, value, label, extra) => h('label', { className: extra ? 'swatch' : 'seg' },
    h('input', { type: 'radio', name: key, value, checked: card[key] === value, onchange: () => { card[key] = value; changed(); } }), extra, h('span', { className: extra ? 'sr' : '' }, label));
  const dot = (a, b) => { const s = h('span', { className: 'dot', 'aria-hidden': 'true' }); s.style.background = `linear-gradient(135deg, ${a} 62%, ${b} 62%)`; return s; };
  const customRadio = choice('theme', 'custom', 'Your colour', dot(card.custom, card.custom));
  const picker = h('input', { type: 'color', value: card.custom, 'aria-label': 'Pick your colour', oninput: e => {
    card.custom = e.target.value; card.theme = 'custom'; customRadio.querySelector('input').checked = true;
    customRadio.querySelector('.dot').style.background = card.custom; changed();
  } });
  const removeLogo = btn('Remove logo', () => { card.logo = ''; removeLogo.hidden = true; changed(); }, 'quiet');
  removeLogo.hidden = !card.logo;
  const logoInput = h('input', { type: 'file', accept: 'image/*', id: 'logo', className: 'sr', onchange: guard(async e => {
    const f = e.target.files[0]; if (!f) return;
    card.logo = await shrinkImage(f); removeLogo.hidden = false; e.target.value = ''; changed();
  }) });
  drawCard(face, card, 900);

  const look = h('div', { className: 'group' }), ownBox = h('div', { className: 'group' });
  const sidePicker = (side, label) => {
    const input = h('input', { type: 'file', accept: 'image/*,application/pdf,.pdf', id: 'own-' + side, className: 'sr', onchange: guard(async e => {
      const file = e.target.files[0]; if (!file) return;
      e.target.value = ''; toast('Opening your card…');
      const [{ picture }] = await openCardFile(file); toastBox.hidden = true;
      cropSheet(picture, findCard(picture), label, cut => useSide(side, cut));
    }) });
    return [input, h('label', { htmlFor: 'own-' + side, className: 'btn' + (side === 'front' && !card.front ? ' primary' : '') },
      side === 'front' ? (card.front ? 'Replace front' : 'Choose photo, image or PDF') : (card.back ? 'Replace back' : 'Add back'))];
  };
  const useSide = async (side, cut) => {
    card[side] = cut.toDataURL('image/jpeg', .93);
    if (side === 'front') card.faceColor = edgeColor(cut);
    showFace(); changed();
  };
  const showFace = () => {
    look.hidden = card.own;
    ownBox.hidden = !card.own;
    preview.hidden = card.own && !card.front;
    ownBox.replaceChildren(...[
      h('div', { className: 'row' }, sidePicker('front', 'Front of your card'), card.front && sidePicker('back', 'Back of your card'),
        card.back && btn('Remove back', () => { card.back = ''; showFace(); changed(); }, 'quiet')),
    ].filter(Boolean));
  };
  const faceChoice = (value, label) => h('label', { className: 'seg' },
    h('input', { type: 'radio', name: 'own', value, checked: card.own === (value === 'own'), onchange: () => {
      if (!existing && value === 'own') return location.replace('#/new/import');
      card.own = value === 'own'; showFace(); changed(); } }), h('span', {}, label));
  const preview = h('div', { className: 'preview' }, face);
  const f = k => field(card, k, changed);
  const done = btn('Done', async () => {
    if (!hasContent(card)) return go('#/');
    dirty = true; await save(); go('#/card/' + card.id);
  }, 'primary');
  look.append(
    h('h2', {}, 'Look'),
    h('fieldset', { className: 'swatches' }, h('legend', {}, 'Colour'),
      Object.entries(THEMES).map(([k, t]) => choice('theme', k, t[0], dot(t[1], t[3]))), customRadio, picker),
    h('fieldset', { className: 'segs' }, h('legend', {}, 'Layout'), Object.entries(LAYOUTS).map(([k, l]) => choice('layout', k, l))),
    h('fieldset', { className: 'segs' }, h('legend', {}, 'Lettering'), Object.entries(FONTS).map(([k, l]) => choice('font', k, l[0]))),
    h('div', { className: 'logo-row' }, logoInput, h('label', { htmlFor: 'logo', className: 'btn' }, 'Choose logo'), removeLogo),
    h('p', { className: 'hint' }, 'A PNG with a see-through background looks best. Logos show on the card and in pictures of it, but not on the web card.'));
  showFace();
  return [
    bar(existing ? 'Edit card' : 'New card', existing ? '#/card/' + id : '#/', done),
    preview,
    h('form', { className: 'pad', onsubmit: e => { e.preventDefault(); done.click(); } },
      h('fieldset', { className: 'segs' }, h('legend', {}, 'Card'), faceChoice('own', 'My own card'), faceChoice('design', 'Design it here')),
      ownBox,
      field(card, 'niche', changed, 'Niche', { autocapitalize: 'sentences' }, 'Only you see this. It labels the card in your list.'),
      h('h2', {}, 'Contact details'),
      h('p', { className: 'hint tight' }, 'People get these when they scan your QR code.'),
      f('name'), f('title'), f('business'), f('phone'), f('email'), f('website'),
      h('details', { open: ['phone2', 'whatsapp', 'address', 'instagram', 'linkedin', 'facebook', 'tiktok', 'note'].some(k => card[k]) },
        h('summary', {}, 'More details'),
        ['phone2', 'whatsapp', 'address', 'instagram', 'linkedin', 'facebook', 'tiktok', 'note'].map(f)),
      look,
      h('button', { type: 'submit', className: 'sr', tabIndex: -1 }, 'Done')),
  ];
}
function cropSheet(source, corners, title, use) {
  let crop = cropper(source, corners);
  const holder = h('div', {}, crop.el);
  openSheet(h('h2', {}, title), h('p', { className: 'hint tight' }, 'Drag the corners to the edges of the card. If the picture is already just the card, leave them where they are.'),
    holder,
    h('div', { className: 'row' }, btn('Turn', () => { source = rotate(source); crop = cropper(source, findCard(source)); holder.replaceChildren(crop.el); }),
      h('div', { className: 'grow' }, btn('Use this', async () => { const p = crop.corners(), cut = cutOut(source, p); sheet.close(); await use(cut, source, p); }, 'primary wide'))));
}

/* ---------- Import: choose a file, review what was read, add to wallet ---------- */

const REVIEW = ['name', 'title', 'business', 'phone', 'phone2', 'whatsapp', 'email', 'website', 'address', 'instagram', 'linkedin', 'facebook', 'tiktok', 'note'];
let addNext = null; // the card to open the wallet sheet for, once its page is showing

function importView() {
  const reader = import('./read.js').then(m => { m.warmUp().catch(() => {}); return m; }).catch(() => null);
  const card = { ...blankCard(), own: true }, sides = {}, touched = new Set();
  const main = h('div', { className: 'pad group' }), title = bar('Import my card', '#/');
  const fileButton = (side, label, cls) => {
    const input = h('input', { type: 'file', accept: 'image/*,application/pdf,.pdf', id: 'own-' + side, className: 'sr', onchange: guard(async e => {
      const file = e.target.files[0]; if (!file) return;
      e.target.value = '';
      busy('Opening your card');
      try {
        const pages = await openCardFile(file);
        await place(side, pages[0]);
        if (side === 'front' && pages[1]) await place('back', pages[1]);
      } catch (err) { if (sides.front) review(); else start(); throw err; }
      await readAll();
    }) });
    return [input, h('label', { htmlFor: 'own-' + side, className: 'btn ' + cls }, label)];
  };
  const start = () => main.replaceChildren(
    h('p', {}, 'Choose the file your card was printed from, or take a clear photo of it. The app trims it, reads it and fills everything in. Then you check it.'),
    ...fileButton('front', 'Choose photo or PDF', 'primary wide'),
    h('p', { className: 'hint' }, 'Your card is read on this phone and never uploaded. The first time, the app downloads its reader (about 7 MB), so you need internet.'));
  const busy = text => main.replaceChildren(...[card.front && faces(), h('p', { className: 'busy', role: 'status' }, text + '…')].filter(Boolean));
  const faces = () => h('div', { className: 'faces' }, ['front', 'back'].filter(s => card[s]).map(s => {
    const cv = h('canvas', { className: 'face' }); drawCard(cv, card, 1200, s); return cv;
  }));

  /** Trims one side. Asks for help only when the card's edges can't be found in a photo. */
  async function place(side, { picture, lines }) {
    const found = findCard(picture);
    if (found || lines.length || cardShaped(picture)) return use(side, picture, found || wholePicture(picture), lines);
    await new Promise((done, stop) => {
      sheet.addEventListener('close', () => setTimeout(() => sides[side] ? done() : stop(Object.assign(new Error('Import cancelled.'), { name: 'AbortError' }))), { once: true });
      cropSheet(picture, null, side === 'front' ? 'Front of your card' : 'Back of your card', (_, src, p) => use(side, src, p, lines));
    });
  }
  function use(side, source, corners, lines = []) {
    const cut = cutOut(source, corners);
    sides[side] = { source, corners, cut, lines, read: null };
    card[side] = cut.toDataURL('image/jpeg', .93);
    if (side === 'front') card.faceColor = edgeColor(cut);
  }
  async function readAll() {
    busy('Reading your card');
    const m = await reader, codes = []; let all = [], problem = !m;
    for (const side of m ? ['front', 'back'] : []) {
      const s = sides[side]; if (!s) continue;
      try {
        if (!s.read) {
          const { lines, turns, code } = await m.readSide(s.cut, rotate);
          for (let i = 0; i < turns; i++) s.cut = rotate(s.cut);
          if (turns) { card[side] = s.cut.toDataURL('image/jpeg', .93); s.lines = []; }
          s.read = { lines: s.lines.length ? m.mergeLines(s.lines, lines) : lines, code };
        }
      } catch (e) { console.warn(e); problem = true; s.read = null; if (s.lines.length) all.push(...s.lines); continue; }
      const base = all.length ? 1e5 : 0; // keep the back's lines after the front's
      all.push(...s.read.lines.map(l => ({ ...l, y: l.y + base })));
      if (s.read.code) codes.push(s.read.code);
    }
    const found = m ? m.sortOut(all, codes) : {};
    for (const k of REVIEW) if (!touched.has(k)) card[k] = found[k] || '';
    if (!touched.has('niche')) card.niche = card.title || card.business || '';
    card.qr = codes.length ? 'none' : 'contact';
    review(problem ? 'The card couldn’t be read' + (navigator.onLine ? '.' : ' because the reader needs internet the first time.') + ' Type the details below.'
      : Object.keys(found).length ? '' : 'No text was found on the card. Try a sharper photo, or type the details below.', codes.length > 0);
  }
  function review(problem = '', hasCode = false) {
    title.querySelector('h1').textContent = 'Check your card';
    const input = k => field(card, k, () => touched.add(k));
    const always = ['name', 'phone', 'email'], shown = REVIEW.filter(k => card[k] || always.includes(k)), others = REVIEW.filter(k => !shown.includes(k));
    main.replaceChildren(...[
      faces(),
      h('div', { className: 'row even' },
        btn('Adjust edges', () => adjust(['front', 'back'].filter(s => sides[s])), ''),
        fileButton('front', 'Change card', ''), !card.back && fileButton('back', 'Add back', '')),
      problem ? h('p', { className: 'warn', role: 'status' }, problem)
        : h('p', {}, 'This is what your card says. Correct anything that’s wrong.'),
      hasCode && h('p', { className: 'hint' }, 'Your card already has a QR code, so the app won’t add another.'),
      ...shown.map(input),
      others.length && h('details', {}, h('summary', {}, 'Add something else'), others.map(input)),
      h('div', { className: 'dock' }, h('div', { className: 'one' }, btn('Looks right, add to wallet', confirm, 'primary'))),
    ].filter(Boolean).flat());
    scrollTo(0, 0);
  }
  function adjust([side, ...more]) {
    const s = sides[side];
    cropSheet(s.source, s.corners, side === 'front' ? 'Front of your card' : 'Back of your card', async (_, src, p) => {
      use(side, src, p, s.lines);
      if (more.length) adjust(more); else await readAll();
    });
  }
  async function confirm() {
    card.updatedAt = Date.now();
    await db.putCard(cleanCard(card));
    const cfg = await db.getSetting('google');
    if (cfg) { history.replaceState(null, '', '#/card/' + card.id); location.href = await saveUrl(card, cfg); return; }
    addNext = card.id; location.replace('#/card/' + card.id);
  }
  start();
  return [title, main];
}
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error('That image could not be opened. Try a PNG or JPG.'); });
    const w0 = img.naturalWidth || 512, h0 = img.naturalHeight || 512, k = Math.min(1, 512 / Math.max(w0, h0));
    const cv = h('canvas', { width: Math.max(1, Math.round(w0 * k)), height: Math.max(1, Math.round(h0 * k)) });
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- Settings ---------- */

async function settings() {
  const details = await db.getSetting('details') || {};
  const google = await db.getSetting('google');
  let t;
  const saveDetails = () => { clearTimeout(t); t = setTimeout(guard(() => db.putSetting('details', details)), 300); };
  const issuer = { id: '' };
  const restore = h('input', { type: 'file', accept: '.json,application/json', id: 'restore', className: 'sr', onchange: guard(async e => {
    const file = e.target.files[0]; if (!file) return;
    e.target.value = '';
    let data; try { data = JSON.parse(await file.text()); } catch { /* reported below */ }
    if (!Array.isArray(data?.cards)) throw new Error('That file is not a Pocket Cards backup.');
    for (const c of data.cards) await db.putCard(cleanCard(c));
    toast(data.cards.length === 1 ? '1 card restored.' : data.cards.length + ' cards restored.');
  }) });
  const keyFile = h('input', { type: 'file', accept: '.json,application/json', id: 'key', className: 'sr', onchange: guard(async e => {
    const file = e.target.files[0]; if (!file) return;
    const text = await file.text(); e.target.value = '';
    await db.putSetting('google', await readKeyFile(text, issuer.id.trim())); toast('Google Wallet connected.'); render();
  }) });
  return [
    bar('Settings', '#/'),
    h('div', { className: 'pad' },
      h('section', {}, h('h2', {}, 'Your details'), h('p', {}, 'New cards start with these filled in.'),
        ['name', 'phone', 'email', 'website'].map(k => field(details, k, saveDetails))),
      h('section', {}, h('h2', {}, 'Backup'),
        h('p', {}, 'Cards are kept only on this phone. Save a backup before you change phones or clear your browser.'),
        h('div', { className: 'row' },
          btn('Save backup', async () => {
            const cards = await db.allCards();
            if (!cards.length) return toast('There are no cards to back up yet.');
            download(new File([JSON.stringify({ app: 'pocket-cards', version: 1, cards }, null, 1)], 'pocket-cards-backup.json', { type: 'application/json' }));
          }), restore, h('label', { htmlFor: 'restore', className: 'btn' }, 'Restore backup'))),
      h('section', {}, h('h2', {}, 'One-tap Google Wallet'),
        google ? [h('p', {}, `Connected to issuer ${google.issuerId}. Cards get an Add to Google Wallet button.`),
          btn('Disconnect', async () => { await db.removeSetting('google'); render(); })]
          : [h('p', {}, 'Optional. Adding cards from an image works without this. To skip the image, connect your own Google Wallet issuer account.'),
            h('details', {}, h('summary', {}, 'Connect an issuer account'),
              h('ol', { className: 'steps' },
                h('li', {}, 'In the ', h('a', { href: 'https://pay.google.com/business/console', target: '_blank', rel: 'noopener' }, 'Google Pay & Wallet Console'), ', open Google Wallet API and copy your issuer ID.'),
                h('li', {}, 'In ', h('a', { href: 'https://console.cloud.google.com/iam-admin/serviceaccounts', target: '_blank', rel: 'noopener' }, 'Google Cloud'), ', turn on the Google Wallet API, create a service account and download a JSON key.'),
                h('li', {}, 'Back in the Wallet Console, add the service account’s email as a user with Developer access.'),
                h('li', {}, 'Enter the issuer ID here and choose the key file.')),
              field(issuer, 'id', () => {}, 'Issuer ID', { inputMode: 'numeric' }),
              keyFile, h('label', { htmlFor: 'key', className: 'btn' }, 'Choose key file'),
              h('p', { className: 'hint' }, 'The key stays on this phone and is never in backups. Until Google approves your account, passes say [TEST ONLY] and only you and your testers can add them.'))]),
      h('section', {}, h('h2', {}, 'Privacy'), h('p', {}, 'No account, tracking or ads. When you share a web card, its details travel inside the link itself, so anyone with the link can read them.'))),
  ];
}

/* ---------- Routing ---------- */

let renderNo = 0;
const render = guard(async () => {
  const no = ++renderNo;
  await flushSave(); flushSave = async () => {};
  if (sheet.open) sheet.close();
  const [, page, id] = location.hash.split('/');
  const nodes = await (page === 'card' ? cardView(id) : page === 'edit' ? editView(id) : page === 'new' ? (id === 'import' ? importView() : editView()) : page === 'settings' ? settings() : home());
  if (no !== renderNo) return;
  view.className = 'v-' + (page || 'home');
  view.replaceChildren(...nodes.flat().filter(Boolean));
  scrollTo(0, 0);
  if (addNext && page === 'card' && addNext === id) { addNext = null; await walletSheet(await db.getCard(id), true); }
});
addEventListener('hashchange', render);
addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
render();
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js');
