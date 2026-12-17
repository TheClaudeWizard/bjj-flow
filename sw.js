// Service worker: makes the app installable and lets the shell open offline.
// Strategy: network first (so you always get the latest code when online),
// fall back to the cached copy when offline.
// Supabase API calls are never cached.
//
// Updating: normal deploys need NO change here. Every file is fetched fresh
// when online. Bump CACHE only when the SHELL list changes. The new worker
// then deletes the old cache on activate.

const CACHE = 'bjjflow-v8';
const PREFIX = 'bjjflow-';  // only ever delete our own caches (MatMap has its own)
const SHELL = [
  './',
  'index.html',
  'console.html',
  'css/app.css',
  'js/app.js',
  'js/auth.js',
  'js/supabase.js',
  'js/config.js',
  'js/state.js',
  'js/ui.js',
  'js/geo.js',
  'js/map.js',
  'js/schools.js',
  'js/gym-form.js',
  'js/staff.js',
  'js/gym-schedule.js',
  'js/admin.js',
  'js/media.js',
  'js/posts.js',
  'js/feed.js',
  'js/compose.js',
  'js/social.js',
  'js/video.js',
  'js/report.js',
  'js/ad-slot.js',
  'js/moderation.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'classic/index.html',
];
const CDN = 'https://cdn.jsdelivr.net/';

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
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  // MatMap (/matmap/) is a separate app with its own worker: never touch it.
  if (sameOrigin && url.pathname.startsWith(new URL('matmap/', self.registration.scope).pathname)) return;
  if (!sameOrigin && !req.url.startsWith(CDN)) return; // e.g. Supabase: straight to network

  // cache: 'no-cache' makes Safari ask GitHub "has this changed?" every time,
  // instead of trusting its own 10-minute HTTP cache (GitHub Pages sends
  // max-age=600). Unchanged files come back as a tiny 304, so it stays fast.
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
        .then((hit) => hit || (req.mode === 'navigate' ? caches.match('console.html') : Response.error()))),
  );
});
