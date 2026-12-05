/*
 * World Class Staff service worker (PWA, Oct 6 2026): caches the STATIC APP SHELL only, so the app opens
 * from the home screen and offline. It NEVER caches or even touches:
 *   - anything on supabase.co (database API, auth, realtime, edge functions): network only
 *   - any other site (Cloudflare Turnstile, ...): network only
 *   - any request that isn't a plain GET, or that carries an Authorization header
 *   - any same-origin path not on the SHELL list below
 * Staff data, sessions and tokens therefore never enter the Cache Storage. (The app's own offline copy
 * of the data lives in localStorage per signed-in user and is wiped on sign-out; see js/cloud.js.)
 * Shell files: network first (always fresh when online), cache as the fallback when offline.
 * Bump VERSION on every release that changes the shell; old wcs-shell-* caches are deleted on activate.
 * js/boot.js has BUILD, which must equal VERSION: open pages compare the two and reload when they differ.
 */
const VERSION = '2026-11-02.3';
const CACHE = 'wcs-shell-' + VERSION;
const SHELL = [
  '/', '/index.html', '/manifest.webmanifest', '/css/app.css',
  '/js/config.js', '/js/util.js', '/js/xlsx-reader.js', '/js/levels.js', '/js/seed.js', '/js/store.js', '/js/cloud.js',
  '/js/ui.js', '/js/app.js', '/js/views-staff.js', '/js/views-other.js', '/js/views-admin.js', '/js/auth.js', '/js/boot.js',
  '/js/vendor/supabase-js-2.117.2.umd.js',
  '/assets/logo.png', '/assets/favicon.png',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-192.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png',
];
const SHELL_PATHS = new Set(SHELL);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(p => new Request(p, { cache: 'reload', credentials: 'same-origin' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('wcs-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function neverCache(req, url) {
  return req.method !== 'GET'
    || url.origin !== self.location.origin
    || /(^|\.)supabase\.co$/i.test(url.hostname)
    || req.headers.has('authorization');
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (neverCache(req, url)) return;                       // network only: the browser handles it as if no worker existed
  const page = req.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html');
  if (!page && !SHELL_PATHS.has(url.pathname)) return;    // not part of the shell: network only, never stored
  const key = page ? '/index.html' : url.pathname;
  event.respondWith(fetch(req).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
    return res;
  }).catch(() => caches.match(key).then(hit => hit || (page ? caches.match('/') : undefined))
    .then(hit => hit || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }))));
});
