#!/usr/bin/env python3
"""Live CAPTCHA (Turnstile) check. Sends NO email. Needs the temp accounts from
`live_security_test.py setup` and a real display (headed Chrome; Turnstile challenges headless browsers):
  DISPLAY=:8 python3 tests/live_captcha_test.py
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import live_security_test as L
from playwright.sync_api import sync_playwright
check, api = L.check, L.api
TOK = "() => { const i = document.querySelector('%s input[name=\"cf-turnstile-response\"]'); return i && i.value ? i.value.length : 0; }"

def token_ready(pg, box):
    for _ in range(3):
        try: pg.wait_for_function(TOK % box, timeout=8000); return True
        except Exception:
            bb = pg.locator(box).bounding_box()
            if bb: pg.mouse.click(bb['x'] + 28, bb['y'] + bb['height'] / 2)
    try: pg.wait_for_function(TOK % box, timeout=10000); return True
    except Exception: return False

def main():
    u = L.load()
    s, d = api('POST', '/auth/v1/token?grant_type=password', body={'email': u['head']['email'], 'password': u['head']['password']})
    check(s == 400 and 'captcha' in str(d).lower(), f'Server refuses a password sign-in without a CAPTCHA token ({s} {d.get("error_code") if isinstance(d, dict) else d})')
    s, d = api('POST', '/auth/v1/token?grant_type=password', body={'email': u['head']['email'], 'password': u['head']['password'], 'gotrue_meta_security': {'captcha_token': 'forged'}})
    check(s == 400 and 'captcha' in str(d).lower(), f'...and a forged token ({s})')
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=L.CHROME, headless=False, args=['--disable-blink-features=AutomationControlled'])
        for who in ('owner', 'head'):
            ctx = b.new_context(viewport={'width': 1024, 'height': 760}); pg = ctx.new_page(); errs = []
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'font-size:0' not in m.text and 'Failed to load resource' not in m.text else None)
            pg.goto(L.URL + '#/today'); pg.wait_for_selector('#login-captcha')
            check(token_ready(pg, '#login-captcha'), f'{who}: Turnstile widget on the live sign-in form issues a token')
            pg.fill('#login-email', u[who]['email']); pg.fill('#login-password', u[who]['password']); pg.click('#login-submit')
            pg.wait_for_selector('.school-card', timeout=30000)
            check(pg.evaluate('Store.raw().shifts.length') == 39, f'{who}: sign-in with a real token works; dashboard loads')
            r = pg.evaluate('async () => { const g = await Auth.client.auth.getUser(); const rs = await Auth.client.auth.refreshSession(); return { user: !g.error, refresh: !rs.error && !!rs.data.session } }')
            check(r['user'] and r['refresh'], f'{who}: server-side session calls still work under CAPTCHA (getUser, token refresh) {r}')
            if who == 'owner':
                r = pg.evaluate('async () => { const i = await Auth.client.functions.invoke("invite-user", { body: { email: "not-an-email", role: "staff", staff_id: "st_seed15", redirect_to: Auth.redirectUrl() } }); let b = null; try { b = await i.error.context.json(); } catch (e) {} return { status: i.error && i.error.context && i.error.context.status, body: b } }')
                check(r['status'] == 400 and (r['body'] or {}).get('error') == 'Invalid email', f'invite-user edge function: owner auth check passes under CAPTCHA, dry run stops at "Invalid email" (no invite saved, no email) {r}')
            check(not errs, f'{who}: no console errors / CSP violations ({errs[:3]})')
            pg.screenshot(path=f'/tmp/live-captcha-{who}.png'); ctx.close()
        ctx = b.new_context(viewport={'width': 1024, 'height': 760}); pg = ctx.new_page()
        pg.goto(L.URL + '#/today'); pg.wait_for_selector('#login-captcha'); pg.click('#forgot-link'); pg.wait_for_selector('#forgot-captcha')
        check(token_ready(pg, '#forgot-captcha'), 'Forgot-password form shows the widget and gets a token (form NOT submitted: no email)')
        pg.screenshot(path='/tmp/live-captcha-forgot.png'); ctx.close(); b.close()
    print(f'\n{sum(L.res)}/{len(L.res)} checks passed'); sys.exit(0 if all(L.res) else 1)

if __name__ == '__main__': main()
