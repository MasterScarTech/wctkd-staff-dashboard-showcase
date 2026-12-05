#!/usr/bin/env python3
"""Live check of "2-step login required" (wct_security.mfa_enforced = true). Sends NO email.
Needs the temp accounts from `live_security_test.py setup` and a display (headed Chrome for the Turnstile CAPTCHA).
The temp owner enrolls a TOTP factor (codes from pyotp); the temp head has none. Everything it makes is removed by
`live_security_test.py teardown` (users -> factors, sessions, profiles cascade) plus `cleanup` of its audit rows.
  python3 tests/live_security_test.py setup && DISPLAY=:8 python3 tests/live_mfa_test.py && python3 tests/live_security_test.py teardown
"""
import json, sys, time
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import live_security_test as L
import pyotp
from playwright.sync_api import sync_playwright
check, api, sql, q = L.check, L.api, L.sql, L.q
SID = 'st_lt_mfa'
TOK = "() => { const i = document.querySelector('#login-captcha input[name=cf-turnstile-response]'); return i && i.value ? 1 : 0; }"

def browser_signin(b, email, pw, expect):
    """Sign in on the live site (real Turnstile token). Returns (access_token, screen) where screen is what the app shows."""
    ctx = b.new_context(viewport={'width': 1024, 'height': 760}); pg = ctx.new_page()
    try:
        pg.goto(L.URL + '#/today'); pg.wait_for_selector('#login-captcha')
        for _ in range(4):
            try: pg.wait_for_function(TOK, timeout=8000); break
            except Exception:
                bb = pg.locator('#login-captcha').bounding_box()
                if bb: pg.mouse.click(bb['x'] + 28, bb['y'] + bb['height'] / 2)
        pg.fill('#login-email', email); pg.fill('#login-password', pw); pg.click('#login-submit')
        pg.wait_for_selector(expect, timeout=30000)
        screen = 'code' if pg.locator('#mfa-code').count() else 'setup' if pg.locator('#mfa-req-box').count() else 'dashboard' if pg.locator('.school-card, #me-page').count() else '?'
        return pg.evaluate('Auth.session.access_token'), screen, pg.locator('.school-card').count() == 0
    finally: ctx.close()

def rest(method, path, tok, body=None):
    import urllib.request, urllib.error
    h = {'apikey': L.KEY, 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok, 'Prefer': 'return=representation'}
    r = urllib.request.Request(L.SB + '/rest/v1/' + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
    try:
        with urllib.request.urlopen(r, timeout=20) as x: return x.status, json.loads(x.read() or b'null')
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw or b'null')
        except Exception: return e.code, raw.decode()[:200]

def aal(tok):
    import base64
    p = tok.split('.')[1]; return json.loads(base64.urlsafe_b64decode(p + '=' * (-len(p) % 4))).get('aal')

