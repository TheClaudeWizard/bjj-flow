// MatMap's own service worker. Scope: /matmap/ only (the full app's worker
// at the root skips /matmap/). Network first: if the network hasn't answered
// within NET_TIMEOUT and we have a cached copy, use that (the network keeps
// going in the background and refreshes the cache for next launch). After one
// timeout, the next SLOW_WINDOW of requests go to the cache straight away
// (still refreshed in the background), so a slow launch doesn't wait
// NET_TIMEOUT at every step of the module imports. If a launch's page came
// from the cache, that page's files come from the cache too, so one launch
// doesn't mix old and new app files.
// Bump CACHE only when the SHELL list changes. It only deletes caches that
// start with "matmap-", never the full app's.

const CACHE = 'matmap-v7';
const PREFIX = 'matmap-';
const SHELL = [
  './',
  'index.html',
  'matmap.css',
  'manifest.webmanifest',
  'terms.html',
  'privacy.html',
  'js/boot.js',
  'js/app.js',
  'js/config.js',
  'js/update.js',
  'js/store.js',
  'js/data.js',
  'js/listing.js',
  'js/map.js',
  'js/feed.js',
  'js/profile.js',
  'js/owner.js',
  'js/session.js',
  'icons/icon-192.png',
  'icons/apple-touch-icon.png',
  'icons/matmap-logo.svg',
  'icons/favicon.svg',
  'icons/favicon-32.png',
  'icons/favicon-16.png',
  'fonts/ibm-plex-sans-latin-400-normal.woff2',
  'fonts/ibm-plex-sans-latin-600-normal.woff2',
  'fonts/ibm-plex-mono-latin-400-normal.woff2',
  'fonts/ibm-plex-mono-latin-600-normal.woff2',
  // Shared with the full app (reused, not copied).
  '../css/app.css',
  '../js/supabase.js',
  '../js/config.js',
  '../js/state.js',
  '../js/ui.js',
  '../js/geo.js',
  '../js/gym-form.js',
  '../js/gym-schedule.js',
  '../js/media.js',
];
const CDN = 'https://cdn.jsdelivr.net/';
const NET_TIMEOUT = 3000;
const SLOW_WINDOW = 10000;
let slowUntil = 0; // set when a request times out
const cachedPages = new Set(); // client ids of pages served from the cache

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version caches fresh files.
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const sameOrigin = new URL(req.url).origin === self.location.origin;
  if (!sameOrigin && !req.url.startsWith(CDN)) return; // Supabase, map tiles: straight to network
  if (sameOrigin && new URL(req.url).searchParams.has('mm-update-check')) return; // js/update.js: network only, never cached

  e.respondWith(networkFirst(e, req, sameOrigin));
});

const fromCache = (req) => caches.match(req, { ignoreSearch: true })
  .then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined));

// Keep the event alive for background work; never let that throw.
const keep = (e, p) => { try { e.waitUntil(p); } catch { /* event already settled; p still runs */ } };

// Answer from the cache. A navigation answered this way marks its page so the
// page's own files come from the cache too.
function cached(e, req, hit, net) {
  keep(e, net.catch(() => {}));
  if (req.mode === 'navigate' && e.resultingClientId) cachedPages.add(e.resultingClientId);
  return hit;
}

async function networkFirst(e, req, sameOrigin) {
  const net = fetch(req, sameOrigin ? { cache: 'no-cache' } : undefined).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      keep(e, caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}));
    }
    return res;
  });
  if (Date.now() < slowUntil || cachedPages.has(e.clientId)) {
    const hit = await fromCache(req);
    if (hit) return cached(e, req, hit, net);
  }
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(resolve, NET_TIMEOUT, null); });
  try {
    const res = await Promise.race([net, slow]);
    if (res) return res; // network answered in time: it wins
  } catch {
    // Network failed outright: cached copy, if any.
    const hit = await fromCache(req);
    return hit ? cached(e, req, hit, net) : Response.error();
  } finally {
    clearTimeout(timer);
  }
  // Network is slow. Use the cached copy now; let the fetch finish in the background.
  slowUntil = Date.now() + SLOW_WINDOW;
  const hit = await fromCache(req);
  if (hit) return cached(e, req, hit, net);
  // Nothing cached: keep waiting for the network.
  return net.catch(async () => (await fromCache(req)) || Response.error());
}
