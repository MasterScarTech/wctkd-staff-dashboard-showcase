#!/usr/bin/env python3
"""Live check of the administrator role, the owner's audit log viewer and birth dates (Oct 6, 2026). Sends NO email.
Needs the temp accounts from `live_security_test.py setup` (owner, head, staff, administrator) and a display (headed Chrome
for the Turnstile CAPTCHA). 2-step login is enforced in production, so the temp owner and administrator set up TOTP in the
live app (codes from pyotp, secrets kept in memory only); the temp head enrolls through the API. All writes go to one temp
ARCHIVED staff row (st_lt_admin); the owner's staff are only read.
  python3 tests/live_security_test.py setup && DISPLAY=:8 python3 tests/live_admin_test.py && (cleanup by exact id) && teardown
"""
import json, os, sys, time
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import live_security_test as L
from live_mfa_test import rest, aal, TOK
import pyotp
from playwright.sync_api import sync_playwright
check, api, sql, q = L.check, L.api, L.sql, L.q
SID = 'st_lt_admin'
IDS = '/tmp/wct-admin-test-ids.json'

def signin(b, email, pw, expect):
    ctx = b.new_context(viewport={'width': 1200, 'height': 860}); pg = ctx.new_page()
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(L.URL + '#/today'); pg.wait_for_selector('#login-captcha')
    for _ in range(4):
        try: pg.wait_for_function(TOK, timeout=8000); break
        except Exception:
            bb = pg.locator('#login-captcha').bounding_box()
            if bb: pg.mouse.click(bb['x'] + 28, bb['y'] + bb['height'] / 2)
    pg.fill('#login-email', email); pg.fill('#login-password', pw); pg.click('#login-submit')
    pg.wait_for_selector(expect, timeout=30000)
    return ctx, pg, errs

def ui_enroll(pg):
    """The live 2-step setup screen: read the typeable key, answer with a pyotp code. Returns the TOTP (in memory)."""
    pg.wait_for_selector('#mfa-enroll-code', timeout=20000)
    totp = pyotp.TOTP(pg.inner_text('#mfa-secret').replace(' ', '').strip())
    while 30 - time.time() % 30 < 4: time.sleep(1)
    pg.fill('#mfa-enroll-code', totp.now()); pg.click('#mfa-enroll-verify')
    pg.wait_for_selector('.school-card', timeout=30000)
    return totp

def synced(pg): pg.wait_for_function('() => Auth.adapter && Auth.adapter.outbox.size === 0 && !Auth.adapter.flushing', timeout=20000)

