#!/usr/bin/env python3
"""Screenshots of the cloud version in TEST MODE (?mock=1, throwaway browser data; touches no real data)."""
import os, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import serve_site
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'screenshots'); os.makedirs(OUT, exist_ok=True)
srv, port = serve_site(os.path.join(ROOT, 'site')); URL = f'http://127.0.0.1:{port}/index.html?mock=1'
def login(pg, e, pw, sel):
    pg.goto(URL + '&mockreset=1#/today'); pg.wait_for_selector('#login-email'); pg.fill('#login-email', e); pg.fill('#login-password', pw); pg.click('#login-submit'); pg.wait_for_selector(sel)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for w, h, tag in [(1280, 860, 'desktop'), (390, 844, 'phone')]:
        ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if w < 600 else 1); pg = ctx.new_page()
        pg.goto(URL + '&mockreset=1#/today'); pg.wait_for_selector('#login-email'); pg.screenshot(path=f'{OUT}/signin-{tag}.png')
        login(pg, 'owner@wct.test', 'owner-pass-1', '.school-card')
        pg.evaluate('''() => { const kt = 'st_seed01'; Store.setLevel(kt, 1, {by: App.me.name, date: '2026-09-01'});
          Store.scheduleFor(U.todayYmd()).slice(0, 4).forEach((x, i) => Store.setAttendance({date: U.todayYmd(), staffId: x.staffId, school: x.school, type: i === 2 ? 'late' : 'showed', enteredBy: App.me.name}));
          Store.addNote({date: U.todayYmd(), staffId: kt, kind: 'feedback', author: App.me.name, text: 'Great energy with the Little Tigers class.'}); }''')
        pg.wait_for_function('() => Auth.adapter.outbox.size === 0'); pg.wait_for_timeout(300)
        pg.screenshot(path=f'{OUT}/today-owner-{tag}.png')
        pg.goto(URL + '#/settings/users'); pg.wait_for_selector('#users-list'); pg.wait_for_timeout(300); pg.screenshot(path=f'{OUT}/users-owner-{tag}.png', full_page=True)
        sp = ctx.new_page(); sp.goto(URL + '#/today'); sp.wait_for_selector('#login-email')
        sp.fill('#login-email', 'staff@wct.test'); sp.fill('#login-password', 'staff-pass-1'); sp.click('#login-submit'); sp.wait_for_selector('#me-page'); sp.wait_for_timeout(500)
        sp.screenshot(path=f'{OUT}/staff-home-{tag}.png', full_page=True)
        ctx.close()
    b.close()
srv.shutdown(); print('screenshots ->', OUT, sorted(os.listdir(OUT)))
