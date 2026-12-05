#!/usr/bin/env python3
"""Smoke test of a deployed site (default https://staff.example.com/). Creates no users.
Checks: page loads, security headers + CSP, sign-in screen renders in production mode, Supabase reachable
(publishable key), anonymous data access blocked, mock files not deployed, no roster in public files, self-hosted
supabase-js (no CDN in the CSP), search engines kept out (robots.txt, X-Robots-Tag, noindex meta), *.pages.dev -> www,
no console errors / CSP violations, PWA manifest + service worker (static shell only)."""
import os, sys, json, urllib.request
from playwright.sync_api import sync_playwright
URL = (sys.argv[1] if len(sys.argv) > 1 else 'https://staff.example.com/').rstrip('/') + '/'
VENDOR = 'js/vendor/supabase-js-2.117.2.umd.js'
VENDOR_SRI = 'sha384-Rj26LVGvoeRVR6+mwQmFfcR3QOBEwT+ZmuCWpuiqeTzJpCs0ER4ITAWGb4Hiy3Ok'
SB, KEY = 'https://YOUR_PROJECT_REF.supabase.co', 'YOUR_SUPABASE_PUBLISHABLE_KEY'
res = []
def check(c, m): res.append(bool(c)); print(('  PASS ' if c else '  FAIL ') + m, flush=True)
UA = {'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) wct-smoke-test'}   # Cloudflare challenges the default Python-urllib UA
def get(u, h=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(u, headers={**UA, **(h or {})}), timeout=20) as r: return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read()
    except urllib.error.HTTPError as e: return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read()
s, h, body = get(URL)
check(s == 200 and b'World Class' in body, f'{URL} loads ({s})')
csp = h.get('content-security-policy', '')
check("script-src 'self' https://challenges.cloudflare.com;" in csp and "frame-src https://challenges.cloudflare.com" in csp and 'jsdelivr' not in csp and 'connect-src' in csp and 'wss://*.supabase.co' in csp and "frame-ancestors 'none'" in csp, 'CSP header present and strict; scripts only from this site (no CDN)')
check('noindex' in h.get('x-robots-tag', ''), f"X-Robots-Tag: {h.get('x-robots-tag')}")
check(b'<meta name="robots" content="noindex' in body, 'noindex meta tag in index.html')
sr, _, rb = get(URL + 'robots.txt')
check(sr == 200 and b'Disallow: /' in rb, 'robots.txt disallows everything')
for k, v in [('x-content-type-options', 'nosniff'), ('x-frame-options', 'DENY'), ('referrer-policy', 'strict-origin'), ('permissions-policy', 'camera=()'), ('cross-origin-opener-policy', 'same-origin')]:
    check(v in h.get(k, ''), f'{k}: {h.get(k)}')
check('max-age' in h.get('strict-transport-security', ''), f"HSTS: {h.get('strict-transport-security')}")
check('no-cache' in h.get('cache-control', ''), f"index.html cache-control: {h.get('cache-control')}")
s2, h2, cfg = get(URL + 'js/config.js')
check(s2 == 200 and 'no-store' in h2.get('cache-control', '') and b'sb_publishable_' in cfg and b'service_role' not in cfg.replace(b'NEVER put a service_role', b''), 'config.js: no-store, publishable key only')
s3, _, b3 = get(URL + 'js/mock-supabase.js')
check(s3 == 404 or b'WCTMock' not in b3, f'Test-mode mock file not deployed ({s3})')
s3b, _, b3b = get(URL + 'js/mock-seed.js')
check(s3b == 404 or b'WCTSeedData = {' not in b3b, f'Test roster file not deployed ({s3b})')
_, _, seedjs = get(URL + 'js/seed.js'); _, _, csv = get(URL + 'schedule-template.csv')
import re
check(b'WCTSeed' in seedjs and not re.search(rb"\[\s*'[A-Z]\. [A-Z][a-z]+'", seedjs) and not re.search(rb"'\d{1,2}:\d{2}'", seedjs), 'seed.js ships no staff roster or shift times')
check(csv.decode().strip().count('\n') == 0 and csv.startswith(b'Date,'), 'schedule-template.csv is header-only')
import hashlib, base64
sv, _, vb = get(URL + VENDOR)
check(sv == 200 and 'sha384-' + base64.b64encode(hashlib.sha384(vb).digest()).decode() == VENDOR_SRI, f'Self-hosted supabase-js served and matches its SRI hash ({sv})')
# PWA (Oct 2026): manifest, icons, service worker (static shell only; never supabase.co)
sm, hm, mb = get(URL + 'manifest.webmanifest')
try: man = json.loads(mb)
except Exception: man = {}
check(sm == 200 and man.get('display') == 'standalone' and man.get('theme_color') == '#BC2028' and len(man.get('icons', [])) >= 4 and 'manifest' in hm.get('content-type', ''), f"manifest.webmanifest valid ({sm}, {hm.get('content-type')})")
check(all(get(URL + i['src'].lstrip('/'))[0] == 200 for i in man.get('icons', [])) and get(URL + 'icons/apple-touch-icon.png')[0] == 200, 'PWA icons served')
ss, hs, swb = get(URL + 'sw.js')
check(ss == 200 and 'no-cache' in hs.get('cache-control', '') and b'supabase.co' in swb and b"req.method !== 'GET'" in swb and b'wcs-shell-' in swb and b'mock' not in swb.split(b'const SHELL')[1].split(b'];')[0], f'sw.js served (no-cache), network-only for supabase.co / non-GET, static shell list only ({ss})')
check(b'rel="manifest"' in body and b'apple-mobile-web-app-capable' in body and b'icons/apple-touch-icon.png' in body, 'index.html links the manifest + iOS home-screen tags')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
op = urllib.request.build_opener(NoRedirect)
for u in ['https://staff-example.pages.dev/', 'https://staff-example.pages.dev/?a=1']:
    try: r = op.open(urllib.request.Request(u, headers=UA), timeout=20); code, loc = r.status, r.headers.get('location')
    except urllib.error.HTTPError as e: code, loc = e.code, e.headers.get('location')
    check(code == 301 and (loc or '').startswith('https://staff.example.com/'), f'{u} -> {code} {loc}')
