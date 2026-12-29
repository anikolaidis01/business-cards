// Works offline: answers from the cache, then refreshes the cache for next time.
const CACHE = 'pocket-cards-3';
// Large files that are only needed to import a card. Fetched the first time, then kept across updates.
const BIG = 'pocket-cards-reader-1';
const isBig = path => /\/vendor\/(ocr\/|jsqr|pdf)/.test(path);
const FILES = ['./', 'c.html', 'css/fonts.css', 'css/app.css', 'js/app.js', 'js/card.js', 'js/db.js', 'js/google-wallet.js',
  'js/import.js', 'js/read.js', 'js/public.js', 'vendor/qrcode.js', 'manifest.webmanifest', 'icons/icon-192.png',
  ...['commissioner', 'literata', 'jetbrains-mono'].flatMap(f => ['latin', 'latin-ext', 'greek'].map(s => `fonts/${f}-${s}-wght-normal.woff2`))];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('pocket-cards-') && k !== CACHE && k !== BIG).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const big = isBig(url.pathname), cache = await caches.open(big ? BIG : CACHE);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit && big) return hit;
    const fresh = fetch(e.request).then(r => { if (r.ok && !r.redirected) cache.put(e.request, r.clone()); return r; });
    if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
    return fresh;
  })());
});
