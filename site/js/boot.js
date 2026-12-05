/* Entry point (kept out of index.html so the Content-Security-Policy needs no inline scripts). */
(function () {
  'use strict';
  // One address only: the Cloudflare default (*.pages.dev) goes to the real domain. The Pages Function
  // (functions/_middleware.js) does this with a 301 on the server; this is the fallback for any path it skips.
  const canonical = (window.WCT_CONFIG && window.WCT_CONFIG.SITE_URL) || '';
  if (canonical && /\.pages\.dev$/i.test(location.hostname)) { location.replace(canonical.replace(/\/$/, '') + location.pathname + location.search + location.hash); return; }
  const local = location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const mock = local && /[?&]mock=1\b/.test(location.search);   // test mode never works on the real site
  window.Auth.start({ cfg: window.WCT_CONFIG || {}, mock });
  // PWA (Oct 2026): static-shell service worker (sw.js never caches Supabase or staff data). Not in test mode.
  if (!mock && 'serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(r => { swReg = r; }).catch(e => console.warn('Service worker not registered', e)); });
  }
  // UPDATE CHECK (Oct 13 2026). An open tab, or a home-screen app resumed from the background, keeps running the
  // JS it loaded until the page is reloaded, so after a deploy it could keep saving old point values. On focus /
  // becoming visible / every 10 minutes we read the deployed version (sw.js VERSION, never cached) and, if it differs
  // from this page's BUILD, reload. We never reload over an open dialog or a field being typed in: then we show a
  // "Reload" toast and try again at the next check. Keep BUILD equal to VERSION in sw.js on every release.
  const BUILD = '2026-11-02.3';
  let swReg = null, lastCheck = 0, nagged = false, reloading = false;
  const busy = () => document.body.classList.contains('modal-open') ||
    (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
  function applyUpdate() {
    if (reloading) return;
    if (!busy()) { reloading = true; location.reload(); return; }
    if (!nagged && window.UI && UI.toast) { nagged = true; UI.toast('A new version of the dashboard is ready.', { action: 'Reload', onAction: () => { reloading = true; location.reload(); } }); }
  }
  function checkForUpdate(force) {
    if (mock || location.protocol === 'file:' || document.visibilityState === 'hidden') return;
    const now = Date.now(); if (!force && now - lastCheck < 60000) return; lastCheck = now;
    if (swReg) swReg.update().catch(() => {});
    fetch('/sw.js', { cache: 'no-store', credentials: 'same-origin' }).then(r => r.ok ? r.text() : '').then(t => {
      const m = /const VERSION = '([^']+)'/.exec(t || '');
      if (m && m[1] !== BUILD) applyUpdate();
    }).catch(() => {});
  }
  window.WCT_BUILD = BUILD;
  document.addEventListener('visibilitychange', () => checkForUpdate(false));
  window.addEventListener('focus', () => checkForUpdate(false));
  window.addEventListener('pageshow', e => { if (e.persisted) checkForUpdate(true); });   // restored from back/forward cache
  setInterval(() => checkForUpdate(true), 10 * 60 * 1000);
})();