s4, _, _ = get(SB + '/auth/v1/settings', {'apikey': KEY})
check(s4 == 200, f'Supabase Auth reachable with the publishable key ({s4})')
s5, _, b5 = get(SB + '/rest/v1/staff?select=id', {'apikey': KEY})
check(s5 in (401, 403) or b5.strip() == b'[]', f'Anonymous read of staff blocked ({s5})')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome'); errs = []
    for w, hgt in [(1280, 900), (390, 844)]:
        pg = b.new_context(viewport={'width': w, 'height': hgt}).new_page()
        pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
        # Cloudflare's own Turnstile iframe logs an anti-devtools '%c%d' line as an error; that isn't ours.
        pg.on('console', lambda m: errs.append(f'console: {m.text}') if m.type == 'error' and 'challenges.cloudflare.com' not in (m.location or {}).get('url', '') else None)
        pg.goto(URL, wait_until='load'); pg.wait_for_selector('#login-email', timeout=20000)   # (no networkidle: the Turnstile widget keeps polling)
        ok = pg.evaluate("typeof supabase === 'object' && Auth.mock === false && !!Auth.client")
        check(ok and pg.locator('#login-submit').is_visible() and 'TEST MODE' not in pg.inner_text('body'), f'{w}px: sign-in screen renders, real supabase-js (SRI) loaded, not test mode')
        if w >= 600:
            try:
                pg.wait_for_function('() => navigator.serviceWorker.getRegistration().then(r => !!(r && r.active))', timeout=20000)
                pg.reload(wait_until='load'); pg.wait_for_selector('#login-email', timeout=20000); pg.wait_for_timeout(1500)
                keys = pg.evaluate("async () => { const out = []; for (const n of await caches.keys()) { const c = await caches.open(n); (await c.keys()).forEach(r => out.push(n + ' ' + r.url)); } return out; }")
                check(keys and all(k.startswith('wcs-shell-') for k in keys) and not any('supabase.co' in k for k in keys), f'Service worker active; cache holds only the static shell ({len(keys)} files), no Supabase responses')
            except Exception as ex:
                check(False, f'Service worker registration ({str(ex)[:100]})')
        if w < 600:
            wd = pg.evaluate('[document.documentElement.scrollWidth, innerWidth]'); check(wd[0] <= wd[1] + 1, f'Phone: no horizontal overflow {wd}')
        # CAPTCHA on: the Turnstile box is there; without a solved check the form refuses before calling the server
        pg.wait_for_selector('#login-captcha input[name="cf-turnstile-response"]', state='attached', timeout=20000)
        check(pg.locator('#login-captcha').count() == 1, f'{w}px: Turnstile "I am human" widget loads under the CSP')
        pg.fill('#login-email', 'nobody@example.com'); pg.fill('#login-password', 'not-a-real-password')
        if not pg.evaluate("(document.querySelector('#login-captcha input[name=\"cf-turnstile-response\"]') || {}).value"):
            pg.click('#login-submit'); pg.wait_for_selector('.auth-msg', timeout=20000); t = pg.inner_text('.auth-msg')
            check('human' in t, f'{w}px: sign-in without a solved check is stopped with a clear message ({t.strip()!r})')
    import urllib.request, urllib.error
    rq = urllib.request.Request('https://YOUR_PROJECT_REF.supabase.co/auth/v1/token?grant_type=password', data=json.dumps({'email': 'nobody@example.com', 'password': 'not-a-real-password'}).encode(),
                                headers={'apikey': 'YOUR_SUPABASE_PUBLISHABLE_KEY', 'Content-Type': 'application/json'}, method='POST')
    try: urllib.request.urlopen(rq, timeout=20); code, body = 200, ''
    except urllib.error.HTTPError as e: code, body = e.code, e.read().decode()[:200]
    check(code == 400 and 'captcha' in body, f'Supabase Auth refuses password sign-in without a CAPTCHA token ({code})')
    errs = [e for e in errs if '400' not in e and 'Failed to load resource' not in e]
    check(not errs, f'No console errors / CSP violations ({errs[:4]})')
    b.close()
print(f'\n{sum(res)}/{len(res)} checks passed'); sys.exit(0 if all(res) else 1)
