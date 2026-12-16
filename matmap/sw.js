// MatMap's own service worker. Scope: /matmap/ only (the full app's worker
// at the root skips /matmap/). Network first, cached copy when offline.
// Bump CACHE only when the SHELL list changes. It only deletes caches that
// start with "matmap-", never the full app's.

const CACHE = 'matmap-v5';
const PREFIX = 'matmap-';
const SHELL = [
  './',
  'index.html',
  'matmap.css',
  'manifest.webmanifest',
  'terms.html',
  'privacy.html',
  'js/app.js',
  'js/config.js',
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

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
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

  e.respondWith(
    fetch(req, sameOrigin ? { cache: 'no-cache' } : undefined)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
  );
});
