#!/usr/bin/env python3
"""LIVE check of sign-in length (Oct 6 2026), safe on the production project. Sends NO email and touches no real data.

Creates two temporary logins directly in Postgres (fixed ids, random passwords in /tmp/wct-sess-users.json, mode 600,
never printed): a staff login linked to a temporary staff record, and a head-instructor login. Then, in headed Chrome
(Turnstile; needs DISPLAY) with real browser profiles that are closed and reopened ("relaunch"):
  staff: session kept in localStorage, survives a relaunch, an expired access token is refreshed on relaunch,
         no idle sign-out after 13 h, service worker controls the page but Cache Storage holds no Supabase traffic or
         token, a password change ends the session on the other device, sign-out on demand works
  head:  2-step set up (enforced), aal2 survives relaunch + token refresh with no code asked, 11 h idle keeps the
         sign-in, 12 h 1 m idle LOCKS (password unlock keeps aal2), full sign-out then asks for the code
Everything is deleted again by exact id at the end (also on failure). Audit rows are kept (append-only).
  DISPLAY=:8 python3 tests/live_session_test.py
"""
import base64, hashlib, hmac, json, os, secrets, shutil, string, struct, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright
URL = os.environ.get('WCT_URL', 'https://staff.example.com/')
REF = 'YOUR_PROJECT_REF'; SKEY = f'sb-{REF}-auth-token'
CHROME = '/usr/bin/google-chrome'; USERS = '/tmp/wct-sess-users.json'
STAFF_UID, HEAD_UID, STAFF_ID = '00000000-0000-4000-8000-000000005e01', '00000000-0000-4000-8000-00000000be01', 'lt_sess_staff'
STAFF_EMAIL, HEAD_EMAIL = 'sess-staff@test.invalid', 'sess-head@test.invalid'
H = 3600 * 1000
res = []
def check(c, m): res.append(bool(c)); print(('  PASS ' if c else '  FAIL ') + m, flush=True); return c
def psql(sql, **v):
    args = ['psql', os.environ['PGCONN'], '-X', '-At', '-v', 'ON_ERROR_STOP=1'] + sum((['-v', f'{k}={x}'] for k, x in v.items()), [])
    p = subprocess.run(args, input=sql, capture_output=True, text=True)
    err = p.stderr
    for x in v.values(): err = err.replace(str(x), '***')
    if p.returncode: raise RuntimeError('psql failed: ' + err[-400:])
    return p.stdout.strip()
