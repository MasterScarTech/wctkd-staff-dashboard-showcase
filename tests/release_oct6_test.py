#!/usr/bin/env python3
"""Oct 6 2026 release, TEST MODE (?mock=1) + PWA:
  A  administrators check items off; staff can't mark (UI + server); every check audited
  B  "My path to next level" on the staff page ('Not set' fallbacks)
  C  email reminders: off by default, only the person turns them on, owner status card
  policy  birth dates owner-only (eligibility chip for others), head instructors scoped to their school,
          unassigned head sees no notes/reviews/contacts, administrators see no phone/email/birth date,
          No access / archive asks for the last day
  E  PWA: manifest valid, icons, service worker registered, caches only the static shell, never supabase.co
Usage: python3 tests/release_oct6_test.py    (exit code 0 = all passed)"""
import json, os, re, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import serve_site

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, 'site')
CHROME = '/usr/bin/google-chrome'
results = []
def check(cond, msg):
    results.append((bool(cond), msg)); print(('  PASS ' if cond else '  FAIL ') + msg); return cond

def U_day_free(text):
    import datetime as _d, re as _r
    t = _d.date.today(); return not _r.search(t.strftime('%b') + r' ' + str(t.day) + r'\b', text)

def main():
    srv, port = serve_site(SITE)
    BASE = f'http://127.0.0.1:{port}'
    URL = BASE + '/index.html?mock=1'
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME)
        errors = []
        def page(ctx, w=1280, h=900):
            pg = ctx.new_page(); pg.set_viewport_size({'width': w, 'height': h})
            pg.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
            pg.on('console', lambda m: errors.append(f'console: {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            return pg
        def login(pg, email, pw, reset=False, expect='.page-head, .school-card, #me-page'):
            pg.goto(URL + ('&mockreset=1' if reset else '') + '#/today'); pg.wait_for_selector('#login-email')
            pg.fill('#login-email', email); pg.fill('#login-password', pw); pg.click('#login-submit')
            if expect: pg.wait_for_selector(expect)
        def synced(pg, ms=6000):
            pg.wait_for_function('() => Auth.adapter && Auth.adapter.outbox.size === 0 && !Auth.adapter.flushing', timeout=ms)
        db = lambda pg, t: pg.evaluate(f'WCTMock.loadDb().tables["{t}"] || []')

        cx = b.new_context()
        op = page(cx); login(op, 'owner@wct.test', 'owner-pass-1', reset=True)
        # fixtures through the owner's own client (RLS applies): contacts + birth dates
        r = op.evaluate("""async () => { const c = Auth.client;
            const a = await c.from('staff_contact').upsert([{ staff_id: 'st_seed01', phone: '205-555-0101', email: 'kt@test.invalid' }, { staff_id: 'st_seed10', phone: '205-555-0110', email: 'h10@test.invalid' }], { onConflict: 'staff_id' });
            const d = await c.from('staff_birth').upsert([{ staff_id: 'st_seed01', birth_date: '2010-03-15' }, { staff_id: 'st_seed03', birth_date: '2015-06-20' }], { onConflict: 'staff_id' });
            return [a.error, d.error]; }""")
        check(r == [None, None], f'Owner saves phone/email and birth dates (separate tables) {r}')
        op.evaluate("() => { ['st_seed01', 'st_seed03', 'st_seed10'].forEach(id => Store.setLevel(id, 1, { by: 'Owner', date: '2026-09-01' })); Store.addScore({ date: U.todayYmd(), staffId: 'st_seed10', school: 'Hoover', type: 'made_meeting', enteredBy: 'Owner' }); }"); synced(op)
        st10 = op.evaluate("Store.getStaff('st_seed10').schools"); st01 = op.evaluate("Store.getStaff('st_seed01').schools")
        check('Hoover' in st10 and 'Inverness' not in st10 and st01 == ['Inverness'], f'Fixture schools: st_seed01 {st01}, st_seed10 {st10}')
        op.reload(); op.wait_for_selector('.school-card')
        op.goto(URL + '#/staff/st_seed03'); op.wait_for_selector('#next-level')
        onl = op.inner_text('#next-level')
        check('Is 11' in onl, 'Owner sees the age from the birth date on the next-level card')
        check('eligible Jun 2030' in onl and not re.search(r'Jun 20\b|2015', onl), 'Owner: age eligibility shown to the month only ("eligible Jun 2030", no day)')
        op.click('[data-action="staff-edit"]'); op.wait_for_selector('#sf-name')
        check(op.locator('#sf-birth').count() == 1 and op.locator('#sf-phone').count() == 1, 'Owner staff form: birth date + phone/email fields'); op.click('.modal [data-close]')

        # ---------- C: reminders default OFF; nobody but the person can turn them on ----------
        print('\n=== C. email reminders (opt-in) ===')
        profs = db(op, 'profiles')
        check(all(not x.get('email_reminders') for x in profs), 'Email reminders are off for everyone by default')
        sid = [x for x in profs if x['email'] == 'staff@wct.test'][0]['id']
        r = op.evaluate("async () => (await Auth.client.from('profiles').update({ email_reminders: true }).eq('id', '%s')).error" % sid)
        check(r and r.get('code') == '42501', f'The owner cannot turn reminders on for a staff member ({r and r.get("message")})')
        op.goto(URL + '#/settings'); op.wait_for_selector('#email-card #email-switch')
        t = op.inner_text('#email-card')
        check('OFF' in t and '0 staff opted in' in t and '25' in t, 'Owner More screen: email status card (master switch OFF, opted-in count, cap 25/h)')

        sp = page(cx, 390, 844); login(sp, 'staff@wct.test', 'staff-pass-1', expect='#me-page')
        check(sp.locator('#rem-toggle').count() == 1 and not sp.is_checked('#rem-toggle') and 'never texts' in sp.inner_text('#me-reminders'), 'Staff page: Email reminders switch, off, emails only')
        sp.check('#rem-toggle'); sp.wait_for_timeout(500)
        check([x for x in db(sp, 'profiles') if x['id'] == sid][0].get('email_reminders') is True and 'reminders on' in sp.inner_text('#toast'), 'Staff turns reminders on themselves')
        sp.uncheck('#rem-toggle'); sp.wait_for_timeout(500)
        check([x for x in db(sp, 'profiles') if x['id'] == sid][0].get('email_reminders') is False, '...and off again')

        # ---------- B: My path to next level ----------
        print('\n=== B. My path to next level ===')
        sp.reload(); sp.wait_for_selector('#my-path')
        mp = sp.eval_on_selector('#my-path', 'e => e.textContent')
        check('My path to next level' in mp and 'All-time score' in mp and 'Checklist for' in mp and 'Time at' in mp and 'Perk at' in mp, 'Staff page: "My path to next level" with score, checklist %, time at level, perk')
        check('0 or above' in mp and '%' in mp, 'Path card: score against the 0 baseline and checklist percentage')
        lvl = sp.evaluate("Store.getStaff(App.me.staffId).level"); since = sp.evaluate("Store.getStaff(App.me.staffId).levelSince")
        check(('Not set' in mp) == (not since) or lvl is None, f'Path card: "Not set" when the start date is missing (level {lvl}, since {since!r})')
        check(sp.locator('#my-path input, #my-path button').count() == 0, 'Path card is read-only')
        r = sp.evaluate("async () => (await Auth.client.from('staff_contact').select('*')).data.map(x => x.staff_id).join(',') + '|' + (await Auth.client.from('staff_birth').select('*')).data.map(x => x.birth_date).join(',')")
        check(r == 'st_seed01|2010-03-15', f'Staff read only their own phone/email and birth date ({r})')

        # ---------- A: staff can't mark; administrators can ----------
        print('\n=== A. checklist check-offs ===')
        check(sp.locator('[data-action="task-toggle"], [data-change="task-sub"]').count() == 0, 'Staff page: checklist has no checkboxes')
        r = sp.evaluate("""async () => { const c = Auth.client; const t = (await c.from('checklist_items').select('*').eq('staff_id', 'st_seed01')).data[0];
            const u = await c.from('checklist_items').update({ done: true }).eq('id', t.id).select();
            const s2 = await c.from('checklist_items').upsert(Object.assign({}, t, { done: true }), { onConflict: 'id' });
            return [(u.data || []).length, s2.error && s2.error.code, t.id]; }""")
        check(r[0] == 0 and r[1] == '42501', f'Server refuses a staff member marking their own item (update 0 rows, upsert 42501) {r[:2]}')
        task_id = r[2]
        r = op.evaluate("async () => (await Auth.client.functions.invoke('invite-user', { body: { email: 'office2@wct.test', role: 'administrator', display_name: 'Office Two', redirect_to: Auth.redirectUrl() } })).data")
        link = [m for m in op.evaluate('WCTMock.mail()') if m['to'] == 'office2@wct.test'][-1]['link']
        ap = page(cx)
        ap.goto(link); ap.wait_for_selector('#pw-new'); ap.fill('#pw-new', 'office-pass-2'); ap.fill('#pw-confirm', 'office-pass-2'); ap.click('#pw-submit')
        try: ap.wait_for_selector('.school-card', timeout=8000)
        except Exception: print('DEBUG', ap.url, ap.inner_text('body')[:600]); raise
        ap.goto(URL + '#/staff/st_seed01'); ap.wait_for_selector('#reqs')
        vis = ap.evaluate("""() => ['task-toggle', 'task-edit', 'task-delete', 'task-sync'].map(a => Array.from(document.querySelectorAll('[data-action="' + a + '"]')).filter(e => e.offsetParent).length)""")
        check(vis[0] > 0 and vis[1] == 0 and vis[2] == 0 and vis[3] == 0 and ap.locator('[data-form="task-add"]').count() == 0, f'Administrator profile: checkboxes work; no edit, delete, add or template sync {vis}')
        ap.click('#gc-' + task_id); synced(ap)
        row = [x for x in db(ap, 'checklist_items') if x['id'] == task_id][0]
        check(row['done'] is True, 'Administrator checks an item off and it saves')
        aid = ap.evaluate('Auth.session.user.id')
        al = [x for x in db(ap, 'audit_log') if x['row_pk'] == task_id and x['action'] == 'UPDATE']
        check(al and al[-1]['actor'] == aid and al[-1]['actor_role'] == 'administrator' and al[-1]['new_row'].get('done') is True, 'Check-off is in the audit log (administrator, before → after)')
        ap.click('#gc-' + task_id); synced(ap)
        al = [x for x in db(ap, 'audit_log') if x['row_pk'] == task_id and x['action'] == 'UPDATE']
        check([x for x in db(ap, 'checklist_items') if x['id'] == task_id][0]['done'] is False and al[-1]['new_row'].get('done') is False, 'Un-check saves and is audited too')
        r = ap.evaluate("""async () => { const c = Auth.client;
            const a = await c.from('checklist_items').update({ text: 'Renamed' }).eq('id', '%s');
            const b = await c.from('checklist_items').insert({ id: 'adm_x', staff_id: 'st_seed01', text: 'x' });
            const d = await c.from('staff_contact').select('*'); const e = await c.from('staff_birth').select('*'); const f = await c.rpc('wct_age_status');
            return [a.error && a.error.code, b.error && b.error.code, d.data.length, e.data.length, (f.data || []).length]; }""" % task_id)
        check(r[0] == '42501' and r[1] == '42501', f'Server refuses an administrator renaming or adding checklist items {r[:2]}')
        check(r[2] == 0 and r[3] == 0 and r[4] > 0, f'Administrator: no phone/email/birth dates; eligibility status only {r[2:]}')
        ap.goto(URL + '#/staff/st_seed03'); ap.wait_for_selector('#next-level')
        nl = ap.inner_text('#next-level')
        check('2015' not in ap.inner_text('#view') and ('Not yet' in nl or 'Meets the age rule' in nl), 'Administrator sees "Not yet / Meets the age rule", never the birth date')
        check('Not yet · eligible Jun 2030' in nl and not re.search(r'Jun 20\b', nl), 'Administrator: eligibility to the month only ("Not yet · eligible Jun 2030")')
        # reaches the minimum age TODAY: month precision means "this month", never a flip on the birthday
        r = op.evaluate("""async () => { const t = U.todayYmd(); const b = (Number(t.slice(0, 4)) - 15) + t.slice(4);
            return (await Auth.client.from('staff_birth').upsert([{ staff_id: 'st_seed03', birth_date: b }], { onConflict: 'staff_id' })).error; }""")
        ap.reload(); ap.wait_for_selector('#next-level'); ap.wait_for_timeout(300)
        nl = ap.inner_text('#next-level'); mon = ap.evaluate('U.monthShort(U.todayYmd())')
        st = ap.evaluate("Auth.adapter.ageStatus['st_seed03']")
        check(r is None and f'Eligible {mon} (this month)' in nl and 'Meets the age rule' not in nl and st['ok'] is False and st['month'] == ap.evaluate('U.todayYmd().slice(0, 7)'),
              f'Birthday today: server still says not yet (month precision), app shows "Eligible {mon} (this month)" {st}')


        # ---------- policy: head instructors ----------
        print('\n=== staff data policy: head instructors ===')
        op.evaluate("WCTMock.setHeadSchools(['Inverness'])")
        hp = page(cx); login(hp, 'head@wct.test', 'head-pass-1')
        hp.goto(URL + '#/staff/st_seed03'); hp.wait_for_selector('#next-level'); hp.wait_for_timeout(300)
        hp.click('[data-action="promote"]'); hp.wait_for_selector('.modal')
        mt = hp.inner_text('.modal')
        check('this month' in mt and 'Owner can confirm' in mt and U_day_free(mt), 'Head promote warning (birthday this month): "reaches 15 … this month", no day')
        hp.click('.modal [data-close]'); hp.wait_for_timeout(200)
        op.evaluate("""async () => (await Auth.client.from('staff_birth').upsert([{ staff_id: 'st_seed03', birth_date: '2015-06-20' }], { onConflict: 'staff_id' })).error""")
        r = hp.evaluate("async () => { const c = Auth.client; return [(await c.from('staff_contact').select('*')).data.map(x => x.staff_id).join(','), (await c.from('staff_birth').select('*')).data.length]; }")
        check(r == ['st_seed01', 0], f'Inverness head: Inverness contacts only, no birth dates {r}')
        hp.goto(URL + '#/staff/st_seed10'); hp.wait_for_selector('.profile-hero')
        check(hp.locator('#scope-note').count() == 1 and hp.locator('[data-action="note-add"], [data-action="review-add"]').count() == 0, 'Inverness head on a Hoover profile: notes/reviews replaced by a short explanation')
        hp.click('[data-action="staff-edit"]'); hp.wait_for_selector('#sf-name')
        check(hp.locator('#sf-birth').count() == 0 and hp.locator('#sf-phone').count() == 0, 'Other-school staff form: no birth date, phone or email fields'); hp.click('.modal [data-close]')
        hp.goto(URL + '#/staff/st_seed01'); hp.wait_for_selector('#next-level')
        check(hp.locator('[data-action="note-add"]').count() == 1 and 'Meets the age rule' in hp.inner_text('#next-level') and '2010' not in hp.inner_text('#view'), 'Own-school profile: notes + eligibility chip, never the birth date')
        hp.click('[data-action="staff-edit"]'); hp.wait_for_selector('#sf-name')
        check(hp.locator('#sf-birth').count() == 0 and hp.locator('#sf-phone').count() == 1, 'Own-school staff form: phone/email, no birth date'); hp.click('.modal [data-close]')
        r = hp.evaluate("""async () => { const c = Auth.client;
            const n = await c.from('notes').insert({ id: 'h_x1', date: '2026-10-06', staff_id: 'st_seed10', kind: 'feedback', author: 'x', text: 'x' });
            const s = await c.from('profiles').update({ schools: ['Inverness', 'Hoover'] }).eq('id', Auth.session.user.id);
            return [n.error && n.error.code, s.error && s.error.code]; }""")
        check(r == ['42501', '42501'], f'Server refuses other-school notes and a head assigning themselves a school {r}')
        op.evaluate("WCTMock.setHeadSchools([])"); hp.reload(); hp.wait_for_selector('.profile-hero')
        hp.goto(URL + '#/staff/st_seed01'); hp.wait_for_selector('.profile-hero')
        r = hp.evaluate("async () => { const c = Auth.client; return [(await c.from('notes').select('*')).data.length, (await c.from('reviews').select('*')).data.length, (await c.from('staff_contact').select('*')).data.length, (await c.from('staff').select('*')).data.length, (await c.from('score_entries').select('*')).data.length > 0, (await c.from('checklist_items').select('*')).data.length > 0]; }")
        check(r[0] == 0 and r[1] == 0 and r[2] == 0 and r[3] >= 15 and r[4] and r[5] and "isn't assigned to a school" in hp.inner_text('#scope-note'),
              f'Unassigned head: no notes, reviews or contacts; still roster, points and checklists {r}')
        op.evaluate("WCTMock.setHeadSchools(['Inverness', 'Hoover'])")
        # owner assigns schools from the Users screen
        op.goto(URL + '#/settings/users'); op.wait_for_selector('#users-list')
        hid = [u for u in op.evaluate('App.usersState.users') if u['email'] == 'head@wct.test'][0]['id']
        op.select_option('#usc-' + hid, 'Hoover'); op.wait_for_timeout(600)
        check([x for x in db(op, 'profiles') if x['id'] == hid][0]['schools'] == ['Hoover'], 'Owner assigns a head instructor\'s school on the Users screen')
        # departure: No access asks for the last day
        op.wait_for_selector('#ur-' + sid)
        op.select_option('#ur-' + sid, 'disabled'); op.wait_for_selector('#confirm-date')
        check(op.eval_on_selector('#confirm-date', 'e => e.value') == op.evaluate('U.todayYmd()') and '6 months' in op.inner_text('.modal'), 'Moving a staff login to No access asks for the last day (defaults to today)')
        op.fill('#confirm-date', '2026-10-01'); op.click('#confirm-ok'); op.wait_for_timeout(800); synced(op)
        check([x for x in db(op, 'staff') if x['id'] == 'st_seed01'][0].get('last_day') == '2026-10-01' and [x for x in db(op, 'profiles') if x['id'] == sid][0]['role'] == 'disabled', 'Last day saved on the staff record; login set to No access')
        op.goto(URL + '#/staff/st_seed05'); op.wait_for_selector('.profile-hero'); op.click('[data-action="staff-archive"]'); op.wait_for_selector('#confirm-date')
        op.click('#confirm-ok'); synced(op)
        check([x for x in db(op, 'staff') if x['id'] == 'st_seed05'][0].get('last_day') == op.evaluate('U.todayYmd()'), 'Archiving asks for the last day too (today by default)')
        check(not any(x.get('phone') or x.get('email') or x.get('birth_date') for x in db(op, 'staff')), 'Staff rows never carry phone, email or birth date')
        cx.close()

        # ---------- E: PWA ----------
        print('\n=== E. PWA ===')
        man = json.load(open(os.path.join(SITE, 'manifest.webmanifest')))
        sizes = {(i['sizes'], i.get('purpose', 'any')) for i in man['icons']}
        check(man['display'] == 'standalone' and man['start_url'] == '/' and man['theme_color'] == '#BC2028' and man['background_color'] == '#FFFFFF' and ('192x192', 'any') in sizes and ('512x512', 'any') in sizes and ('512x512', 'maskable') in sizes,
              'Manifest: standalone, brand colours, 192/512 icons + maskable')
        from PIL import Image
        ok = all(Image.open(os.path.join(SITE, i['src'].lstrip('/'))).size == tuple(int(x) for x in i['sizes'].split('x')) for i in man['icons'])
        check(ok and Image.open(os.path.join(SITE, 'icons/apple-touch-icon.png')).size == (180, 180), 'Icon files exist at the declared sizes (+ 180px Apple touch icon)')
        html = open(os.path.join(SITE, 'index.html')).read()
        check('rel="manifest"' in html and 'apple-mobile-web-app-capable' in html and 'icons/apple-touch-icon.png' in html and 'noindex' in html, 'index.html: manifest link, iOS meta tags, noindex kept')
        sw = open(os.path.join(SITE, 'sw.js')).read()
        shell = sw.split('const SHELL = [')[1].split('];')[0]
        check('supabase.co' in sw and 'supabase' not in shell.replace('supabase-js-2.117.2.umd.js', '') and 'mock' not in shell and "req.method !== 'GET'" in sw and 'authorization' in sw, 'Service worker: supabase.co / non-GET / Authorization requests are network-only; shell list has no data URLs')
        hdr = open(os.path.join(SITE, '_headers')).read()
        check("worker-src 'self'" in hdr and "manifest-src 'self'" in hdr and '/sw.js' in hdr and 'X-Robots-Tag: noindex' in hdr, '_headers: CSP allows the worker + manifest from this site only; sw.js re-checked; noindex')
        px = b.new_context(); pp = px.new_page()
        pp.goto(BASE + '/index.html#/today'); pp.wait_for_load_state('load')
        pp.wait_for_function('() => navigator.serviceWorker && navigator.serviceWorker.controller || navigator.serviceWorker.getRegistration().then(r => r && r.active)', timeout=15000)
        pp.reload(); pp.wait_for_timeout(1500)
        pp.evaluate("() => fetch('https://YOUR_PROJECT_REF.supabase.co/auth/v1/health').catch(() => null)")
        keys = pp.evaluate("async () => { const out = []; for (const n of await caches.keys()) { const c = await caches.open(n); (await c.keys()).forEach(r => out.push(n + ' ' + r.url)); } return out; }")
        check(keys and all(k.startswith('wcs-shell-') for k in keys), f'Service worker registered; one versioned cache ({len(keys)} entries)')
        check(not any('supabase.co' in k or '/rest/' in k or '/auth/' in k for k in keys), 'Cache Storage holds no Supabase responses (API/auth never cached)')
        check(all(k.split(' ', 1)[1].replace(BASE, '') in shell.replace("'", '').replace('\n', '').replace(' ', '').split(',') or k.endswith('/index.html') for k in keys), 'Cache Storage holds only the static shell files')
        px.set_offline(True); pp.reload(); pp.wait_for_timeout(1500)
        check(pp.locator('.topbar').count() == 1 and pp.locator('#view').count() == 1, 'Offline: the app shell still opens from the home screen')
        px.set_offline(False); px.close()
        errs = [e for e in errors if 'supabase.co' not in e]
        check(not errs, f'No console errors ({errs[:4]})')
        b.close()
    srv.shutdown()
    failed = [m for ok, m in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    if failed: print('FAILED:'); [print(' -', m) for m in failed]
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
