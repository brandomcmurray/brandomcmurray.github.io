/* HarpHarmony service worker: lets the tool open and work with no connection.

   How it behaves
   - Install: saves the page, manifest and icons, plus the title font when it can.
   - The page and any code or data file (.html .js .css .json): network first, so an edit you
     publish shows up on the next visit. If the network fails or takes more than 4 seconds, the
     saved copy is used. Because nothing here is served "stale first", a new index.html can never
     be paired with an old script.js or style.css if you split the file later.
   - Images and Google Fonts files never change under the same URL: saved copy first.

   When to change VERSION: only when you change the SHELL list below or want old saved files
   thrown away. Editing index.html alone needs no change, because the page is refreshed on each visit. */

const VERSION = '1';
const PREFIX = 'harpharmony-';
const CACHE = PREFIX + 'v' + VERSION;
const FONTS = PREFIX + 'fonts';           // kept across versions: the font file never changes
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Great+Vibes&text=Harpmony&display=swap';   // keep identical to the <link> in index.html
const SLOW_MS = 4000;

const here = p => new URL(p, self.registration.scope).href;
const INDEX = here('index.html');
const SHELL = ['manifest.json', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];
// If you split the page into separate files, add them here: 'style.css', 'script.js'

self.addEventListener('install', evt => {
  evt.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch(INDEX, { cache: 'reload' });          // 'reload' skips the browser's own 10-minute cache
    if (!page.ok) throw new Error('index.html ' + page.status);   // a failed install leaves the old version in charge
    await cache.put(INDEX, page.clone());
    await cache.put(here('./'), page);                             // "/harp-harmony/" and "/harp-harmony/index.html" are the same page
    await cache.addAll(SHELL.map(p => new Request(here(p), { cache: 'reload' })));
    await saveFont().catch(() => {});                              // best effort: the tool still works with the fallback font
    await self.skipWaiting();
  })());
});

async function saveFont() {
  const cache = await caches.open(FONTS);
  const res = await fetch(FONT_CSS);
  if (!res.ok) return;
  const css = await res.clone().text();
  await cache.put(FONT_CSS, res);
  const files = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(m => m[1]);
  await Promise.all(files.map(u => cache.add(u)));
}

self.addEventListener('activate', evt => {
  evt.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE && k !== FONTS) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', evt => {
  const req = evt.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    if (req.mode === 'navigate') evt.respondWith(networkFirst(evt, INDEX));        // any way of opening the tool gets index.html
    else if (/\.(png|jpe?g|webp|svg|ico|woff2?)$/i.test(u.pathname)) evt.respondWith(cacheFirst(req, CACHE));
    else evt.respondWith(networkFirst(evt, req));                                   // .js .css .json .html
  } else if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    evt.respondWith(cacheFirst(req, FONTS));
  }
});

function networkFirst(evt, key) {
  const net = fetch(evt.request, { cache: 'no-cache' }).then(res => {   // 'no-cache' = always ask the server (a cheap 304 when unchanged); GitHub Pages sends max-age=600, which would otherwise hide a new deploy for up to 10 minutes
    if (res.ok && !res.redirected) {
      const copy = res.clone();
      evt.waitUntil(caches.open(CACHE).then(c => c.put(key, copy)));
    }
    return res;
  });
  evt.waitUntil(net.catch(() => {}));                                               // let the saved copy finish updating after a slow reply
  const saved = () => caches.open(CACHE).then(c => c.match(key));
  const offline = net.catch(() => saved().then(r => r || Response.error()));        // network failed: saved copy
  const slow = new Promise(r => setTimeout(r, SLOW_MS)).then(saved).then(r => r || net);   // network slow: saved copy, if there is one
  return Promise.race([offline, slow]);
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}