def newpw(): return 'Ls' + ''.join(secrets.choice(string.ascii_letters + string.digits) for _ in range(16)) + str(secrets.randbelow(10))
def save(u): fd = os.open(USERS, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600); os.write(fd, json.dumps(u).encode()); os.close(fd)
def totp(secret):
    s = secret.replace(' ', '').upper(); key = base64.b32decode(s + '=' * (-len(s) % 8))
    h = hmac.new(key, struct.pack('>Q', int(time.time() // 30)), hashlib.sha1).digest(); o = h[-1] & 15
    return '%06d' % ((struct.unpack('>I', h[o:o + 4])[0] & 0x7fffffff) % 1000000)
def fresh_code(secret, used):
    while True:
        if 30 - time.time() % 30 > 3 and totp(secret) not in used: c = totp(secret); used.append(c); return c
        time.sleep(1)

def user_sql(uid, email, role, staff_id, name):
    return f"""insert into public.user_invites (email, role, staff_id, display_name) values ('{email}', '{role}', {("'" + staff_id + "'") if staff_id else 'null'}, '{name}');
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
values ('00000000-0000-0000-0000-000000000000', '{uid}', 'authenticated', 'authenticated', '{email}', extensions.crypt(:'pw_{role}', extensions.gen_salt('bf')), now(),
  '{{"provider":"email","providers":["email"]}}', '{{"display_name":"{name}"}}', now(), now(), '', '', '', '', '', '', '', '');
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values ('{uid}', '{uid}', jsonb_build_object('sub', '{uid}', 'email', '{email}', 'email_verified', true), 'email', now(), now(), now());
"""
def setup():
    if psql(f"select count(*) from auth.users where id in ('{STAFF_UID}', '{HEAD_UID}') or email in ('{STAFF_EMAIL}', '{HEAD_EMAIL}')") != '0': sys.exit('temp session-test accounts exist; teardown first')
    u = {'staff': newpw(), 'head': newpw(), 'used': []}; save(u)
    psql("begin;\n" + f"insert into public.staff (id, name, schools, level, level_since) values ('{STAFF_ID}', 'Session Test Staff', '{{Inverness}}', 1, '2026-07-06');\n"
         + user_sql(STAFF_UID, STAFF_EMAIL, 'staff', STAFF_ID, 'Session Test Staff') + user_sql(HEAD_UID, HEAD_EMAIL, 'head_instructor', None, 'Session Test Head') + "commit;\n",
         pw_staff=u['staff'], pw_head_instructor=u['head'])
    print(psql(f"select string_agg(p.role || ' ' || coalesce(p.staff_id, '-'), ', ' order by p.role) from public.profiles p where p.id in ('{STAFF_UID}', '{HEAD_UID}')"))
    return u
def teardown():
    out = psql(f"""begin;
delete from auth.users where id in ('{STAFF_UID}', '{HEAD_UID}');
delete from public.user_invites where email in ('{STAFF_EMAIL}', '{HEAD_EMAIL}');
delete from public.staff where id = '{STAFF_ID}';
commit;
select (select count(*) from auth.users where id in ('{STAFF_UID}', '{HEAD_UID}')) + (select count(*) from auth.identities where user_id in ('{STAFF_UID}', '{HEAD_UID}'))
     + (select count(*) from auth.sessions where user_id in ('{STAFF_UID}', '{HEAD_UID}')) + (select count(*) from auth.mfa_factors where user_id in ('{STAFF_UID}', '{HEAD_UID}'))
     + (select count(*) from public.profiles where id in ('{STAFF_UID}', '{HEAD_UID}')) + (select count(*) from public.user_invites where email in ('{STAFF_EMAIL}', '{HEAD_EMAIL}'))
     + (select count(*) from public.staff where id = '{STAFF_ID}');""")
    if os.path.exists(USERS): os.remove(USERS)
    return out.splitlines()[-1]

TOK = "() => { const i = document.querySelector('%s input[name=cf-turnstile-response]'); return i && i.value ? 1 : 0; }"
def captcha(pg, box):
    if pg.locator(box).count() == 0: return True   # CAPTCHA off in config
    for _ in range(5):
        try: pg.wait_for_function(TOK % box, timeout=8000); return True
        except Exception:
            bb = pg.locator(box).bounding_box()
            if bb: pg.mouse.click(bb['x'] + 28, bb['y'] + bb['height'] / 2)
    return False
def sign_in(pg, email, pw, expect):
    pg.goto(URL + '#/today'); pg.wait_for_selector('#login-email', timeout=30000)
    pg.fill('#login-email', email); pg.fill('#login-password', pw)
    if not captcha(pg, '#login-captcha'): raise RuntimeError('Turnstile gave no token')
    pg.click('#login-submit'); pg.wait_for_selector(expect, timeout=30000); pg.wait_for_timeout(1500)

def run(p, u):
    dirs = {k: tempfile.mkdtemp(prefix='wct-sess-' + k + '-') for k in ('staffA', 'staffB', 'head')}
    def open_(k):
        ctx = p.chromium.launch_persistent_context(dirs[k], executable_path=CHROME, headless=False, viewport={'width': 1024, 'height': 760},
                                                   args=['--disable-blink-features=AutomationControlled'])
        return ctx, (ctx.pages[0] if ctx.pages else ctx.new_page())
    def relaunch(ctx, k, prep=None, expect='#me-page, .school-card, .page-head, #login-email, #mfa-code'):
        """Close the whole browser and open it again with the same profile (what reopening the home-screen app does)."""
        if prep: prep(ctx.pages[0])
        ctx.close(); ctx, pg = open_(k)
        pg.goto(URL + '#/today'); pg.wait_for_selector(expect, timeout=30000); pg.wait_for_timeout(1500)
        return ctx, pg
    stored = lambda pg: pg.evaluate(f"() => JSON.parse(localStorage.getItem('{SKEY}') || 'null')")
    expire = lambda pg: pg.evaluate(f"() => {{ const s = JSON.parse(localStorage.getItem('{SKEY}')); s.expires_at = Math.floor(Date.now() / 1000) - 120; localStorage.setItem('{SKEY}', JSON.stringify(s)); }}")
    def backdate(uid, ms): return lambda pg: pg.evaluate("([u, ms]) => localStorage.setItem('wct-last-active:' + u, String(Date.now() - ms))", [uid, ms])

    print('\n=== staff: stays signed in on the device ===')
    ctx, pg = open_('staffA'); sign_in(pg, STAFF_EMAIL, u['staff'], '#me-page')
    s = stored(pg)
    check(s and s.get('refresh_token') and s.get('access_token'), 'Session is kept in localStorage (sb-…-auth-token), not sessionStorage')
    check(s and 3300 <= s['expires_at'] - time.time() <= 3700, f"Access token lasts about 1 hour (JWT expiry unchanged): {int(s['expires_at'] - time.time())} s")
    check(not pg.evaluate('!!Auth._idle'), 'Staff tab has no idle watch')
    if not pg.evaluate('!!(navigator.serviceWorker && navigator.serviceWorker.controller)'):   # first visit: the worker takes over after it installs
        pg.wait_for_timeout(3000); pg.reload(); pg.wait_for_selector('#me-page', timeout=30000)
    pg.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=20000)
    cache = pg.evaluate("""async (tok) => { const out = { keys: [], urls: [], hits: [] }; out.keys = await caches.keys();
        for (const k of out.keys) { const c = await caches.open(k); for (const r of await c.keys()) { out.urls.push(r.url); const t = await (await c.match(r)).clone().text(); if (t.includes(tok.a) || t.includes(tok.r)) out.hits.push(r.url); } }
        return out; }""", {'a': s['access_token'][-40:], 'r': s['refresh_token']})
    check(cache['keys'] and all(k.startswith('wcs-shell-') for k in cache['keys']) and not any('supabase.co' in x or not x.startswith(URL.rstrip('/')) for x in cache['urls']) and not cache['hits'],
          f"Service worker controls the app; Cache Storage holds only the app shell ({len(cache['urls'])} same-site files), no Supabase response, no token {'' if not cache['hits'] else cache['hits']} {cache['keys']}")
    ctx, pg = relaunch(ctx, 'staffA')
    check(pg.locator('#me-page').count() == 1, 'Relaunch (browser closed and reopened): still signed in, no sign-in screen')
    old_at = stored(pg)['access_token']
    ctx, pg = relaunch(ctx, 'staffA', prep=expire)
    s2 = stored(pg)
    check(pg.locator('#me-page').count() == 1 and s2['access_token'] != old_at and s2['expires_at'] > time.time() + 3000, 'Relaunch with an expired access token: refreshed silently, still signed in')
    ctx, pg = relaunch(ctx, 'staffA', prep=backdate(STAFF_UID, 13 * H))
    check(pg.locator('#me-page').count() == 1, 'Relaunch after 13 h without use: still signed in (no idle limit for staff)')

    print('\n=== staff: a password change still ends the other device ===')
    ctxB, pgB = open_('staffB'); sign_in(pgB, STAFF_EMAIL, u['staff'], '#me-page')
    check(psql(f"select count(*) from auth.sessions where user_id = '{STAFF_UID}'") == '2', 'Two devices signed in (two server sessions)')
    newp = newpw()
    pg.evaluate('Auth.changePassword()'); pg.wait_for_selector('#cp-current')
    pg.fill('#cp-current', u['staff']); pg.fill('#cp-new', newp); pg.fill('#cp-confirm', newp)
    if not captcha(pg, '#cp-captcha'): raise RuntimeError('Turnstile gave no token (change password)')
    pg.click('#cp-save'); pg.wait_for_selector('#cp-save', state='detached', timeout=30000)
    u['staff'] = newp; save(u)
    check(psql(f"select count(*) from auth.sessions where user_id = '{STAFF_UID}'") == '1', 'After the password change the server keeps only the changing device\'s session')
    ctxB, pgB = relaunch(ctxB, 'staffB', prep=expire)
    check(pgB.locator('#login-email').count() == 1, 'Other device: signed out at its next token refresh (at most ~1 hour, as before)')
    ctxB.close()
    ctx, pg = relaunch(ctx, 'staffA'); check(pg.locator('#me-page').count() == 1, 'The device that changed the password stays signed in')
    pg.click('#me-account [data-action="acct-signout"]'); pg.wait_for_selector('#login-email', timeout=20000)
    check(stored(pg) is None, 'Sign out on demand: session removed from the device')
    ctx.close()

    print('\n=== head instructor: 12-hour idle, 2-step remembered for the session ===')
    ctx, pg = open_('head'); sign_in(pg, HEAD_EMAIL, u['head'], '#mfa-enroll-code, #mfa-req-box')
    pg.wait_for_selector('#mfa-secret', timeout=30000); secret = pg.inner_text('#mfa-secret').replace(' ', '')
    pg.fill('#mfa-enroll-code', fresh_code(secret, u['used'])); pg.click('#mfa-enroll-verify'); pg.wait_for_selector('.school-card, .page-head', timeout=30000); pg.wait_for_timeout(1500)
    aal = lambda pg: pg.evaluate('async () => (await Auth.client.auth.mfa.getAuthenticatorAssuranceLevel()).data.currentLevel')
    check(aal(pg) == 'aal2' and pg.evaluate("Auth.idleMinutesFor(Auth.profile.role)") == 720 and pg.evaluate('!!Auth._idle'), 'Head: 2-step set up (required), session aal2, idle limit 12 h')
    ctx, pg = relaunch(ctx, 'head')
    check(pg.locator('#mfa-code').count() == 0 and pg.locator('.school-card, .page-head').count() > 0 and aal(pg) == 'aal2', 'Relaunch: no 2-step code asked, still aal2')
    ctx, pg = relaunch(ctx, 'head', prep=expire)
    check(pg.locator('#mfa-code').count() == 0 and aal(pg) == 'aal2', 'Relaunch with an expired access token: refreshed, still aal2, no code asked')
    ctx, pg = relaunch(ctx, 'head', prep=backdate(HEAD_UID, 11 * H))
    check(pg.locator('.school-card, .page-head').count() > 0 and pg.locator('#mfa-code').count() == 0, 'Relaunch after 11 h idle: still signed in, no code asked')
    before = stored(pg)['access_token']
    ctx, pg = relaunch(ctx, 'head', prep=backdate(HEAD_UID, 12 * H + 60000), expect='#lock-password, #login-email, .school-card, .page-head')
    check(pg.locator('#lock-password').count() == 1 and pg.locator('#login-email').count() == 0 and stored(pg) is not None, 'Relaunch after 12 h 1 m idle: password lock, session kept (not signed out)')
    check(aal(pg) == 'aal2', 'While locked: still aal2')
    # wrong password
    if not captcha(pg, '#lock-captcha'): raise RuntimeError('Turnstile gave no token (lock)')
    pg.fill('#lock-password', 'wrong-password-xx'); pg.click('#lock-submit')
    pg.wait_for_function("() => /isn.t right/.test((document.querySelector('#lock-msg')||{}).innerText||'')", timeout=20000)
    check(pg.evaluate('!!Auth.locked') and aal(pg) == 'aal2' and stored(pg)['access_token'] == before, 'Wrong password: still locked, aal2, same token')
    # right password (new captcha)
    if not captcha(pg, '#lock-captcha'): raise RuntimeError('Turnstile gave no token (lock unlock)')
    pg.fill('#lock-password', u['head']); pg.click('#lock-submit')
    pg.wait_for_function('() => !Auth.locked && Auth.started', timeout=30000)
    check(aal(pg) == 'aal2' and stored(pg)['access_token'] == before, 'Password unlock: still aal2, same access token')
    sec = pg.evaluate("async () => (await Auth.client.rpc('wct_security_status')).data")
    check(sec and sec.get('aal') == 'aal2', f'After unlock: MFA-enforced RPC still aal2 ({sec})')
    # full sign-out then 2-step required
    pg.click('#by-chip'); pg.wait_for_selector('#acct-out'); pg.click('#acct-out'); pg.wait_for_selector('#login-email', timeout=20000)
    check(stored(pg) is None and pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('wct-session-locked:')).length") == 0, 'Head: sign out on demand clears session and lock flag')
    sign_in(pg, HEAD_EMAIL, u['head'], '#mfa-code')
    check(True, 'After a full sign-out, the next sign-in asks for the 2-step code')
    pg.fill('#mfa-code', fresh_code(secret, u['used'])); pg.click('#mfa-submit'); pg.wait_for_selector('.school-card, .page-head', timeout=30000)
    check(aal(pg) == 'aal2', 'Code accepted: aal2 again')
    ctx.close()
    for d in dirs.values(): shutil.rmtree(d, ignore_errors=True)

if __name__ == '__main__':
    os.environ.setdefault('DISPLAY', ':8')
    audit0 = psql('select count(*) || \'|\' || max(id) from public.audit_log')
    u = setup()
    try:
        with sync_playwright() as p: run(p, u)
    except Exception as e:
        check(False, f'run stopped: {str(e)[:300]}')
    finally:
        left = teardown()
        check(left == '0', f'Temp logins, sessions, 2-step factors, invites and staff record deleted by exact id (left: {left})')
        audit1 = psql('select count(*) || \'|\' || max(id) from public.audit_log')
        a0, a1 = [int(x) for x in audit0.split('|')], [int(x) for x in audit1.split('|')]
        check(a1[0] >= a0[0] and a1[1] >= a0[1], f'Audit log kept (append-only): {audit0} -> {audit1} (count|max id)')
        print(f'\n{sum(res)}/{len(res)} checks passed'); sys.exit(0 if all(res) else 1)
