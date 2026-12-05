/* App shell: routing, event delegation, shared actions and the Today view. */
(function (global) {
  'use strict';
  const U = global.U, UI = global.UI, S = global.Store;
  const T = S.SCORE_TYPES;
  const icon = UI.icon, esc = U.esc;

  const App = global.App = {
    day: U.todayYmd(),
    flash: null,
    views: {},
    actions: {},
    route: { name: 'today', id: null },
  };

  /* ---------- helpers shared by views ---------- */
  App.staffName = id => { const s = S.getStaff(id); return s ? s.name : 'Former staff'; };
  App.levelName = l => (l === null || l === undefined || l === '') ? 'Unassigned' : S.LEVELS[l];
  App.levelPill = l => '<span class="level-pill lv' + (l === null || l === undefined ? 'x' : l) + '">' + esc(App.levelName(l)) + '</span>';
  /** 'A. Sample' sorts as 'sample a' so lists read by last name. */
  App.sortName = n => { const w = String(n).replace(/\./g, ' ').trim().split(/\s+/); return (w.length > 1 ? w[w.length - 1] + ' ' + w.slice(0, -1).join(' ') : w[0] || '').toLowerCase(); };
  App.thisMonth = () => U.todayYmd().slice(0, 7);

  /** Who is entering data: always the signed-in account's display name (stamped on every entry). */
  App.needBy = function () { return Promise.resolve(App.me ? App.me.name : (S.settings().enteredBy || '')); };

  /* ---------- roles ---------- */
  App.role = null;
  const PERMS = {
    write: ['owner', 'head_instructor'],          // score, notes, reviews, checklists, schedule, add/edit staff
    score: ['owner', 'head_instructor', 'administrator'],   // attendance + points (add, void, undo)
    deleteStaff: ['owner'], editTemplates: ['owner'], editMilestones: ['owner'], users: ['owner'], importBackup: ['owner'],
    auditLog: ['owner'],
  };
  App.can = what => !!(App.role && PERMS[what] && PERMS[what].includes(App.role));

  /* Administrators (full-time, not tracked): attendance + points only. Every other write is
     blocked here (and hidden by the CSS below), never sent by the cloud adapter, and refused by
     the database (RLS). Reading the roster/schedule/log is allowed. */
  App.adm = () => App.role === 'administrator';
  // Checklist check-offs (Oct 6 2026): owner, head instructors and administrators (task-toggle / task-sub are
  // not in ADM_BLOCKED). Staff can never check their own items; the database refuses it too.

  /* Staff data policy (Oct 2026). The database enforces all of this (RLS); these helpers only decide
     what to show. Head instructors see notes, reviews, private notes and phone/email only for staff at
     their assigned school(s) (profiles.schools, set by the owner); birth dates are owner-only. */
  App.isOwner = () => App.role === 'owner';
  App.mySchools = () => (App.isOwner() ? S.SCHOOLS.slice() : App.role === 'head_instructor' ? ((App.ctx && App.ctx.profile && App.ctx.profile.schools) || []) : []);
  App.schoolOk = s => !!s && (App.isOwner() || (App.role === 'head_instructor' && (s.schools || []).some(sc => App.mySchools().includes(sc))));
  /** Eligibility for the next level's age rule without the birth date: { ok, month, minAge } or null. */
  App.ageStatus = s => { const m = (S.raw().meta || {}).ageStatus || {}; return m[s.id] || null; };
  const ADM_BLOCKED = ['add-day-shift', 'perk-given', 'note-add', 'note-edit', 'note-delete', 'override-add', 'override-delete',
    'shift-add', 'shift-edit', 'sched-file', 'tpl-add', 'tpl-delete', 'tpl-edit', 'tpl-move', 'tpl-reset', 'ms-add', 'ms-edit', 'ms-delete',
    'promote', 'quick-level', 'review-add', 'review-edit', 'review-delete', 'staff-add', 'staff-edit', 'staff-archive', 'staff-unarchive',
    'staff-delete', 'task-delete', 'task-edit', 'task-sync', 'user-invite', 'user-rename', 'user-role',
    'user-staff', 'invite-delete', 'backup-import', 'backup-export', 'imp-apply', 'imp-new', 'imp-mode', 'imp-eff', 'imp-cancel'];
  App.ADM_BLOCKED = ADM_BLOCKED;
  const ADM_MSG = 'Administrators can mark attendance, points and checklist check-offs only.';
  const admBlocked = name => App.adm() && ADM_BLOCKED.includes(name);
  (function admStyle() {
    const css = ADM_BLOCKED.filter(n => n !== 'quick-level').map(n => 'body.administrator-mode [data-action="' + n + '"],body.administrator-mode [data-change="' + n + '"]').join(',') +
      ',body.administrator-mode [data-form="task-add"],body.administrator-mode .adm-hide{display:none!important}';
    const st = document.createElement('style'); st.id = 'adm-style'; st.textContent = css; document.head.appendChild(st);
  })();

  /** Pick one staff member (for covers etc.). Resolves with id or null. */
  App.pickStaff = function (o) {
    return new Promise(resolve => {
      let done = false;
      const all = S.listStaff().filter(s => !(o.exclude || []).includes(s.id));
      const groups = o.groups ? o.groups(all) : [{ label: '', list: all }];
      const body = '<div class="search-field">' + icon('search') + '<input id="pick-q" type="search" placeholder="Search staff" autocomplete="off"></div>' +
        groups.filter(g => g.list.length).map(g => (g.label ? '<h4 class="group-label">' + esc(g.label) + '</h4>' : '') +
          '<div class="pick-list">' + g.list.map(s => '<button class="pick-item" data-pick="' + s.id + '" data-name="' + esc(U.normName(s.name)) + '"><span class="avatar">' + esc(initials(s.name)) + '</span><span class="pick-name">' + esc(s.name) + '</span><span class="pick-meta">' + s.schools.map(UI.schoolTag).join(' ') + '</span></button>').join('') + '</div>').join('');
      UI.openModal({
        title: o.title, subtitle: o.subtitle, body,
        onClose: () => { if (!done) { done = true; resolve(null); } },
        onMount: el => {
          el.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => { done = true; UI.closeModal(); resolve(b.dataset.pick); }));
          const q = el.querySelector('#pick-q');
          q.addEventListener('input', () => {
            const v = U.normName(q.value);
            el.querySelectorAll('[data-pick]').forEach(b => { b.hidden = v && !b.dataset.name.includes(v); });
          });
        },
      });
    });
  };
  function initials(name) { return name.replace(/\./g, ' ').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase(); }
  App.initials = initials;

  /* ---------- routing ---------- */
  function parseHash() {
    const h = (location.hash || '#/today').replace(/^#\/?/, '').split('/');
    return { name: h[0] || 'today', id: h[1] ? decodeURIComponent(h[1]) : null };
  }
  App.go = function (hash) { if (location.hash === hash) App.render(); else location.hash = hash; };

  const NAV = [
    { name: 'today', label: 'Today', icon: 'calendar' },
    { name: 'staff', label: 'Staff', icon: 'users' },
    { name: 'log', label: 'Log', icon: 'list' },
    { name: 'notes', label: 'Notes', icon: 'note', hideFor: ['administrator'] },
    { name: 'schedule', label: 'Schedule', icon: 'grid' },
    { name: 'settings', label: 'More', icon: 'gear' },
  ];

  App.renderChrome = function () {
    const staffMode = App.role === 'staff';
    document.body.classList.toggle('staff-mode', staffMode);
    document.body.classList.toggle('administrator-mode', App.adm());
    const chip = document.getElementById('by-chip');
    const roleLabel = (global.Auth && global.Auth.ROLE_LABEL[App.role]) || '';
    chip.innerHTML = icon('user') + '<span class="by-label">' + esc(roleLabel) + '</span><b>' + esc(App.me ? App.me.name : '') + '</b>';
    chip.setAttribute('aria-label', 'Account: ' + (App.me ? App.me.name : '') + ' (' + roleLabel + '). Change password or sign out');
    const active = App.route.name === 'profile' ? 'staff' : App.route.name;
    document.getElementById('nav').innerHTML = NAV.filter(n => !(n.hideFor || []).includes(App.role)).map(n =>
      '<a href="#/' + n.name + '" class="nav-item' + (active === n.name ? ' on' : '') + '"' + (active === n.name ? ' aria-current="page"' : '') + '>' + icon(n.icon) + '<span>' + n.label + '</span></a>').join('');
  };

  App.render = function () {
    if (!App.role) return;                         // not signed in yet (auth screens own #view)
    const r = parseHash();
    if (r.name === 'staff' && r.id) r.name = 'profile';
    if (App.role === 'staff') { r.name = 'me'; r.id = null; }          // staff only ever see their own page
    else if (r.name === 'me' || r.name === 'preview') r.name = 'today';
    if (App.adm() && r.name === 'notes') r.name = 'today';              // administrators don't see notes
    App.route = r;
    const view = App.views[r.name] || App.views.today;
    // keep focus + caret on filter inputs across re-renders
    const ae = document.activeElement; const fid = ae && ae.id && ae.closest('#view') ? ae.id : null;
    let sel = null; try { sel = fid && ae.selectionStart !== undefined ? [ae.selectionStart, ae.selectionEnd] : null; } catch (e) { sel = null; }
    App.renderChrome();
    const main = document.getElementById('view');
    main.innerHTML = view(r) || '';
    main.dataset.view = r.name;
    if (fid) { const el = document.getElementById(fid); if (el) { el.focus({ preventScroll: true }); if (sel) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* ignore */ } } }
    if (App.flash) {
      const el = main.querySelector('[data-key="' + App.flash + '"]');
      if (el) { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 900); }
      App.flash = null;
    }
    if (App.afterRender) { const f = App.afterRender; App.afterRender = null; f(main); }
  };
  let lastRoute = '';
  window.addEventListener('hashchange', () => {
    const now = location.hash.split('/').slice(0, 2).join('/');
    App.render();
    if (now !== lastRoute) window.scrollTo(0, 0);
    lastRoute = now;
  });

  /* ---------- event delegation ---------- */
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = App.actions[el.dataset.action];
    if (fn && admBlocked(el.dataset.action)) { e.preventDefault(); UI.toast(ADM_MSG, { type: 'error' }); return; }
    if (fn) { e.preventDefault(); fn(el, e); }
  });
  document.addEventListener('change', e => {
    const el = e.target.closest('[data-change]');
    if (el && admBlocked(el.dataset.change)) { UI.toast(ADM_MSG, { type: 'error' }); App.render(); return; }
    if (el && App.actions[el.dataset.change]) App.actions[el.dataset.change](el, e);
  });
  document.addEventListener('input', e => {
    const el = e.target.closest('[data-input]');
    if (el && admBlocked(el.dataset.input)) return;
    if (el && App.actions[el.dataset.input]) App.actions[el.dataset.input](el, e);
  });

  /* ==================================================================== */
  /* TODAY                                                                 */
  /* ==================================================================== */
  const ATT_BTNS = [
    { type: 'showed', label: 'Showed', ic: 'check' },
    { type: 'late', label: 'Late', ic: 'clock' },
    { type: 'noshow_cover', label: 'No-show<br>+ cover', ic: 'swap' },
    { type: 'noshow', label: 'No-show', ic: 'x' },
  ];

  App.views.today = function () {
    const day = App.day;
    const sched = S.scheduleFor(day);
    const filter = S.settings().schoolFilter || 'all';
    const schools = filter === 'all' ? S.SCHOOLS : [filter];
    const isToday = day === U.todayYmd();
    const shown = sched.filter(x => schools.includes(x.school));
    const marked = shown.filter(x => S.attendanceFor(day, x.staffId, x.school)).length;

    let h = '<section class="daybar card">' +
      '<div class="daybar-row">' +
        '<button class="icon-btn lg" data-action="day-prev" aria-label="Previous day">' + icon('chevL') + '</button>' +
        '<div class="daybar-mid"><div class="daybar-title">' + (isToday ? '<span class="today-dot">Today</span>' : '') + esc(U.fmtDateLong(day)) + '</div>' +
          '<label class="date-input"><span class="sr-only">Pick a date</span><input type="date" id="day-picker" value="' + day + '" data-change="day-set"></label></div>' +
        '<button class="icon-btn lg" data-action="day-next" aria-label="Next day">' + icon('chevR') + '</button>' +
      '</div>' +
      '<div class="daybar-row sub">' +
        '<div class="seg" role="group" aria-label="School">' + ['all', ...S.SCHOOLS].map(s => '<button class="seg-btn' + (filter === s ? ' on' : '') + '" data-action="school-filter" data-school="' + s + '" aria-pressed="' + (filter === s) + '">' + (s === 'all' ? 'Both' : s) + '</button>').join('') + '</div>' +
        (isToday ? '' : '<button class="btn ghost sm" data-action="day-today">Jump to today</button>') +
      '</div>' +
      '<div class="daybar-stats"><span><b>' + shown.length + '</b> on shift</span><span><b>' + marked + '</b> marked</span><span><b>' + (shown.length - marked) + '</b> to go</span>' +
        '<button class="btn primary sm push" data-action="quick-add">' + icon('plus') + 'Meeting / event points</button></div>' +
    '</section>';

    if (!App.adm()) h += pendingPerksCard();

    h += '<div class="schools' + (schools.length === 1 ? ' single' : '') + '">';
    schools.forEach(school => { h += schoolCard(school, sched.filter(x => x.school === school), day); });
    h += '</div>';
    h += leaderboardCard(day.slice(0, 7));
    return h;
  };

  function pendingPerksCard() {
    const rows = [];
    S.listStaff().forEach(s => S.milestoneStatus(s.id).pending.forEach(m => rows.push({ s, m })));
    if (!rows.length) return '';
    return '<section class="card perks-card"><header class="card-head"><h3>' + icon('award') + 'Milestones reached</h3><span class="muted">Perk not marked as given yet</span></header>' +
      rows.slice(0, 8).map(r => '<div class="perk-row"><a href="#/staff/' + r.s.id + '" class="perk-name">' + esc(r.s.name) + '</a><span class="perk-what">' + r.m.points + ' pts · ' + esc(r.m.perk || 'Perk not set') + '</span>' +
        '<button class="btn ghost sm" data-action="perk-given" data-staff="' + r.s.id + '" data-ms="' + r.m.id + '">' + icon('check') + 'Given</button></div>').join('') +
      (rows.length > 8 ? '<p class="muted small">+' + (rows.length - 8) + ' more on the Staff tab</p>' : '') + '</section>';
  }

  function schoolCard(school, list, day) {
    const cls = school === 'Hoover' ? 'hoo' : 'inv';
    const unmarked = list.filter(x => !S.attendanceFor(day, x.staffId, x.school));
    let h = '<section class="school-card ' + cls + '" aria-label="' + school + '">' +
      '<header class="school-head"><div><h2>' + school + '</h2><span class="school-count">' + list.length + ' on shift' + (list.length ? ' · ' + (list.length - unmarked.length) + ' marked' : '') + '</span></div>' +
      (unmarked.length > 1 ? '<button class="btn on-head sm" data-action="mark-rest" data-school="' + school + '">' + icon('check') + 'Rest showed</button>' : '') + '</header>';
    if (!list.length) {
      h += UI.empty('calendar', 'Nobody on the schedule', 'No ' + school + ' shifts on ' + U.DOW_NAMES[U.dowOf(day)] + 's' + (S.listOverrides().some(o => o.date === day) ? ' after date changes.' : '.'),
        '<button class="btn ghost sm" data-action="add-day-shift" data-school="' + school + '">' + icon('plus') + 'Add someone for this day</button>');
    } else {
      h += '<ul class="shift-list">' + list.map(x => shiftRow(x, day)).join('') + '</ul>';
    }
    const covers = S.coversOn(day).filter(c => c.school === school);
    if (covers.length) h += '<div class="covers-line">' + icon('swap') + covers.map(c => '<span><b>' + esc(App.staffName(c.staffId)) + '</b> covered for ' + esc(App.staffName(c.coveredForId)) + ' ' + UI.ptsBadge(c.points) + '</span>').join('') + '</div>';
    if (list.length) h += '<footer class="school-foot"><button class="link-btn" data-action="add-day-shift" data-school="' + school + '">' + icon('plus') + 'Add someone for this day</button></footer>';
    return h + '</section>';
  }

  function shiftRow(x, day) {
    const s = S.getStaff(x.staffId);
    const att = S.attendanceFor(day, x.staffId, x.school);
    const key = day + '|' + x.staffId + '|' + x.school;
    const st = S.streak(x.staffId);
    const extras = S.listScores({ date: day, staffId: x.staffId }).filter(sc => T[sc.type].kind === 'extra');
    const noteCount = S.listNotes({ date: day, staffId: x.staffId }).length;
    const pend = S.milestoneStatus(x.staffId).pending.length;
    let chip = '';
    if (att) {
      chip = '<span class="status-chip st-' + att.type + '">' + esc(T[att.type].short) + ' ' + U.fmtPts(att.points) + '</span>';
    }
    let meta = [];
    if (x.role) meta.push(esc(x.role));
    if (x.source === 'date') meta.push('<span class="tiny-tag">One-off</span>');
    if (st.current >= 3) meta.push('<span class="streak-mini" title="Perfect-attendance streak">' + icon('flame') + st.current + '</span>');
    if (pend) meta.push('<span class="perk-mini" title="Milestone reached">' + icon('award') + '</span>');
    let below = [];
    if (att && att.type === 'noshow_cover' && att.coverStaffId) below.push(icon('swap') + 'Covered by <b>' + esc(App.staffName(att.coverStaffId)) + '</b>');
    extras.forEach(e => below.push(esc(T[e.type].short) + ' ' + UI.ptsBadge(e.points)));
    if (noteCount) below.push(icon('note') + noteCount + ' note' + (noteCount > 1 ? 's' : ''));
    if (att) below.push('<span class="by">by ' + esc(att.enteredBy || '?') + '</span>');

    const data = ' data-staff="' + x.staffId + '" data-school="' + x.school + '" data-shift="' + esc(x.key) + '"';
    return '<li class="shift' + (att ? ' marked m-' + att.type : '') + '" data-key="' + esc(key) + '">' +
      '<div class="shift-top">' +
        '<a class="shift-name" href="#/staff/' + s.id + '"><span class="avatar sm">' + esc(initials(s.name)) + '</span><span><b>' + esc(s.name) + '</b><span class="shift-time">' + esc(U.fmtRange(x.start, x.end) || 'Time not set') + (meta.length ? ' · ' + meta.join(' ') : '') + '</span></span></a>' +
        chip +
      '</div>' +
      '<div class="score-btns" role="group" aria-label="Score ' + esc(s.name) + '">' +
        ATT_BTNS.map(b => {
          const on = att && att.type === b.type;
          return '<button class="sb sb-' + b.type + (on ? ' on' : '') + '" data-action="att" data-type="' + b.type + '"' + data + ' aria-pressed="' + !!on + '">' + icon(b.ic) + '<span class="sb-l">' + b.label + '</span><span class="sb-p">' + U.fmtPts(T[b.type].pts) + '</span></button>';
        }).join('') +
        '<button class="sb sb-more" data-action="row-more"' + data + ' aria-label="More options for ' + esc(s.name) + '">' + icon('more') + '<span class="sb-l">More</span></button>' +
      '</div>' +
      (below.length ? '<div class="shift-below">' + below.join('<span class="dot" aria-hidden="true">·</span>') + '</div>' : '') +
    '</li>';
  }

  function leaderboardCard(month, rowsFor, noLinks, label) {
    // month: 'YYYY-MM', or for the Score log also 'YYYY' (a calendar year) or '' (all time) with a label.
    const isMonth = /^\d{4}-\d{2}$/.test(month || '');
    const cols = S.SCHOOLS.map(school => {
      const rows = rowsFor ? rowsFor(school) : S.leaderboard(school, month, 3);
      return '<div class="lb-col ' + (school === 'Hoover' ? 'hoo' : 'inv') + '"><h4>' + school + '</h4>' +
        (rows.length ? '<ol class="lb-list">' + rows.map(r => { const rank = 1 + rows.filter(o => o.pts > r.pts).length; return '<li class="lb-row r' + rank + '"><span class="lb-rank" aria-label="Rank ' + rank + '">' + rank + '</span>' + (noLinks ? '<span class="lb-name">' + esc(r.staff.name) + '</span>' : '<a href="#/staff/' + r.staff.id + '">' + esc(r.staff.name) + '</a>') + UI.ptsBadge(r.pts) + '</li>'; }).join('') + '</ol>'
          : '<p class="lb-empty">' + (isMonth ? 'No points yet this month.' : 'No points in this period.') + '</p>') + '</div>';
    }).join('');
    return '<section class="card leaderboard"><header class="card-head"><h3>' + icon('trophy') + 'Leaderboard</h3><span class="muted">' + esc(label || (isMonth ? U.monthLabel(month) : 'All time')) + ' · top 3</span></header><div class="lb-cols">' + cols + '</div></section>';
  }

  App.leaderboardCard = leaderboardCard;

  /* ---------- Today actions ---------- */
  const A = App.actions;
  A['day-prev'] = () => { App.day = U.addDays(App.day, -1); App.render(); };
  A['day-next'] = () => { App.day = U.addDays(App.day, 1); App.render(); };
  A['day-today'] = () => { App.day = U.todayYmd(); App.render(); };
  A['day-set'] = el => { if (el.value) { App.day = el.value; App.render(); } };
  A['school-filter'] = el => S.setSetting('schoolFilter', el.dataset.school);

  function scoreToast(name, type, pts, res, by) {
    UI.buzz();
    UI.toast('<b>' + esc(name) + '</b> · ' + esc(T[type].label) + ' ' + UI.ptsBadge(pts), {
      action: 'Undo', onAction: () => { S.undo(res.created, res.replaced, by); UI.toast('Undone'); },
    });
  }

  App.pickCover = function (absentId, school, day) {
    const onShift = new Set(S.scheduleFor(day).filter(x => x.school === school).map(x => x.staffId));
    return App.pickStaff({
      title: 'Who covered?',
      subtitle: esc(App.staffName(absentId)) + ' gets ' + U.fmtPts(T.noshow_cover.pts) + '. The person you pick gets ' + U.fmtPts(T.covered.pts) + ' automatically.',
      exclude: [absentId],
      groups: all => [
        { label: school + ' staff', list: all.filter(s => s.schools.includes(school) && !onShift.has(s.id)) },
        { label: 'Already on shift today', list: all.filter(s => onShift.has(s.id)) },
        { label: 'Other school', list: all.filter(s => !s.schools.includes(school) && !onShift.has(s.id)) },
      ],
    });
  };

  A.att = async el => {
    const { staff, school, type } = el.dataset;
    const day = App.day;
    const prev = S.attendanceFor(day, staff, school);
    if (prev && prev.type === type && type !== 'noshow_cover') { UI.toast('Already marked ' + esc(T[type].label) + '. Use More › Clear mark to remove it.'); return; }
    const by = await App.needBy(); if (!by) return;
    let cover = null;
    if (type === 'noshow_cover') { cover = await App.pickCover(staff, school, day); if (!cover) return; }
    const res = S.setAttendance({ date: day, staffId: staff, school, type, enteredBy: by, coverStaffId: cover });
    App.flash = day + '|' + staff + '|' + school;
    App.render();
    if (cover) {
      UI.buzz();
      UI.toast('<b>' + esc(App.staffName(staff)) + '</b> ' + UI.ptsBadge(T.noshow_cover.pts) + ' · <b>' + esc(App.staffName(cover)) + '</b> covered ' + UI.ptsBadge(T.covered.pts), { action: 'Undo', onAction: () => { S.undo(res.created, res.replaced, by); UI.toast('Undone'); } });
    } else scoreToast(App.staffName(staff), type, T[type].pts, res, by);
  };

  A['mark-rest'] = async el => {
    const school = el.dataset.school, day = App.day;
    const list = S.scheduleFor(day).filter(x => x.school === school && !S.attendanceFor(day, x.staffId, x.school));
    if (!list.length) return;
    const by = await App.needBy(); if (!by) return;
    const created = [];
    S.batch(() => list.forEach(x => created.push(...S.setAttendance({ date: day, staffId: x.staffId, school, type: 'showed', enteredBy: by }).created)));
    UI.buzz();
    UI.toast('Marked ' + list.length + ' at ' + school + ' as Showed', { action: 'Undo', onAction: () => { S.undo(created, [], by); UI.toast('Undone'); } });
  };

  A['row-more'] = el => {
    const { staff, school, shift } = el.dataset; const day = App.day;
    const s = S.getStaff(staff);
    const att = S.attendanceFor(day, staff, school);
    const item = S.scheduleFor(day).find(x => x.key === shift);
    const extra = ['missed_meeting', 'made_meeting', 'special_event'].map(t =>
      '<button class="sheet-btn" data-sheet="score" data-type="' + t + '"><span>' + esc(T[t].label) + '</span>' + UI.ptsBadge(T[t].pts) + '</button>').join('') +
      '<button class="sheet-btn" data-sheet="custom"><span>Other (custom points)</span><span class="pts zero">±</span></button>';
    UI.openModal({
      title: esc(s.name), subtitle: esc(school) + ' · ' + esc(U.fmtDateShort(day)) + (item ? ' · ' + esc(U.fmtRange(item.start, item.end)) : ''),
      body: '<h4 class="group-label">Points</h4><div class="sheet-grid">' + extra + '</div>' +
        (App.adm() ? '' : '<h4 class="group-label">Notes</h4><div class="sheet-grid">' +
          '<button class="sheet-btn" data-sheet="note" data-kind="shift"><span>' + icon('note') + 'Shift note</span></button>' +
          '<button class="sheet-btn" data-sheet="note" data-kind="feedback"><span>' + icon('msg') + 'Head instructor feedback</span></button></div>') +
        '<h4 class="group-label">Shift</h4><div class="sheet-grid">' +
          (att ? '<button class="sheet-btn" data-sheet="clear"><span>' + icon('restore') + 'Clear attendance mark</span></button>' : '') +
          (item && !App.adm() ? '<button class="sheet-btn warn" data-sheet="remove"><span>' + icon('x') + (item.source === 'date' ? 'Remove this one-off shift' : 'Off this day (remove from schedule)') + '</span></button>' : '') +
          '<a class="sheet-btn" href="#/staff/' + s.id + '" data-close><span>' + icon('user') + 'Open profile</span></a></div>',
      onMount: m => {
        m.querySelectorAll('[data-sheet]').forEach(b => b.addEventListener('click', async () => {
          const what = b.dataset.sheet;
          if (App.adm() && (what === 'note' || what === 'remove')) { UI.closeModal(); UI.toast(ADM_MSG, { type: 'error' }); return; }
          if (what === 'score') {
            const by = await App.needBy(); if (!by) return;
            UI.closeModal();
            const sc = S.addScore({ date: day, staffId: staff, school, type: b.dataset.type, enteredBy: by });
            App.flash = day + '|' + staff + '|' + school;
            scoreToast(s.name, sc.type, sc.points, { created: [sc.id], replaced: [] }, by);
          } else if (what === 'custom') {
            UI.closeModal(); App.customPoints(staff, school, day);
          } else if (what === 'note') {
            UI.closeModal(); App.noteForm({ staffId: staff, school, date: day, kind: b.dataset.kind, shift: item ? U.fmtRange(item.start, item.end) : '' });
          } else if (what === 'clear') {
            UI.closeModal();
            if (await UI.confirmDlg({ title: 'Clear attendance mark?', message: 'Removes <b>' + esc(T[att.type].label) + ' (' + U.fmtPts(att.points) + ')</b> for ' + esc(s.name) + (att.linkedId ? ' and the linked +1 cover entry' : '') + '. It stays in the log as deleted.', ok: 'Clear mark', danger: true })) {
              const by = await App.needBy(); if (!by) return;
              S.deleteScore(att.id, by, 'Cleared from Today'); UI.toast('Mark cleared');
            }
          } else if (what === 'remove') {
            UI.closeModal();
            const ok = await UI.confirmDlg({ title: item.source === 'date' ? 'Remove one-off shift?' : 'Take ' + esc(s.name) + ' off this day?', message: item.source === 'date' ? 'Removes the extra shift on ' + esc(U.fmtDateShort(day)) + '.' : 'Adds a date change so ' + esc(s.name) + ' is not on the ' + esc(school) + ' schedule on ' + esc(U.fmtDateLong(day)) + '. Their weekly schedule is unchanged.', ok: 'Remove', danger: true });
            if (!ok) return;
            if (item.source === 'date') S.deleteOverride(item.overrideId);
            else S.addOverride({ date: day, staffId: staff, school, type: 'off' });
            UI.toast('Schedule updated for ' + esc(U.fmtDateShort(day)));
          }
        }));
      },
    });
  };

  App.customPoints = function (staffId, school, day) {
    const s = S.getStaff(staffId);
    UI.openModal({
      title: 'Other points', subtitle: esc(s.name), size: 'small',
      body: '<label class="field"><span>Points (use − for a deduction)</span><input id="cp-pts" type="number" step="0.5" inputmode="decimal" placeholder="e.g. 1 or -0.5" autofocus></label>' +
        '<label class="field"><span>Reason</span><input id="cp-reason" placeholder="Why?" maxlength="140"></label>' +
        '<label class="field"><span>Date</span><input id="cp-date" type="date" value="' + day + '"></label>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="cp-save">Save</button>',
      onMount: el => el.querySelector('#cp-save').addEventListener('click', async () => {
        const pts = parseFloat(el.querySelector('#cp-pts').value); const reason = el.querySelector('#cp-reason').value.trim();
        if (isNaN(pts) || pts === 0) { el.querySelector('#cp-pts').classList.add('invalid'); return; }
        if (!reason) { el.querySelector('#cp-reason').classList.add('invalid'); return; }
        const by = await App.needBy(); if (!by) return;
        const sc = S.addScore({ date: el.querySelector('#cp-date').value || day, staffId, school: school || s.schools[0] || '', type: 'adjust', points: pts, reason, enteredBy: by });
        UI.closeModal(); scoreToast(s.name, 'adjust', sc.points, { created: [sc.id], replaced: [] }, by);
      }),
    });
  };

  /** Meeting / event points for anyone (scheduled or not), several people at once. */
  A['quick-add'] = (el) => App.quickAdd(el && el.dataset.staff ? [el.dataset.staff] : [], el && el.dataset.type);
  App.quickAdd = function (preselect, presetType) {
    let type = presetType || 'made_meeting';
    // people on both schools appear under their first school only
    const staff = S.listStaff().sort((a, b) => App.sortName(a.name).localeCompare(App.sortName(b.name)));
    const groups = S.SCHOOLS.map(sc => ({ school: sc, list: staff.filter(s => s.schools[0] === sc) }));
    const types = ['made_meeting', 'missed_meeting', 'special_event', 'adjust'];
    UI.openModal({
      title: 'Meeting & event points', subtitle: 'For anyone, on the schedule or not. Tap everyone it applies to.',
      size: 'tall',
      body: '<div class="type-grid" role="radiogroup" aria-label="Type">' + types.map(t => '<button class="type-btn' + (t === type ? ' on' : '') + '" data-qa-type="' + t + '" role="radio" aria-checked="' + (t === type) + '"><span>' + esc(T[t].short) + '</span>' + (T[t].pts === null ? '<span class="pts zero">±</span>' : UI.ptsBadge(T[t].pts)) + '</button>').join('') + '</div>' +
        '<div class="form-row"><label class="field"><span>Date</span><input type="date" id="qa-date" value="' + App.day + '"></label>' +
        '<label class="field qa-pts-field" hidden><span>Points</span><input type="number" step="0.5" id="qa-pts" inputmode="decimal" placeholder="e.g. 1"></label></div>' +
        '<label class="field"><span>What was it? <em>(optional for meetings, required for Other)</em></span><input id="qa-reason" maxlength="140" placeholder="e.g. Saturday Assistant Instructor Development"></label>' +
        groups.map(g => '<div class="qa-group"><div class="qa-group-head"><h4 class="group-label">' + g.school + '</h4><button class="link-btn" data-qa-all="' + g.school + '">Select all</button></div>' +
          '<div class="check-grid">' + g.list.map(s => '<label class="check-chip"><input type="checkbox" value="' + s.id + '" data-school="' + g.school + '"' + (preselect.includes(s.id) ? ' checked' : '') + '><span>' + esc(s.name) + '</span></label>').join('') + '</div></div>').join(''),
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="qa-save" disabled>Pick people</button>',
      onMount: el => {
        const save = el.querySelector('#qa-save');
        const refresh = () => {
          const n = el.querySelectorAll('.check-grid input:checked').length;
          const pts = T[type].pts === null ? parseFloat(el.querySelector('#qa-pts').value) : T[type].pts;
          el.querySelector('.qa-pts-field').hidden = T[type].pts !== null;
          save.disabled = !n;
          save.textContent = n ? 'Give ' + (isNaN(pts) ? '?' : U.fmtPts(pts)) + ' to ' + n + (n === 1 ? ' person' : ' people') : 'Pick people';
        };
        el.querySelectorAll('[data-qa-type]').forEach(b => b.addEventListener('click', () => {
          type = b.dataset.qaType;
          el.querySelectorAll('[data-qa-type]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
          refresh();
        }));
        el.querySelectorAll('[data-qa-all]').forEach(b => b.addEventListener('click', () => {
          const boxes = el.querySelectorAll('input[data-school="' + b.dataset.qaAll + '"]');
          const all = Array.from(boxes).every(x => x.checked);
          boxes.forEach(x => { x.checked = !all; }); refresh();
        }));
        el.addEventListener('change', refresh); el.querySelector('#qa-pts').addEventListener('input', refresh);
        refresh();
        save.addEventListener('click', async () => {
          const ids = Array.from(el.querySelectorAll('.check-grid input:checked')).map(x => x.value);
          const reason = el.querySelector('#qa-reason').value.trim();
          const date = el.querySelector('#qa-date').value || App.day;
          let pts = null;
          if (type === 'adjust') {
            pts = parseFloat(el.querySelector('#qa-pts').value);
            if (isNaN(pts) || pts === 0) { el.querySelector('#qa-pts').classList.add('invalid'); return; }
            if (!reason) { el.querySelector('#qa-reason').classList.add('invalid'); el.querySelector('#qa-reason').focus(); return; }
          }
          const by = await App.needBy(); if (!by) return;
          const made = S.addScoresBulk(ids.map(id => {
            const s = S.getStaff(id);
            return { date, staffId: id, school: s.schools[0] || '', type, points: pts, reason: reason ? T[type].label + ': ' + reason : T[type].label, note: reason, enteredBy: by };
          }));
          UI.closeModal(); UI.buzz();
          UI.toast(esc(T[type].label) + ' ' + UI.ptsBadge(made[0].points) + ' for ' + made.length + (made.length === 1 ? ' person' : ' people'), {
            action: 'Undo', onAction: () => { S.undo(made.map(m => m.id), [], by); UI.toast('Undone'); },
          });
        });
      },
    });
  };

  A['add-day-shift'] = el => {
    const school = el.dataset.school; const day = App.day;
    const staff = S.listStaff();
    const ordered = staff.filter(s => s.schools.includes(school)).concat(staff.filter(s => !s.schools.includes(school)));
    UI.openModal({
      title: 'Add someone for ' + esc(U.fmtDateShort(day)), subtitle: esc(school) + ' · one day only. The weekly schedule is not changed.', size: 'small',
      body: '<label class="field"><span>Staff member</span><select id="ad-staff">' + ordered.map(s => '<option value="' + s.id + '">' + esc(s.name) + (s.schools.includes(school) ? '' : ' (' + esc(s.schools.join(' + ')) + ')') + '</option>').join('') + '</select></label>' +
        '<div class="form-row"><label class="field"><span>Start</span><input type="time" id="ad-start" value="15:30"></label><label class="field"><span>End</span><input type="time" id="ad-end" value="19:00"></label></div>' +
        '<label class="field"><span>Role <em>(optional)</em></span><input id="ad-role" maxlength="60" placeholder="e.g. Front desk"></label>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="ad-save">Add to ' + esc(school) + '</button>',
      onMount: m => m.querySelector('#ad-save').addEventListener('click', () => {
        const staffId = m.querySelector('#ad-staff').value;
        S.addOverride({ date: day, staffId, school, type: 'add', start: m.querySelector('#ad-start').value, end: m.querySelector('#ad-end').value, role: m.querySelector('#ad-role').value.trim() });
        App.flash = day + '|' + staffId + '|' + school;
        UI.closeModal(); UI.toast(esc(App.staffName(staffId)) + ' added to ' + esc(school) + ' for ' + esc(U.fmtDateShort(day)));
      }),
    });
  };

  A['perk-given'] = async el => {
    const by = await App.needBy(); if (!by) return;
    S.markPerkGiven(el.dataset.staff, el.dataset.ms, by);
    UI.toast('Marked as given', { action: 'Undo', onAction: () => S.unmarkPerkGiven(el.dataset.staff, el.dataset.ms) });
  };

  /* ---------- sync status (top bar pill + banner) ---------- */
  App.renderSync = function (st) {
    const pill = document.getElementById('sync-pill'), ban = document.getElementById('net-banner');
    if (!pill || !st) return;
    const ro = App.role === 'staff';
    let cls = 'ok', ic = 'check', txt = 'Saved', title = 'Everything is saved to the cloud' + (st.realtime === 'on' ? ' · live updates on' : '');
    if (st.state === 'connecting') { cls = 'busy'; ic = 'restore'; txt = 'Connecting'; title = 'Connecting to the server'; }
    else if (st.state === 'saving') { cls = 'busy'; ic = 'upload'; txt = 'Saving' + (st.pending > 1 ? ' ' + st.pending : ''); title = 'Uploading changes'; }
    else if (st.state === 'offline') { cls = 'off'; ic = 'alert'; txt = 'Offline' + (st.pending ? ' · ' + st.pending + ' waiting' : ''); title = 'Can\'t reach the server. Changes are kept on this device and upload automatically.'; }
    else if (st.state === 'error') { cls = 'err'; ic = 'alert'; txt = 'Sync problem'; title = st.error || 'A change was rejected'; }
    if (ro && st.state === 'synced') { txt = 'Up to date'; title = 'Showing the latest data'; }
    pill.className = 'sync-pill ' + cls; pill.title = title;
    pill.innerHTML = icon(ic) + '<span>' + esc(txt) + '</span>';
    pill.setAttribute('aria-label', 'Sync status: ' + txt + '. ' + title);
    let b = '';
    if (st.state === 'offline') {
      b = '<b>You\'re offline.</b> ' + (st.fromCache ? 'Showing data saved on this device (' + esc(U.fmtDateTime(st.fromCache)) + '). ' : '') +
        (ro ? 'You\'ll see new changes when the connection is back.' : st.pending ? '<b>' + st.pending + ' change' + (st.pending === 1 ? '' : 's') + '</b> saved on this device will upload automatically when the connection is back. Keep this tab open or come back to this device.' : 'New entries are kept on this device and upload automatically when the connection is back.');
    } else if (st.state === 'error' && st.error) b = esc(st.error);
    ban.hidden = !b;
    ban.className = 'net-banner ' + (st.state === 'error' ? 'err' : 'off');
    ban.innerHTML = b ? '<div class="nb-inner">' + icon('alert') + '<span>' + b + '</span>' +
      (st.state === 'offline' ? '<button class="btn sm on-banner" id="nb-retry">Retry now</button>' : '<button class="btn sm on-banner" id="nb-dismiss">Dismiss</button>') + '</div>' : '';
    const r = ban.querySelector('#nb-retry'); if (r) r.addEventListener('click', () => App.ctx.adapter.retryNow());
    const dm = ban.querySelector('#nb-dismiss'); if (dm) dm.addEventListener('click', () => { App.ctx.adapter.setStatus({ state: App.ctx.adapter.outbox.size ? 'saving' : 'synced', error: null }); });
  };

  /* ---------- boot (called by Auth after sign-in) ---------- */
  App.boot = function (ctx) {
    App.ctx = ctx;
    App.role = ctx.profile.role;
    App.me = { id: ctx.session.user.id, name: ctx.profile.display_name || ctx.session.user.email, email: ctx.session.user.email, staffId: ctx.profile.staff_id || null };
    S.init(ctx.adapter);
    S.settings().enteredBy = App.me.name;      // local only; stamped on entries
    ctx.adapter.attach();
    S.onChange(ch => {
      if (ch.op === 'save-error') { UI.toast('Could not queue that change. Export a backup now.', { type: 'error', ms: 8000 }); return; }
      App.render();
    });
    ctx.adapter.onStatus((st, ev) => {
      App.renderSync(st);
      if (ev && ev.rejected) UI.toast(esc(ev.message) + ' It was not saved.', { type: 'error', ms: 9000 });
    });
    document.getElementById('by-chip').addEventListener('click', () => global.Auth.accountMenu());
    if (App.role === 'staff' || /access_token|type=/.test(location.hash) || !location.hash) history.replaceState(null, '', location.pathname + location.search + (App.role === 'staff' ? '#/me' : '#/today'));
    lastRoute = location.hash.split('/').slice(0, 2).join('/');
    App.render();
    App.renderSync(ctx.adapter.status);
  };
})(window);