def main():
    u = L.load()
    ids = {'uids': {k: sql(f"select id from auth.users where email = {q(u[k]['email'])}") for k in ('owner', 'head', 'staff', 'admin')}, 'emails': [u[k]['email'] for k in ('owner', 'head', 'staff', 'admin')], 'staff': SID}
    open(IDS, 'w').write(json.dumps(ids))
    aid, oid, hid = ids['uids']['admin'], ids['uids']['owner'], ids['uids']['head']
    check(sql('select mfa_enforced from public.wct_security') == 't', '2-step switch is ON in production')
    check(sql(f"select role || ' ' || coalesce(staff_id, '-') from public.profiles where id = '{aid}'") == 'administrator -', 'Temp administrator: invite -> login-only profile (role administrator, no staff link)')
    sql(f"insert into public.staff (id, name, schools, archived) values ({q(SID)}, 'LIVETEST Admin target', array['Inverness'], true)")
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=L.CHROME, headless=False, args=['--disable-blink-features=AutomationControlled'])
        # --- administrator: first sign-in -> 2-step setup screen (no data), set up TOTP in the live app
        actx, ap, aerr = signin(b, u['admin']['email'], u['admin']['password'], '#mfa-req-box, #mfa-code, .school-card')
        check(ap.locator('#mfa-req-box').count() == 1 and ap.locator('.school-card').count() == 0 and ap.evaluate('!Auth.adapter'), 'Administrator without 2-step: the live app routes to 2-step setup, no data')
        atotp = ui_enroll(ap)
        ta = ap.evaluate('Auth.session.access_token')
        check(aal(ta) == 'aal2' and 'Administrator' in ap.inner_text('#by-chip') and 'Notes' not in ap.inner_text('#nav'), 'After setup: aal2, Today screen labelled Administrator, no Notes tab')
        check(ap.evaluate('Store.listStaff({includeArchived: true}).length') >= 16 and ap.evaluate('Store.raw().notes.length') == 0 and ap.evaluate('Store.raw().reviews.length') == 0,
              'Administrator reads the roster but no notes or reviews')
        ap.goto(L.URL + '#/staff/' + SID); ap.wait_for_selector('.profile-hero')
        vis = ap.evaluate("""() => ['staff-edit', 'staff-unarchive', 'promote', 'note-add', 'review-add'].filter(a => Array.from(document.querySelectorAll('[data-action="' + a + '"]')).some(e => e.offsetParent))""")
        check(not vis and ap.locator('[data-action="profile-score"]').count() == 3, f'Profile (temp staff): quick points only for administrators {vis}')
        ap.click('[data-action="profile-score"][data-type="made_meeting"]'); synced(ap)
        ui_row = sql(f"select id || ' ' || type || ' ' || points || ' ' || (entered_by_user = '{aid}') from public.score_entries where staff_id = {q(SID)}")
        check(ui_row.split(' ')[1:] in (['made_meeting', '0.50', 'true'], ['made_meeting', '0.5', 'true']), f'Administrator adds points in the live app (temp staff), stamped with their account ({ui_row.split(" ", 1)[-1]})')
        ap.goto(L.URL + '#/settings'); ap.wait_for_selector('#account-card')
        check(ap.locator('#backup-card, #users-card, #audit-card').count() == 0, 'More screen: no backup, users or audit log for administrators')
        check(not aerr, f'No page errors for the administrator ({aerr[:2]})')
        actx.close()
        # --- administrator password-only sign-in now asks for the code (aal1 sees nothing)
        a1ctx, a1, _ = signin(b, u['admin']['email'], u['admin']['password'], '#mfa-code, #mfa-req-box, .school-card')
        ta1 = a1.evaluate('Auth.session.access_token')
        check(a1.locator('#mfa-code').count() == 1 and a1.locator('.school-card').count() == 0, 'Administrator signing in again is asked for the 2-step code')
        a1ctx.close()
        # --- owner: set up TOTP in the live app, then the audit log viewer and a birth date
        octx, op, oerr = signin(b, u['owner']['email'], u['owner']['password'], '#mfa-req-box, #mfa-code, .school-card')
        ototp = ui_enroll(op)
        to = op.evaluate('Auth.session.access_token')
        op.goto(L.URL + '#/settings'); op.wait_for_selector('#audit-card'); op.click('#audit-card a'); op.wait_for_selector('#audit-list', timeout=20000)
        n_all = op.locator('.audit-item').count()
        op.select_option('#au-who', aid); op.wait_for_timeout(2500)
        items = op.locator('.audit-item'); n_adm = items.count()
        aname = sql(f"select display_name from public.profiles where id = '{aid}'")
        op.screenshot(path='/tmp/live-audit-viewer.png', full_page=True)
        check(n_all > 0 and n_adm >= 1 and all(aname in items.nth(i).inner_text() and 'Administrator' in items.nth(i).inner_text() and 'Points' in items.nth(i).inner_text() for i in range(n_adm)),
              f'Owner audit log viewer (live): {n_all} latest entries; "Done by" the administrator shows only theirs ({n_adm})')
        check(op.locator('input, textarea').evaluate_all("els => els.filter(e => e.closest('#audit-list')).length") == 0, 'Audit log viewer is read-only (no edit controls)')
        op.goto(L.URL + '#/staff/' + SID); op.wait_for_selector('.profile-hero'); op.click('[data-action="staff-edit"]'); op.wait_for_selector('#sf-birth')
        check(op.locator('#sf-u16').count() == 0, 'Live staff form: birth date, no under-16 checkbox')
        op.fill('#sf-birth', '2009-12-31'); op.click('#sf-save'); synced(op)
        check(sql(f"select birth_date from public.staff where id = {q(SID)}") == '2009-12-31', 'Birth date saved in the live app is stored exactly (2009-12-31)')
        op.reload(); op.wait_for_selector('.profile-hero')
        check('under 16' not in op.inner_text('#view').lower(), 'No under-16 flag shown after saving a birth date')
        op.goto(L.URL + '#/settings'); op.wait_for_selector('#points-rule')
        check('0 is the baseline' in op.inner_text('#points-rule'), 'Live More screen states the points rule (0 is the baseline)')
        check(not oerr, f'No page errors for the owner ({oerr[:2]})')
        octx.close()
        # --- head: sign in (aal1), enroll through the API to get an aal2 head session
        hctx, hp, _ = signin(b, u['head']['email'], u['head']['password'], '#mfa-req-box, #mfa-code, .school-card')
        th1 = hp.evaluate('Auth.session.access_token'); hctx.close()
        b.close()
    s, f = api('POST', '/auth/v1/factors', th1, {'factor_type': 'totp', 'friendly_name': 'LIVETEST'})
    htotp = pyotp.TOTP(f['totp']['secret']); s, ch = api('POST', f"/auth/v1/factors/{f['id']}/challenge", th1, {})
    s, v = api('POST', f"/auth/v1/factors/{f['id']}/verify", th1, {'challenge_id': ch['id'], 'code': htotp.now()})
    th = v.get('access_token') if isinstance(v, dict) else None
    check(s == 200 and aal(th) == 'aal2', f'Temp head enrolls TOTP via the API -> aal2 ({s})')

    # --- administrator server rules (aal2)
    row = {'id': 'sc_lt_adm1', 'date': '2026-10-06', 'staff_id': SID, 'school': 'Inverness', 'type': 'late', 'points': -0.5, 'reason': 'LIVETEST', 'entered_by': 'LIVETEST Administrator', 'ts': '2026-10-06T15:00:00Z'}
    s, d = rest('POST', 'score_entries', ta, row); check(s == 201 and d[0]['entered_by_user'] == aid, f'Administrator (aal2) adds a deduction ({s})')
    s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_adm1', ta, {'deleted': True, 'deleted_by': 'LIVETEST', 'deleted_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}); check(s == 200 and d and d[0]['deleted'], f'...voids it ({s})')
    s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_adm1', ta, {'deleted': False, 'deleted_by': None, 'deleted_at': None}); check(s == 200 and d and not d[0]['deleted'], f'...undoes the void within 15 minutes ({s})')
    s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_adm1', ta, {'points': 5}); check(s == 403 and 'Only the owner can edit' in str(d), f'...cannot edit saved points ({s})')
    s, d = rest('DELETE', 'score_entries?id=eq.sc_lt_adm1', ta); check(s == 200 and d == [] and sql("select count(*) from public.score_entries where id = 'sc_lt_adm1'") == '1', f'...cannot hard-delete ({s})')
    s, d = rest('GET', 'staff?select=id', ta); check(s == 200 and len(d) >= 16, f'...reads the roster ({len(d)} staff incl. archived)')
    for t in ('notes', 'reviews', 'audit_log', 'user_invites'):
        s, d = rest('GET', t + '?select=*&limit=5', ta); check(s == 200 and d == [], f'...reads no {t}')
    s, d = rest('GET', 'staff_private?select=staff_id', ta); check(s == 200 and d == [], '...reads no private notes')
    s, d = rest('POST', 'rpc/wct_list_users', ta, {}); check(s in (401, 403), f'...cannot list users ({s})')
    s, d = rest('POST', 'notes', ta, {'id': 'nt_lt_adm', 'date': '2026-10-06', 'staff_id': SID, 'kind': 'feedback', 'author': 'x', 'text': 'x'}); check(s in (401, 403), f'...cannot write notes ({s})')
    s, d = rest('POST', 'shifts', ta, {'id': 'sh_lt_adm', 'staff_id': SID, 'school': 'Inverness', 'dow': 1}); check(s in (401, 403), f'...cannot change the schedule ({s})')
    s, d = rest('PATCH', f'staff?id=eq.{SID}', ta, {'level': 2}); check(s == 200 and d == [], f'...cannot edit staff ({s})')
    s, d = rest('PATCH', 'checklist_templates?level=eq.0', ta, {'note': 'x'}); check(s in (200, 401, 403) and (d == [] or s != 200), f'...cannot edit templates ({s})')
    s, d = rest('PATCH', f'profiles?id=eq.{aid}', ta, {'role': 'owner'}); check(s in (401, 403), f'...cannot change their own role ({s})')
    s, d = rest('POST', 'user_invites', ta, {'email': 'wct-livetest-x@example.com', 'role': 'administrator'}); check(s in (401, 403), f'...cannot invite ({s})')
    s, d = rest('POST', 'rpc/wct_leaderboard', ta, {'p_month': '2026-10'}); check(s == 200 and all(r['staff_id'] != aid for r in d), f'...sees the leaderboard, never in it ({len(d)} rows)')
    s, d = rest('GET', 'staff?select=id', ta1); check(s == 200 and d == [], 'Administrator password-only (aal1) session: no data')
    s, d = rest('POST', 'score_entries', ta1, dict(row, id='sc_lt_adm2')); check(s in (401, 403), f'...and cannot score ({s})')
    sql(f"update public.profiles set staff_id = {q(SID)} where id = '{aid}'")
    check(sql(f"select coalesce(staff_id, '-') from public.profiles where id = '{aid}'") == '-', 'An administrator can never be linked to a staff row (even from the SQL editor), so can never be scored')
    au = sql(f"select count(*) || ' ' || string_agg(distinct actor_role, ',') || ' ' || string_agg(distinct actor_email, ',') from public.audit_log where row_pk = 'sc_lt_adm1' and actor = '{aid}'")
    check(au == '3 administrator ' + u['admin']['email'], f'Audit log: administrator insert/void/undo recorded with actor, role and email ({au.split(" ")[0]} rows)')
    bf = sql("select count(*) from public.audit_log where row_pk = 'sc_lt_adm1' and action = 'UPDATE' and old_row ->> 'deleted' = 'false' and new_row ->> 'deleted' = 'true'")
    check(bf == '1', 'Audit log keeps before/after for the void')
    # --- roles: owner assigns/revokes; head cannot
    s, d = rest('PATCH', f'profiles?id=eq.{hid}', to, {'role': 'administrator'}); check(s == 200 and d and d[0]['role'] == 'administrator' and d[0]['staff_id'] is None, f'Owner (aal2) assigns the administrator role ({s})')
    s, d = rest('PATCH', f'profiles?id=eq.{hid}', to, {'role': 'head_instructor'}); check(s == 200 and d and d[0]['role'] == 'head_instructor', f'Owner revokes it ({s})')
    s, d = rest('POST', 'user_invites', to, {'email': 'wct-livetest-x@example.com', 'role': 'administrator', 'staff_id': SID}); check(s == 400 and '23514' in str(d), f'Database refuses an administrator invite linked to staff ({s})')
    s, d = rest('PATCH', f'profiles?id=eq.{hid}', th, {'role': 'administrator'}); check(s in (401, 403), f'Head (aal2) cannot make anyone an administrator ({s})')
    s, d = rest('POST', 'user_invites', th, {'email': 'wct-livetest-x@example.com', 'role': 'administrator'}); check(s in (401, 403), f'Head cannot invite an administrator ({s})')
    # --- invite-user function: role rules checked before anything is saved or emailed (blank email = dry run)
    n_inv = sql('select count(*) from public.user_invites')
    s, d = api('POST', '/functions/v1/invite-user', to, {'email': '', 'role': 'administrator'}); check(s == 400 and d.get('error') == 'Invalid email', f'invite-user accepts role administrator (stops at the blank email; nothing sent) ({d})')
    s, d = api('POST', '/functions/v1/invite-user', to, {'email': '', 'role': 'administrator', 'staff_id': SID}); check(s == 400 and 'not tracked' in d.get('error', ''), f'invite-user refuses an administrator linked to staff ({d})')
    s, d = api('POST', '/functions/v1/invite-user', to, {'email': '', 'role': 'bogus'}); check(s == 400 and d.get('error') == 'Invalid role', f'invite-user refuses unknown roles ({d})')
    s, d = api('POST', '/functions/v1/invite-user', ta, {'email': '', 'role': 'administrator'}); check(s == 403, f'invite-user refuses an administrator caller ({s})')
    check(sql('select count(*) from public.user_invites') == n_inv, 'No invite saved and no email sent by the dry runs')
    print(f'\n{sum(L.res)}/{len(L.res)} checks passed'); sys.exit(0 if all(L.res) else 1)

