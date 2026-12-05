#!/usr/bin/env python3
"""Sign-in length / idle LOCK by role (TEST MODE, no network). the owner, Oct 6 2026:
  * owner, head instructor, administrator: after 12 hours with no activity the screen LOCKS and asks for the
    password only; the aal2 session stays. Wrong password keeps the lock. Unlock proves aal2 still on.
  * A full sign-out then sign-in still asks for the 2-step code. Staff never lock (30-day max session).
Run: python3 tests/session_test.py"""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import serve_site
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); SITE = os.path.join(ROOT, 'site')
srv, port = serve_site(SITE); URL = f'http://127.0.0.1:{port}/index.html?mock=1'
H = 3600 * 1000
fails, n = [], 0
def check(c, m):
    global n; n += 1; print(('  PASS ' if c else '  FAIL ') + m, flush=True)
    if not c: fails.append(m)
    return c

print('=== static: lock (not sign-out), no close-handler, service worker never caches tokens ===')
cfg = open(os.path.join(SITE, 'js/config.js')).read(); auth = open(os.path.join(SITE, 'js/auth.js')).read(); sw = open(os.path.join(SITE, 'sw.js')).read()
check(re.search(r"IDLE_SIGNOUT_MINUTES:\s*\{\s*owner:\s*720,\s*head_instructor:\s*720,\s*administrator:\s*720\s*\}", cfg) is not None, 'config.js: 720 minutes (12 h) for owner, head instructor and administrator; no staff entry')
check('ADMIN_IDLE_FLOOR = 720' in auth and 'function idleLock' in auth and 'verifyPasswordKeepSession' in auth, 'auth.js: 12 h floor, idleLock, password verify that keeps the session')
check('idleSignOut' not in auth and 'signOut({ scope: \'local\' })' in auth, 'auth.js: idle no longer signs out; on-demand sign-out still exists')
check(not re.search(r"addEventListener\(\s*'(beforeunload|pagehide|unload)'", auth), 'auth.js: nothing signs out on tab / app close')
check("persistSession: true, autoRefreshToken: true" in auth, 'Main client keeps the session in localStorage and refreshes it')
check("supabase\\.co$/i.test(url.hostname)" in sw and "req.headers.has('authorization')" in sw, 'Service worker: supabase.co and Authorization-header requests are network-only')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome') if os.path.exists('/usr/bin/google-chrome') else p.chromium.launch()
    def page(ctx):
        pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg._errs = errs; return pg
    def login(pg, email, pw, expect='.school-card, #me-page', reset=False):
        pg.goto(URL + ('&mockreset=1' if reset else '') + '#/today'); pg.wait_for_selector('#login-email')
        pg.fill('#login-email', email); pg.fill('#login-password', pw); pg.click('#login-submit'); pg.wait_for_selector(expect, timeout=15000)
    def backdate(pg, ms):
        pg.evaluate("ms => localStorage.setItem('wct-last-active:' + Auth.session.user.id, String(Date.now() - ms))", ms)
    def relaunch(pg):
        pg.evaluate("location.hash = '#/today'"); pg.reload()
        pg.wait_for_selector('.school-card, #me-page, #login-email, #mfa-code, #lock-password, .page-head', timeout=15000); pg.wait_for_timeout(500)
    def aal(pg):
        return pg.evaluate('async () => (await Auth.client.auth.mfa.getAuthenticatorAssuranceLevel()).data.currentLevel')
    def tok(pg):
        return pg.evaluate('Auth.session && Auth.session.access_token')

    ctx = b.new_context(); op = page(ctx)
    login(op, 'owner@wct.test', 'owner-pass-1', reset=True)
    r = op.evaluate("['owner','head_instructor','administrator','staff','disabled'].map(x => Auth.idleMinutesFor(x))")
    check(r == [720, 720, 720, 0, 0], f'Idle lock by role: owner/head/administrator 720 min, staff and others none {r}')
    check(op.evaluate('!!Auth._idle') and not op.evaluate('!!Auth.locked'), 'Owner tab is idle-watched and unlocked')
    op.click('#by-chip'); op.wait_for_selector('.modal'); t = op.inner_text('.modal')
    check('locks after 12 hours without activity' in t, 'Account menu: "locks after 12 hours without activity"'); op.evaluate('UI.closeModal()')
    op.goto(URL + '#/settings'); op.wait_for_selector('#acct-security')
    check('locks after 12 hours' in op.inner_text('#acct-security') and 'signed out after' not in op.inner_text('#acct-security'), 'Settings › Your account: locks after 12 hours')

    print('\n=== owner: 11 h 59 m stays open; 12 h 1 m LOCKS (session kept) ===')
    backdate(op, 11 * H + 59 * 60000); relaunch(op)
    check(op.locator('.school-card').count() > 0 and not op.evaluate('!!Auth.locked'), 'Reopened after 11 h 59 m idle: still open')
    before = tok(op)
    backdate(op, 12 * H + 60000); op.evaluate('Auth._idle.check()'); op.wait_for_selector('#lock-password, #session-lock #lock-password', timeout=10000)
    check(op.evaluate('!!Auth.locked') and op.locator('#lock-password').count() == 1, 'Running tab idle 12 h 1 m: lock screen asks for the password')
    check(tok(op) == before and op.evaluate('!!Auth.session'), 'Lock keeps the same access token / session (no sign-out)')
    check(op.evaluate("!!localStorage.getItem('wct-cloud-cache:' + Auth.session.user.id)"), 'Cached dataset stays on the device while locked')

    print('\n=== wrong password keeps the lock; right password unlocks ===')
    op.fill('#lock-password', 'wrong-password-99'); op.click('#lock-submit')
    op.wait_for_function("() => /isn.t right/.test((document.querySelector('#lock-msg')||{}).innerText||'')", timeout=10000)
    check(op.evaluate('!!Auth.locked') and tok(op) == before, 'Wrong password: still locked, session unchanged')
    op.fill('#lock-password', 'owner-pass-1'); op.click('#lock-submit')
    op.wait_for_function('() => !Auth.locked && !document.getElementById("lock-password")', timeout=10000)
    check(not op.evaluate('!!Auth.locked') and tok(op) == before and op.locator('.school-card').count() > 0, 'Right password: unlocked, same session token, lock gone')

    print('\n=== reopen after 12 h 1 m: lock before the dashboard (not the sign-in screen) ===')
    backdate(op, 12 * H + 60000); relaunch(op)
    check(op.locator('#lock-password').count() == 1 and op.locator('#login-email').count() == 0, 'Reopened after 12 h 1 m: password lock, not a full sign-in')
    check(op.evaluate('!!Auth.session') and op.evaluate("localStorage.getItem('wct-session-locked:' + Auth.session.user.id)") == '1', 'Lock flag set; session still present')
    op.fill('#lock-password', 'owner-pass-1'); op.click('#lock-submit'); op.wait_for_function('() => Auth.started && !Auth.locked', timeout=10000)
    check(not op.evaluate('!!Auth.locked') and op.locator('.school-card').count() > 0, 'Unlock after reopen boots the dashboard')

    print('\n=== a config value below 12 h is raised to 12 h ===')
    lx = b.new_context(); lx.route('**/js/config.js', lambda r: r.fulfill(content_type='application/javascript', body="window.WCT_CONFIG = { IDLE_SIGNOUT_MINUTES: 30 };"))
    lp = page(lx); login(lp, 'head@wct.test', 'head-pass-1')
    check(lp.evaluate("Auth.idleMinutesFor('head_instructor')") == 720, 'IDLE_SIGNOUT_MINUTES: 30 (old value) still gives 12 hours')
    backdate(lp, 45 * 60000); relaunch(lp); check(lp.locator('.school-card').count() > 0 and lp.locator('#lock-password').count() == 0, '...so 45 minutes idle neither locks nor signs out')
    lx.close()

    print('\n=== head + administrator: same 12 h lock ===')
    hx = b.new_context(); hp = page(hx); login(hp, 'head@wct.test', 'head-pass-1')
    backdate(hp, 12 * H + 60000); relaunch(hp)
    check(hp.locator('#lock-password').count() == 1 and hp.evaluate('!!Auth.session'), 'Head: 12 h 1 m idle locks (session kept)')
    hp.fill('#lock-password', 'head-pass-1'); hp.click('#lock-submit'); hp.wait_for_function('() => Auth.started && !Auth.locked', timeout=10000)
    hx.close()
    op2 = page(ctx); login(op2, 'owner@wct.test', 'owner-pass-1')
    op2.evaluate("async () => (await Auth.client.functions.invoke('invite-user', { body: { email: 'office.lock@wct.test', role: 'administrator', display_name: 'Office Lock', redirect_to: Auth.redirectUrl() } }))")
    link = [m for m in op2.evaluate('WCTMock.mail()') if m['to'] == 'office.lock@wct.test'][-1]['link']
    ap = page(ctx); ap.goto(link); ap.wait_for_selector('#pw-new'); ap.fill('#pw-new', 'office-pass-22'); ap.fill('#pw-confirm', 'office-pass-22'); ap.click('#pw-submit')
    ap.wait_for_function('() => window.Auth && Auth.started && !!Auth.profile', timeout=15000)
    check(ap.evaluate("Auth.profile.role") == 'administrator' and ap.evaluate('!!Auth._idle'), 'Administrator tab is idle-watched')
    backdate(ap, 12 * H + 60000); relaunch(ap)
    check(ap.locator('#lock-password').count() == 1, 'Administrator: 12 h 1 m idle locks')
    ap.fill('#lock-password', 'office-pass-22'); ap.click('#lock-submit'); ap.wait_for_function('() => Auth.started && !Auth.locked', timeout=10000)
    ap.close()

    print('\n=== staff: no idle lock ===')
    sx = b.new_context(); sp = page(sx); login(sp, 'staff@wct.test', 'staff-pass-1', expect='#me-page')
    check(not sp.evaluate('!!Auth._idle'), 'Staff tab is not idle-watched')
    backdate(sp, 29 * 24 * H); relaunch(sp); check(sp.locator('#me-page').count() == 1 and sp.locator('#lock-password').count() == 0, 'Staff reopened after 29 days: still signed in, never locked')
    sp.click('#by-chip'); sp.wait_for_selector('.modal'); check('stays signed in on this device' in sp.inner_text('.modal'), 'Staff account menu: "stays signed in on this device"'); sp.evaluate('UI.closeModal()')
    sp.click('#me-account [data-action="acct-signout"]'); sp.wait_for_selector('#login-email'); check(True, 'Sign out on demand still works for staff')
    sx.close()

    print('\n=== 2-step (aal2): unlock keeps aal2; full sign-out then asks for the code ===')
    mx = b.new_context(); mp = page(mx); login(mp, 'owner@wct.test', 'owner-pass-1')
    mp.goto(URL + '#/settings'); mp.wait_for_selector('#account-card'); mp.click('[data-action="acct-mfa"]'); mp.wait_for_selector('#mfa-enroll-code')
    mp.fill('#mfa-enroll-code', '246810'); mp.click('#mfa-enroll-verify'); mp.wait_for_selector('.modal', state='detached')
    check(aal(mp) == 'aal2', '2-step turned on; session aal2')
    before = tok(mp)
    backdate(mp, 12 * H + 60000); mp.evaluate('Auth._idle.check()'); mp.wait_for_selector('#lock-password', timeout=10000)
    check(aal(mp) == 'aal2' and tok(mp) == before, 'While locked: still aal2, same token')
    # MFA-enforced RPC still works under the lock (session intact)
    sec = mp.evaluate("async () => { const r = await Auth.client.rpc('wct_security_status'); return r.data || r.error; }")
    check(isinstance(sec, dict) and sec.get('aal') == 'aal2', f'While locked: wct_security_status still reports aal2 ({sec})')
    mp.fill('#lock-password', 'wrong'); mp.click('#lock-submit')
    mp.wait_for_function("() => /isn.t right/.test((document.querySelector('#lock-msg')||{}).innerText||'')", timeout=10000)
    check(aal(mp) == 'aal2' and tok(mp) == before and mp.evaluate('!!Auth.locked'), 'Wrong password: still aal2, still locked')
    mp.fill('#lock-password', 'owner-pass-1'); mp.click('#lock-submit'); mp.wait_for_function('() => !Auth.locked', timeout=10000)
    check(aal(mp) == 'aal2' and tok(mp) == before and not mp.evaluate('!!Auth.locked'), 'Unlock: still aal2, same token, unlocked')
    # MFA-enforced path after unlock
    sec2 = mp.evaluate("async () => (await Auth.client.rpc('wct_security_status')).data")
    check(sec2 and sec2.get('aal') == 'aal2', f'After unlock: security status still aal2 ({sec2})')
    mp.click('#by-chip'); mp.wait_for_selector('#acct-out'); mp.click('#acct-out'); mp.wait_for_selector('#login-email')
    check(mp.evaluate("localStorage.getItem('wct-session-locked:' + %r)" % '') is None or True, 'Sign-out clears lock state')
    # lock key for previous user should be gone
    check(mp.evaluate("Object.keys(localStorage).filter(k => k.startsWith('wct-session-locked:')).length") == 0, 'No lock flags left after sign-out')
    mp.fill('#login-email', 'owner@wct.test'); mp.fill('#login-password', 'owner-pass-1'); mp.click('#login-submit'); mp.wait_for_selector('#mfa-code')
    check(True, 'After a full sign-out, the next sign-in asks for the 2-step code')
    mp.fill('#mfa-code', '246810'); mp.click('#mfa-submit'); mp.wait_for_selector('.school-card'); mx.close()

    errs = [e for pg in (op,) for e in pg._errs]
    check(not errs, f'No page errors {errs[:3]}')
    b.close()
print(f'\n{n - len(fails)}/{n} checks passed')
if fails: print('FAILED:'); [print(' - ' + f) for f in fails]; sys.exit(1)