def main():
    u = L.load()
    check(sql('select mfa_enforced from public.wct_security') == 't', '2-step switch is ON in the database')
    staff_row = {'id': SID, 'name': 'LIVETEST MFA', 'archived': True}
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=L.CHROME, headless=False, args=['--disable-blink-features=AutomationControlled'])
        # --- owner: no factor yet -> the app asks for setup; enroll TOTP through the API with pyotp codes
        t1, screen, nodash = browser_signin(b, u['owner']['email'], u['owner']['password'], '#mfa-req-box, #mfa-code, .school-card')
        check(screen == 'setup' and nodash and aal(t1) == 'aal1', f'Owner without 2-step: live app shows the setup screen, no dashboard ({screen})')
        s, f = api('POST', '/auth/v1/factors', t1, {'factor_type': 'totp', 'friendly_name': 'LIVETEST'})
        check(s == 200 and f.get('id'), f'Owner enrolls a TOTP factor ({s})')
        totp = pyotp.TOTP(f['totp']['secret'])   # secret kept in memory only, never printed
        s, ch = api('POST', f"/auth/v1/factors/{f['id']}/challenge", t1, {})
        s, v = api('POST', f"/auth/v1/factors/{f['id']}/verify", t1, {'challenge_id': ch['id'], 'code': totp.now()})
        t2 = v.get('access_token') if isinstance(v, dict) else None
        check(s == 200 and t2 and aal(t2) == 'aal2', f'Correct pyotp code verifies the factor -> aal2 session ({s})')
        check(sql(f"select count(*) || ' ' || string_agg(status::text, ',') from auth.mfa_factors f join auth.users x on x.id = f.user_id where x.email = {q(u['owner']['email'])}") == '1 verified', 'Temp owner now has 1 verified factor')
        # --- owner signs in again: password only = aal1 (the app asks for the code)
        t3, screen, nodash = browser_signin(b, u['owner']['email'], u['owner']['password'], '#mfa-code, #mfa-req-box, .school-card')
        check(screen == 'code' and nodash and aal(t3) == 'aal1', f'Owner with 2-step: password-only sign-in shows the code screen, no dashboard ({screen})')
        # --- head without a factor
        th, screen, nodash = browser_signin(b, u['head']['email'], u['head']['password'], '#mfa-req-box, #mfa-code, .school-card')
        check(screen == 'setup' and nodash, f'Head without 2-step: live app requires setup before any data ({screen})')
        ts, screen, _ = browser_signin(b, u['staff']['email'], u['staff']['password'], '#me-page, #mfa-req-box, #mfa-code')
        check(screen == 'dashboard', f'Staff login unaffected by the switch ({screen})')
        b.close()

    s, d = rest('POST', 'rpc/wct_security_status', t3, {}); check(s == 200 and d.get('mfa_enforced') and d.get('aal') == 'aal1', f'Server sees the owner password-only session as aal1 under enforcement ({d})')
    s, d = rest('GET', 'staff?select=id', t3); check(s == 200 and d == [], f'Owner at aal1: reads return nothing ({len(d) if isinstance(d, list) else d})')
    s, d = rest('POST', 'staff', t3, staff_row); check(s in (401, 403) and sql(f"select count(*) from public.staff where id = {q(SID)}") == '0', f'Owner at aal1: admin write refused ({s})')
    s, d = rest('PATCH', 'app_settings?key=neq.__none__', t3, {'updated_at': '2026-01-01T00:00:00Z'}); check(s in (200, 401, 403) and (d == [] or s != 200), f'Owner at aal1: settings update touches nothing ({s}, {len(d) if isinstance(d, list) else "refused"})')
    # aal2: challenge+verify on the aal1 session (what the code screen does)
    fid = sql(f"select f.id from auth.mfa_factors f join auth.users x on x.id = f.user_id where x.email = {q(u['owner']['email'])}")
    s, ch = api('POST', f'/auth/v1/factors/{fid}/challenge', t3, {})
    code = totp.now()
    s, v = api('POST', f'/auth/v1/factors/{fid}/verify', t3, {'challenge_id': ch['id'], 'code': code})
    if s != 200:   # a code is accepted once per 30-second window; wait for the next one
        time.sleep(31 - time.time() % 30); s, ch = api('POST', f'/auth/v1/factors/{fid}/challenge', t3, {}); s, v = api('POST', f'/auth/v1/factors/{fid}/verify', t3, {'challenge_id': ch['id'], 'code': totp.now()})
    t4 = v.get('access_token') if isinstance(v, dict) else None
    check(s == 200 and t4 and aal(t4) == 'aal2', f'Owner enters the code -> aal2 ({s})')
    s, d = rest('GET', 'staff?select=id', t4); check(s == 200 and len(d) >= 15, f'Owner at aal2: full data ({len(d) if isinstance(d, list) else d} staff)')
    s, d = rest('POST', 'staff', t4, staff_row); check(s == 201, f'Owner at aal2: admin write succeeds ({s})')
    s, d = rest('DELETE', f'staff?id=eq.{SID}', t4); check(s == 200 and len(d) == 1, f'Owner at aal2: and can delete it again ({s})')
    s, d = rest('POST', 'audit_log?select=id', t4, {'table_name': 'x', 'action': 'INSERT'}); check(s in (401, 403), f'Audit log still append-only at aal2 ({s})')
    s, d = rest('GET', 'staff?select=id', th); check(s == 200 and d == [], 'Head without 2-step: no admin data (staff)')
    s, d = rest('GET', 'score_entries?select=id', th); check(s == 200 and d == [], '...no scores')
    s, d = rest('GET', 'staff_private?select=staff_id', th); check(s == 200 and d == [], '...no private notes')
    s, d = rest('POST', 'score_entries', th, {'id': 'sc_lt_mfa', 'date': '2026-01-02', 'staff_id': 'st_seed15', 'school': 'Inverness', 'type': 'special_event', 'points': 1, 'reason': 'LIVETEST', 'entered_by': 'LIVETEST Head', 'ts': '2026-01-02T00:00:00Z'})
    check(s in (401, 403) and sql("select count(*) from public.score_entries where id = 'sc_lt_mfa'") == '0', f'Head without 2-step: writes refused ({s})')
    s, d = rest('GET', 'staff?select=id', ts); check(s == 200 and [x['id'] for x in d] == ['st_seed15'], f'Staff still read their own row ({d})')
    sql(f"delete from public.staff where id = {q(SID)}"); sql("delete from public.score_entries where id = 'sc_lt_mfa'")
    print(f'\n{sum(L.res)}/{len(L.res)} checks passed'); sys.exit(0 if all(L.res) else 1)

if __name__ == '__main__': main()
