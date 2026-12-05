#!/usr/bin/env python3
"""Score log month dropdown: one month's entries and that month's leaderboard.

Promotion eligibility stays the all-time score. Test mode is not required (the mock
database is not in this repo). This boots the real pages with boot.js replaced by an
empty file, then fills an in-memory store. No network, no secrets.

Run: python3 tests/log_month_test.py
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import serve_site
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, 'site')
OUT = os.environ.get('WCT_SHOTS', os.path.join(ROOT, 'screenshots', 'log-month'))
os.makedirs(OUT, exist_ok=True)

SEED = r"""() => {
  document.body.classList.remove('auth-mode');
  const pill = document.getElementById('sync-pill');
  pill.className = 'sync-pill ok';
  pill.textContent = 'Saved';
  Store.init({ load() { return null; }, save() {}, clear() {} });
  const people = [
    ['Sam River', ['Inverness']],
    ['Casey Brook', ['Inverness']],
    ['Riley Quinn', ['Inverness']],
    ['Jordan Hale', ['Hoover']],
  ];
  const ids = {};
  people.forEach(([name, schools]) => {
    ids[name] = Store.addStaff({ name, schools, level: 0, levelSince: '2025-01-01', birthDate: '2000-01-15', by: 'Test Owner' }).id;
  });
  const add = (date, name, school, type) => Store.addScore({ date, staffId: ids[name], school, type, enteredBy: 'Test Owner' });
  add('2025-11-03', 'Sam River', 'Inverness', 'noshow');
  add('2025-12-15', 'Casey Brook', 'Inverness', 'special_event');
  add('2026-09-12', 'Jordan Hale', 'Hoover', 'special_event');
  add('2026-10-08', 'Casey Brook', 'Inverness', 'special_event');
  add('2026-10-09', 'Casey Brook', 'Inverness', 'special_event');
  add('2026-10-10', 'Sam River', 'Inverness', 'special_event');
  add('2026-10-18', 'Riley Quinn', 'Inverness', 'noshow');
  add('2026-10-19', 'Riley Quinn', 'Inverness', 'late');
  add('2026-10-20', 'Jordan Hale', 'Hoover', 'special_event');
  add('2026-11-02', 'Riley Quinn', 'Inverness', 'special_event');
  add('2026-11-02', 'Sam River', 'Inverness', 'made_meeting');
  add('2026-11-02', 'Jordan Hale', 'Hoover', 'made_meeting');
  App.role = 'owner';
  App.me = { id: 'u_test', name: 'Test Owner', email: 'owner@wct.test', staffId: null };
  App.ctx = { mock: true, profile: { role: 'owner', schools: ['Inverness', 'Hoover'], display_name: 'Test Owner' }, adapter: { status: { state: 'synced' }, leaderboard: {} }, session: { user: { id: 'u_test', email: 'owner@wct.test' } } };
  App.logFilters.month = null;
  App.logFilters.staffId = '';
  App.logFilters.school = '';
  App.logFilters.type = '';
  App.logFilters.deleted = false;
  App.logFilters.monthOpen = false;
  location.hash = '#/log';
  App.render();
  return {
    riley: ids['Riley Quinn'],
    month: App.logFilters.month,
    chicago: U.chicagoYmd().slice(0, 7),
    allTime: Store.total(ids['Riley Quinn']),
    oct: Store.total(ids['Riley Quinn'], '2026-10'),
    nov: Store.total(ids['Riley Quinn'], '2026-11'),
  };
}"""

fails, n = [], 0
def check(cond, msg):
    global n
    n += 1
    print(('  PASS ' if cond else '  FAIL ') + msg)
    if not cond:
        fails.append(msg)

def boot(pg):
    pg.route('**/js/boot.js', lambda route: route.fulfill(status=200, content_type='text/javascript', body='/* harness: sign-in skipped */'))
    pg.goto(URL + '#/log', wait_until='domcontentloaded')
    pg.wait_for_function('() => window.Store && window.App && window.U && window.App.views && window.App.views.log')
    return pg.evaluate(SEED)

def option_labels(pg):
    return pg.locator('#lf-month-menu [role="option"]').all_inner_texts()

def overflow(pg):
    return pg.evaluate(r"""() => {
      const out = []; const W = innerWidth;
      document.querySelectorAll('#view *, #nav *').forEach(e => {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        const txt = (e.innerText || '').trim(); if (!txt || e.children.length) return;
        const r = e.getBoundingClientRect();
        const clipped = (cs.textOverflow === 'ellipsis' || cs.overflowX === 'hidden') && e.scrollWidth > e.clientWidth + 1;
        if (clipped || (r.width > 0 && r.right > W + 1)) out.push((e.id || e.className || e.tagName) + ' ' + txt.slice(0, 40));
      });
      return out;
    }""")

srv, port = serve_site(SITE)
URL = f'http://127.0.0.1:{port}/index.html'
chrome = '/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=chrome) if chrome else p.chromium.launch()
    # Logic once, at desktop width. Screenshots at both widths.
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    pg = ctx.new_page()
    info = boot(pg)
    check(info['chicago'] == info['month'], f"defaults to the current America/Chicago month ({info['month']})")
    check(info['allTime'] == -1.5 and info['oct'] == -2.5 and info['nov'] == 1, f"Riley all-time {info['allTime']}, Oct {info['oct']}, Nov {info['nov']} (Oct 12 point values: no-show -2, late -0.5)")
    check('type="month"' not in pg.content() and pg.locator('input#lf-month').count() == 0, 'Month is not a text/month input')
    check(pg.locator('#lf-month').inner_text().startswith('November 2026'), 'closed control shows November 2026')
    # Current month is listed even after its scores are removed.
    still = pg.evaluate(r"""() => {
      const raw = Store.raw();
      raw.scores = raw.scores.filter(s => String(s.date).slice(0, 7) !== '2026-11');
      Store.replaceState(raw, 'test');
      App.logFilters.monthOpen = true;
      App.render();
      const labels = [...document.querySelectorAll('#lf-month-menu [role="option"]')].map(e => e.textContent);
      raw.scores = Store.raw().scores; // already replaced
      return labels;
    }""")
    # replaceState dropped November scores. Restore by re-seeding the page for the rest.
    check(any(t.startswith('November 2026') for t in still) and still[3].startswith('November 2026'), f'current month stays in the list with no rows, first month after the ranges {still}')
    ctx.close()

    for w, h, tag, mobile in [(1280, 900, 'desktop', False), (390, 844, 'phone', True)]:
        ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1)
        pg = ctx.new_page()
        info = boot(pg)
        pg.locator('#lf-month').click()
        pg.wait_for_selector('#lf-month-menu')
        labels = option_labels(pg)
        check(labels[:3] == ['All time', 'This year (2026)', 'Last year (2025)'], f'{tag}: All time, This year, Last year at the top {labels[:3]}')
        check(labels[3].startswith('November 2026') and any(t.startswith('October 2026') for t in labels) and any(t.startswith('September 2026') for t in labels) and labels[-1] == 'November 2025', f'{tag}: then months newest first {labels}')
        check('All months' not in labels and labels.count('All time') == 1, f'{tag}: All months replaced by All time, no duplicate')
        check(labels.index('October 2026') < labels.index('September 2026'), f'{tag}: October before September')
        # Menu stays on screen.
        box = pg.locator('#lf-month-menu').bounding_box()
        check(box and box['x'] >= -1 and box['x'] + box['width'] <= w + 1 and box['y'] >= 0 and box['y'] + box['height'] <= h - (70 if mobile else 0) + 1, f'{tag}: open menu inside the viewport {box}')
        opts = pg.locator('.month-opt')
        short = pg.evaluate('() => Math.min(...[...document.querySelectorAll(".month-opt")].map(e => e.getBoundingClientRect().height))')
        check(short >= 44, f'{tag}: month choices are at least 44px tall ({short})')
        off = overflow(pg)
        check(not off, f'{tag}: open menu does not clip or run off screen {off}')
        pg.screenshot(path=os.path.join(OUT, f'log-month-open-{tag}.png'))
        pg.locator('#lf-month-menu [data-month="2026-10"]').click()
        pg.wait_for_selector('#log-leaderboard')
        pg.wait_for_selector('#lf-month-menu', state='hidden')
        text = pg.locator('#view').inner_text()
        check('October 2026' in pg.locator('#lf-month').inner_text(), f'{tag}: October is the selected month')
        check('Casey Brook' in text and 'Sam River' in text and 'Riley Quinn' in text and 'Jordan Hale' in text, f'{tag}: October log lists that month')
        dates = [d.split('·')[0] for d in pg.locator('.log-meta').all_inner_texts()]
        check(dates and all('Oct' in d and 'Nov' not in d for d in dates), f'{tag}: every October log row is dated in October {dates}')
        lb = pg.locator('#log-leaderboard').inner_text()
        check('October 2026' in lb and 'Casey Brook' in lb and 'Sam River' in lb and 'Jordan Hale' in lb and 'Riley Quinn' not in lb, f'{tag}: October leaderboard is positive totals only {lb!r}')
        check('+2' in lb and '+1' in lb, f'{tag}: October leaderboard points')
        off = overflow(pg)
        check(not off, f'{tag}: October view does not clip {off}')
        if mobile:
            # Keep the month control, the leaderboard and the start of the log on screen together.
            pg.evaluate("() => document.querySelector('.toolbar').scrollIntoView({block:'start'})")
            nav_top = pg.locator('#nav').bounding_box()['y']
            lb_box = pg.locator('#log-leaderboard').bounding_box()
            month_box = pg.locator('#lf-month').bounding_box()
            first_log = pg.locator('.log-item').first.bounding_box()
            check(month_box['y'] >= 0 and 'October' in pg.locator('#lf-month').inner_text(), f'{tag}: selected month stays on screen')
            check(lb_box['y'] >= 0 and lb_box['y'] + lb_box['height'] <= nav_top + 1, f'{tag}: leaderboard sits fully above the bottom nav')
            check(first_log['y'] + first_log['height'] <= nav_top + 1, f'{tag}: first October log row sits above the bottom nav')
            pg.screenshot(path=os.path.join(OUT, f'log-october-{tag}.png'))
        else:
            pg.screenshot(path=os.path.join(OUT, f'log-october-{tag}.png'), full_page=True)
        # Ranges: This year / Last year (calendar years, America/Chicago) / All time filter the log AND the leaderboard.
        def pick(val):
            pg.locator('#lf-month').click(); pg.wait_for_selector('#lf-month-menu')
            pg.locator(f'#lf-month-menu [data-month="{val}"]').click()
            pg.wait_for_selector('#lf-month-menu', state='hidden'); pg.wait_for_selector('#log-leaderboard')
            return [d.split('·')[0].strip() for d in pg.locator('.log-meta').all_inner_texts()], pg.locator('#log-leaderboard').inner_text()
        def col(lb, school):
            return pg.locator('#log-leaderboard .lb-col', has_text=school).inner_text()
        dates, lb = pick('year:this')
        check('This year (2026)' in pg.locator('#lf-month').inner_text(), f'{tag}: This year is the selected range')
        check(len(dates) == 10 and pg.evaluate("App.logFilters.month") == 'year:this', f'{tag}: this-year log has the 10 entries dated 2026 ({len(dates)})')
        check(all('2025' not in d for d in dates) and 'Nov 3' not in ' '.join(dates) and 'Dec 15' not in ' '.join(dates), f'{tag}: no 2025 rows in This year {dates}')
        inv, hoo = col(lb, 'Inverness'), col(lb, 'Hoover')
        check('This year (2026)' in lb and 'Casey Brook' in inv and '+2' in inv and 'Sam River' in inv and '+1.5' in inv and 'Riley Quinn' not in inv, f'{tag}: this-year leaderboard Inverness, positive totals only {inv!r}')
        check('Jordan Hale' in hoo and '+2.5' in hoo, f'{tag}: this-year leaderboard Hoover {hoo!r}')
        off = overflow(pg); check(not off, f'{tag}: This year view does not clip {off}')
        pg.screenshot(path=os.path.join(OUT, f'log-this-year-{tag}.png'), full_page=not mobile)
        dates, lb = pick('year:last')
        inv, hoo = col(lb, 'Inverness'), col(lb, 'Hoover')
        check(len(dates) == 2 and 'Last year (2025)' in pg.locator('#lf-month').inner_text(), f'{tag}: last-year log has the 2 entries from 2025 {dates}')
        check('Last year (2025)' in lb and 'Casey Brook' in inv and '+1' in inv and 'Sam River' not in inv and 'No points in this period' in hoo, f'{tag}: last-year leaderboard (Sam −2 left off, Hoover empty) {lb!r}')
        pg.screenshot(path=os.path.join(OUT, f'log-last-year-{tag}.png'), full_page=not mobile)
        dates, lb = pick('')
        inv, hoo = col(lb, 'Inverness'), col(lb, 'Hoover')
        check(len(dates) == 12 and pg.locator('#lf-month').inner_text().startswith('All time'), f'{tag}: All time lists every entry ({len(dates)})')
        check('All time' in lb and 'Casey Brook' in inv and '+3' in inv and 'Sam River' not in inv and 'Riley Quinn' not in inv and '+2.5' in hoo, f'{tag}: all-time leaderboard, positive totals only {lb!r}')
        pg.screenshot(path=os.path.join(OUT, f'log-all-time-{tag}.png'), full_page=not mobile)
        if mobile:
            pg.locator('#lf-month').click(); pg.wait_for_selector('#lf-month-menu')
            short = pg.evaluate('() => Math.min(...[...document.querySelectorAll(".month-opt")].map(e => e.getBoundingClientRect().height))')
            box = pg.locator('#lf-month-menu').bounding_box()
            check(short >= 44 and box['x'] >= -1 and box['x'] + box['width'] <= w + 1, f'{tag}: range choices tappable (>=44px) and on screen ({short}, {box})')
            pg.screenshot(path=os.path.join(OUT, f'log-ranges-open-{tag}.png'))
            pg.keyboard.press('Escape')
        dates, lb = pick('2026-10')
        # Promotion eligibility is all-time, not the month on screen.
        pg.evaluate("(id) => { location.hash = '#/staff/' + id; }", info['riley'])
        pg.wait_for_selector('#next-level')
        card = pg.locator('#next-level').inner_text()
        tiles = pg.locator('.stat-tiles').inner_text()
        check('all-time' in card and 'below the 0 baseline' in card and '−1.5' in card and '−2.5' not in card, f'{tag}: promotion points stay all-time −1.5, not the October −2.5 or November +1')
        # CSS uppercases the tile label. This month is +1; all-time stays −1.5.
        check('ALL-TIME' in tiles and '−1.5' in tiles and 'THIS MONTH' in tiles and '+1' in tiles, f'{tag}: this month +1, all-time −1.5 ({tiles!r})')
        pg.locator('#next-level').screenshot(path=os.path.join(OUT, f'promotion-all-time-{tag}.png'))
        # Switching the log back to November does not change that card.
        pg.evaluate("() => { location.hash = '#/log'; }")
        pg.wait_for_selector('#lf-month')
        pg.locator('#lf-month').click()
        pg.locator('#lf-month-menu [data-month="2026-11"]').click()
        pg.wait_for_selector('#log-leaderboard')
        nov = pg.locator('#view').inner_text()
        check('Riley Quinn' in pg.locator('#log-leaderboard').inner_text() and 'November 2026' in pg.locator('#log-leaderboard').inner_text(), f'{tag}: November leaderboard includes Riley')
        check('Oct' not in pg.locator('.log-list').inner_text(), f'{tag}: October entries are not in the November log')
        pg.evaluate("(id) => { location.hash = '#/staff/' + id; }", info['riley'])
        pg.wait_for_selector('#next-level')
        card2 = pg.locator('#next-level').inner_text()
        check(card2 == card and '−1.5' in card2 and '+1' not in card2.split('Points')[-1][:80], f'{tag}: promotion text unchanged after viewing November')
        ctx.close()
    b.close()
srv.shutdown()
print(f'\n{n - len(fails)}/{n} checks passed')
print('screenshots ->', OUT)
if fails:
    print('FAILED:')
    for f in fails:
        print(' - ' + f)
    sys.exit(1)