def cleanup():
    """Remove everything this test made, by exact id: the temp staff row (its score entries etc. cascade), the temp
    accounts (live_security_test teardown: users -> profiles, factors, sessions cascade; their invites). Audit rows are
    kept (append-only log). the owner's rows are never matched."""
    d = json.load(open(IDS)); uids = list(d['uids'].values()); emails = d['emails']
    keys = ','.join(q(x) for x in uids + emails + [SID])
    scores = [x for x in sql(f"select id from public.score_entries where staff_id = {q(SID)}").split('\n') if x]
    sql(f"delete from public.staff where id = {q(SID)}")
    try: L.teardown()
    except SystemExit: pass
    sk = ','.join(q(x) for x in scores + ['sc_lt_adm1', 'sc_lt_adm2', 'nt_lt_adm', 'sh_lt_adm']) 
    ids = [x for x in sql(f"""select id from public.audit_log where actor in ({','.join(q(x) for x in uids)})
        or row_pk in ({keys}) or row_pk in ({sk})
        or (table_name in ('score_entries','staff_private','level_history','checklist_items','shifts','schedule_overrides','notes','reviews','milestone_awards')
            and (new_row ->> 'staff_id' = {q(SID)} or old_row ->> 'staff_id' = {q(SID)})) order by id""").split('\n') if x]
    print(f'audit rows about the temp accounts / staff: {len(ids)} (kept: the audit log is append-only)')
    check(sql(f"select count(*) from public.staff where id = {q(SID)}") == '0' and sql("select count(*) from auth.users where email like 'wct-livetest-%'") == '0', 'Temp staff row and temp accounts are gone')
    os.remove(IDS)
    print(f'\n{sum(L.res)}/{len(L.res)} checks passed'); sys.exit(0 if all(L.res) else 1)

if __name__ == '__main__':
    cleanup() if sys.argv[1:] == ['cleanup'] else main()
