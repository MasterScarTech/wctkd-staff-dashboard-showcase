"""Text-wrapping regression test (TEST MODE, no network): on every role's screens at 360, 390 and 1280 px
nothing meaningful is cut off with an ellipsis / overflow:hidden, nothing runs past the screen edge, and every
dropdown is wide enough for its current choice. Run: python3 tests/wrap_test.py"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import serve_site
from playwright.sync_api import sync_playwright
SITE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'site')
srv, port = serve_site(SITE); URL = f'http://127.0.0.1:{port}/index.html?mock=1'
SCAN = r"""() => {
  const out = []; const W = innerWidth;
  const desc = e => (e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : ''));
  document.querySelectorAll('#view *, #nav *, .topbar *, header *, .modal *').forEach(e => {
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || !e.offsetParent && cs.position !== 'fixed') return;
    const txt = (e.innerText || e.value || '').trim(); if (!txt) return;
    const clipped = (cs.textOverflow === 'ellipsis' || cs.overflow === 'hidden' || cs.overflowX === 'hidden') && e.scrollWidth > e.clientWidth + 1;
    const r = e.getBoundingClientRect();
    let sc = false; for (let p = e.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX)) { sc = true; break; } }
    const offscreen = !sc && r.width > 0 && r.right > W + 1 && e.children.length === 0;
    if (clipped || offscreen) out.push({ el: desc(e), why: clipped ? 'clipped' : 'past-viewport', text: txt.slice(0, 80), sw: e.scrollWidth, cw: e.clientWidth, right: Math.round(r.right) });
  });
  return out; }"""
SEL = """() => [...document.querySelectorAll('select')].filter(s => s.offsetParent).map(s => { const cs = getComputedStyle(s); const c = document.createElement('canvas').getContext('2d'); c.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
  const avail = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); const cur = c.measureText((s.options[s.selectedIndex] || {}).text || '').width;
  return { id: s.id, avail: Math.round(avail), cur: Math.round(cur) }; }).filter(x => x.cur > x.avail + 1)"""
ROLES = [('owner@wct.test', 'owner-pass-1', ['today', 'staff', 'staff/st_seed01', 'staff/st_seed02', 'log', 'notes', 'schedule', 'settings', 'settings/users', 'settings/audit', 'settings/checklists']),
         ('head@wct.test', 'head-pass-1', ['today', 'staff', 'staff/st_seed01', 'log', 'notes', 'schedule', 'settings']),
         ('staff@wct.test', 'staff-pass-1', ['me'])]
fails, n = [], 0
def check(cond, msg):
    global n; n += 1
    print(('  PASS ' if cond else '  FAIL ') + msg)
    if not cond: fails.append(msg)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome') if os.path.exists('/usr/bin/google-chrome') else p.chromium.launch()
    for W, H in [(360, 800), (390, 844), (1280, 800)]:
        ctx = b.new_context(viewport={'width': W, 'height': H}, is_mobile=W < 600, has_touch=W < 600); pg = ctx.new_page()
        for i, (email, pw, routes) in enumerate(ROLES):
            pg.goto(URL + ('&mockreset=1' if i == 0 else '') + '#/today')
            if i: pg.evaluate('Auth.signOut()'); pg.wait_for_timeout(400)
            pg.wait_for_selector('#login-email'); pg.fill('#login-email', email); pg.fill('#login-password', pw); pg.click('#login-submit')
            pg.wait_for_selector('.page-head, .school-card, #me-page, .pv-hello', timeout=15000); pg.wait_for_timeout(500)
            if i == 0:   # longest level name on one profile, a score so the milestone tile has text
                pg.evaluate("() => { Store.setLevel('st_seed01', 1, { by: 'Owner', date: '2026-07-06' }); Store.setLevel('st_seed02', 0, { by: 'Owner', date: '2026-07-06' }); Store.addScore({ date: U.todayYmd(), staffId: 'st_seed01', school: 'Inverness', type: 'made_meeting', enteredBy: 'Owner' }); }")
                pg.wait_for_timeout(600)
            bad_clip, bad_sel = [], []
            for r in routes:
                pg.goto(URL + '#/' + r); pg.wait_for_timeout(600)
                bad_clip += [f"{r}: {x['el']} \"{x['text'][:40]}\" ({x['why']})" for x in pg.evaluate(SCAN) if 'sr-only' not in x['el']]
                bad_sel += [f"{r}: #{x['id']} needs {x['cur']} has {x['avail']}" for x in pg.evaluate(SEL)]
            who = email.split('@')[0]
            check(not bad_clip, f'{W}px {who}: no cut-off or off-screen text ' + (str(bad_clip[:4]) if bad_clip else ''))
            check(not bad_sel, f'{W}px {who}: every dropdown shows its current choice in full ' + (str(bad_sel[:4]) if bad_sel else ''))
            if who in ('owner', 'staff'):
                pg.goto(URL + '#/' + ('staff/st_seed01' if who == 'owner' else 'me')); pg.wait_for_timeout(600)
                ts = pg.evaluate("() => [...document.querySelectorAll('.tile-s')].map(e => [getComputedStyle(e).whiteSpace, getComputedStyle(e).textOverflow, e.scrollWidth <= e.clientWidth + 1])")
                check(ts and all(w != 'nowrap' and t != 'ellipsis' and fit for w, t, fit in ts), f'{W}px {who}: stat tile sub-text (Next milestone perk) wraps, no ellipsis {ts}')
        ch = pg.evaluate("() => { const b = document.querySelector('#by-chip b'); const cs = getComputedStyle(b); return [cs.textOverflow, b.scrollWidth <= b.clientWidth + 1]; }")
        check(ch[0] != 'ellipsis' and ch[1], f'{W}px: account name chip is not cut off {ch}')
        ctx.close()
    b.close()
print(f'\n{n - len(fails)}/{n} checks passed')
if fails: print('FAILED:'); [print(' - ' + f) for f in fails]; sys.exit(1)
