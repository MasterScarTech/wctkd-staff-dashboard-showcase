#!/usr/bin/env python3
"""LIVE: import a backup made by the ORIGINAL v1 app into the real project (owner, type REPLACE),
then compare row counts in Postgres. Run /tmp/live-reset.sql (or the cleanup) afterwards."""
# Safety: this test's cleanup/import wipes ALL activity data. Refuse to run once the real owner account exists.
import subprocess as _sp
if _sp.run(['/tmp/rpsql', '-Atc', "select count(*) from auth.users where email not like 'wct-livetest-%'"], capture_output=True, text=True).stdout.strip() not in ('', '0') and __import__('os').environ.get('WCT_ALLOW_DESTRUCTIVE') != '1':
    raise SystemExit('Refusing to run: real accounts exist (go-live). This test wipes activity data. Use tests/live_security_test.py instead.')

import json, os, sys, tempfile, subprocess
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
V1 = os.path.join(os.path.dirname(ROOT), 'wct-staff-dashboard', 'index.html')
URL = os.environ.get('WCT_URL', 'http://127.0.0.1:8788/')
U = json.load(open('/tmp/wct-test-users.json'))
sql = lambda q: subprocess.run(['/tmp/rpsql', '-Atc', q], capture_output=True, text=True, check=True).stdout.strip()
ok_all = True
def check(c, m):
    global ok_all; ok_all &= bool(c); print(('  PASS ' if c else '  FAIL ') + m, flush=True)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    vp = b.new_context().new_page(); vp.goto('file://' + V1 + '#/today'); vp.wait_for_selector('.school-card')
    vp.evaluate('''() => { Store.setEnteredBy('Owner'); const L = Store.listStaff();
      for (let d = 1; d <= 28; d++) for (let i = 0; i < 15; i++) Store.addScore({date: '2026-09-' + String(d).padStart(2, '0'), staffId: L[i].id, school: 'Inverness', type: 'showed', enteredBy: 'Owner'});
      Store.setLevel(L[0].id, 2, {by: 'Owner', date: '2026-09-01'});
      Store.addNote({date: '2026-09-05', staffId: L[0].id, kind: 'feedback', author: 'Owner', text: 'v1 note'});
      Store.addReview({staffId: L[0].id, month: '2026-09', teaching: 5, energy: 4, leadership: 4, comment: 'v1 review', reviewer: 'Owner'}); }''')
    data = json.loads(vp.evaluate('Store.exportJSON()'))['data']
    path = os.path.join(tempfile.mkdtemp(), 'v1.json'); open(path, 'w').write(vp.evaluate('Store.exportJSON()'))
    pg = b.new_context().new_page(); pg.set_viewport_size({'width': 1280, 'height': 900})
    pg.goto(URL + '#/today'); pg.wait_for_selector('#login-email', timeout=20000)
    pg.fill('#login-email', U['owner']['email']); pg.fill('#login-password', U['owner']['password']); pg.click('#login-submit'); pg.wait_for_selector('.school-card', timeout=20000)
    pg.goto(URL + '#/settings'); pg.wait_for_selector('#import-card')
    pg.set_input_files('#backup-file', path); pg.wait_for_selector('#confirm-text'); pg.fill('#confirm-text', 'REPLACE'); pg.click('#confirm-ok')
    pg.wait_for_function('() => Auth.adapter.outbox.size === 0 && !Auth.adapter.flushing', timeout=60000)
    n = int(sql('select count(*) from public.score_entries'))
    check(n == len(data['scores']) == 420, f'420 scores imported in chunks ({n})')
    check(sql('select count(*) from public.checklist_items') == str(len(data['tasks'])), f"checklist items ({len(data['tasks'])})")
    check(sql('select count(*) from public.reviews') == '1' and sql('select count(*) from public.notes') == '1' and sql("select string_agg(id, ',') from public.staff where level = 2") == [x['id'] for x in data['staff'] if x.get('level') == 2][0], 'review, note, level')
    pg.reload(); pg.wait_for_selector('#import-card', timeout=20000)
    check(pg.evaluate('Store.listScores().length') == 420, 'reload reads them back')
    b.close()
sys.exit(0 if ok_all else 1)
