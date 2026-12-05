/* Staff list, profile, staff form, level checklists (tasks), next level requirements, reviews, promotion. */
(function (global) {
  'use strict';
  const U = global.U, UI = global.UI, S = global.Store, App = global.App;
  const T = S.SCORE_TYPES, A = App.actions, icon = UI.icon, esc = U.esc;

  const F = App.staffFilters = { q: '', school: '', level: '', sort: 'name', dir: 1, archived: false };

  const SORTS = [
    { value: 'name', label: 'Name' }, { value: 'total', label: 'All-time score' }, { value: 'month', label: 'This month' },
    { value: 'streak', label: 'Streak' }, { value: 'level', label: 'Level' }, { value: 'progress', label: 'Promotion progress' },
  ];

  App.views.staff = function () {
    const month = App.thisMonth();
    let list = S.listStaff({ includeArchived: F.archived }).filter(s => !F.archived || s.archived);
    const q = U.normName(F.q);
    if (q) list = list.filter(s => U.normName(s.name).includes(q));
    if (F.school) list = list.filter(s => s.schools.includes(F.school));
    if (F.level !== '') list = list.filter(s => F.level === 'none' ? s.level === null : String(s.level) === F.level);
    const rows = list.map(s => ({ s, total: S.total(s.id), month: S.total(s.id, month), streak: S.streak(s.id), prog: S.progress(s.id), ms: S.milestoneStatus(s.id) }));
    const key = { name: r => App.sortName(r.s.name), total: r => r.total, month: r => r.month, streak: r => r.streak.current, level: r => r.s.level === null ? -1 : r.s.level, progress: r => r.prog.pct }[F.sort];
    rows.sort((a, b) => { const x = key(a), y = key(b); const c = x < y ? -1 : x > y ? 1 : 0; return c ? c * (F.sort === 'name' ? F.dir : -F.dir) : App.sortName(a.s.name).localeCompare(App.sortName(b.s.name)); });
    const archivedCount = S.listStaff({ includeArchived: true }).filter(s => s.archived).length;

    let h = '<div class="page-head"><div><h1>Staff</h1><p class="muted">' + rows.length + (F.archived ? ' archived' : ' active') + ' · scores for ' + U.monthLabel(month) + ' and all-time</p></div>' +
      '<button class="btn primary" data-action="staff-add">' + icon('plus') + 'Add staff</button></div>';
    h += '<div class="toolbar card">' +
      '<div class="search-field grow">' + icon('search') + '<input id="staff-q" type="search" placeholder="Search by name" value="' + esc(F.q) + '" data-input="staff-filter" data-key="q" autocomplete="off" aria-label="Search staff"></div>' +
      '<label class="field inline"><span>School</span><select id="staff-school" data-change="staff-filter" data-key="school">' + UI.options([{ value: '', label: 'All schools' }].concat(S.SCHOOLS), F.school) + '</select></label>' +
      '<label class="field inline"><span>Level</span><select id="staff-level" data-change="staff-filter" data-key="level">' + UI.options([{ value: '', label: 'All levels' }].concat(S.LEVELS.map((l, i) => ({ value: String(i), label: l }))).concat([{ value: 'none', label: 'Unassigned' }]), F.level) + '</select></label>' +
      '<label class="field inline"><span>Sort</span><select id="staff-sort" data-change="staff-filter" data-key="sort">' + UI.options(SORTS, F.sort) + '</select></label>' +
      '<button class="btn ghost sm' + (F.archived ? ' active' : '') + '" data-action="staff-archived" aria-pressed="' + F.archived + '">' + icon('archive') + (F.archived ? 'Showing archived' : 'Archived (' + archivedCount + ')') + '</button>' +
    '</div>';

    if (!rows.length) {
      h += UI.empty(F.archived ? 'archive' : 'users', F.archived ? 'No archived staff' : 'No one matches', F.archived ? 'Archived people keep their history and can be restored any time.' : 'Try clearing the search or filters.');
      return h;
    }
    const th = (k, label, cls) => '<button class="th-btn ' + (cls || '') + (F.sort === k ? ' on' : '') + '" data-action="staff-sort" data-key="' + k + '">' + label + (F.sort === k ? icon('up', (k === 'name' ? F.dir === -1 : F.dir === 1) ? 'flip' : '') : '') + '</button>';
    h += '<div class="staff-table card" role="table" aria-label="Staff">' +
      '<div class="st-row st-head" role="row">' + th('name', 'Name', 'c-name') + th('level', 'Level', 'c-level') + th('streak', 'Streak', 'c-num') + th('month', 'Month', 'c-num') + th('total', 'All-time', 'c-num') + '<span class="th-btn c-ms">Next milestone</span>' + th('progress', 'Checklist', 'c-prog') + '</div>' +
      rows.map(r => {
        const s = r.s;
        const ms = r.ms;
        // The name is a link stretched over the whole row (CSS ::after), so the level dropdown can sit on top
        // of it without being inside a link.
        return '<div class="st-row" role="row" data-key="st-' + s.id + '">' +
          '<a class="c-name st-link" href="#/staff/' + s.id + '"><span class="avatar">' + esc(App.initials(s.name)) + '</span><span class="nm"><b>' + esc(s.name) + '</b><span class="tags">' + s.schools.map(UI.schoolTag).join('') + (s.archived ? '<span class="tiny-tag">Archived</span>' : '') + '</span></span></a>' +
          '<span class="c-level">' + App.levelSelect(s, 'lv-' + s.id) + '</span>' +
          '<span class="c-num c-streak" title="Perfect-attendance streak (best ' + r.streak.best + ')"><span class="lbl">Streak</span>' + (r.streak.current ? '<span class="streak">' + icon('flame') + r.streak.current + '</span>' : '<span class="muted">0</span>') + '</span>' +
          '<span class="c-num c-month"><span class="lbl">Month</span>' + UI.ptsBadge(r.month) + '</span>' +
          '<span class="c-num c-total"><span class="lbl">All-time</span>' + UI.ptsBadge(r.total) + '</span>' +
          '<span class="c-ms' + (ms.pending.length ? ' pending' : '') + '">' + (ms.pending.length ? '<span class="ms-flag has">' + icon('award') + 'Reached ' + ms.pending[ms.pending.length - 1].points + '</span>' : ms.next ? '<span class="muted small">' + ms.toNext + ' to go · ' + ms.next.points + ' pts</span>' : '<span class="muted small">All reached</span>') + '</span>' +
          '<span class="c-prog">' + (r.prog.total ? UI.progressBar(r.prog.pct, 'Checklist progress') + '<span class="small muted">' + r.prog.done + '/' + r.prog.total + '</span>' : '<span class="muted small no-tasks">' + (s.level === null ? 'Assign a level' : S.checklistSheet(s.id) === null ? 'Top level' : 'No items') + '</span>') + '</span>' +
        '</div>';
      }).join('') + '</div>';
    return h;
  };

  /** Quick level dropdown (staff list rows and profile hero). */
  App.levelSelect = function (s, id, cls) {
    return '<select class="lvl-select lv' + (s.level === null ? 'x' : s.level) + (cls ? ' ' + cls : '') + '" id="' + id + '" data-change="quick-level" data-id="' + s.id + '" aria-label="Level for ' + esc(s.name) + '"' + (s.archived || App.adm() ? ' disabled' : '') + '>' +
      UI.options([{ value: '', label: 'Unassigned' }].concat(S.LEVELS.map((l, i) => ({ value: String(i), label: l }))), s.level === null ? '' : String(s.level)) + '</select>';
  };
  /** Toast text after a level change: what got loaded. */
  function levelToast(s, token) {
    const added = token.added.length + token.restored.length;
    const sheet = S.checklistSheet(s.id);
    let msg = '<b>' + esc(s.name) + '</b> is now ' + esc(App.levelName(s.level));
    if (sheet !== null) msg += added ? ' · ' + added + ' checklist group' + (added === 1 ? '' : 's') + ' loaded' : ' · checklist already loaded';
    UI.toast(msg, { action: 'Undo', onAction: () => { S.undoLevel(token); UI.toast('Level change undone'); } });
  }
  A['quick-level'] = el => {
    const s = S.getStaff(el.dataset.id); if (!s) return;
    const token = S.setLevel(s.id, el.value, { by: S.settings().enteredBy || '' });
    if (token) levelToast(s, token);
  };

  A['staff-filter'] = el => { F[el.dataset.key] = el.value; App.render(); };
  A['staff-sort'] = el => { const k = el.dataset.key; if (F.sort === k) F.dir = -F.dir; else { F.sort = k; F.dir = 1; } App.render(); };
  A['staff-archived'] = () => { F.archived = !F.archived; App.render(); };

  /* ---------- staff form ---------- */
  App.staffForm = function (id) {
    const s = id ? S.getStaff(id) : { name: '', schools: [S.settings().schoolFilter !== 'all' ? S.settings().schoolFilter : (App.mySchools()[0] || 'Inverness')], level: null, levelSince: '', birthDate: '', under16: null, phone: '', email: '', notes: '', lastDay: '' };
    // Staff data policy: birth date = owner only; phone/email + private notes = owner and the head
    // instructor of that school (a new person: whoever adds them, for their own school).
    const showBirth = App.isOwner(), showContact = id ? App.schoolOk(s) : (App.isOwner() || App.mySchools().length > 0);
    const showLastDay = !!(s.archived || s.lastDay);
    UI.openModal({
      title: id ? 'Edit ' + esc(s.name) : 'Add staff member',
      body: '<label class="field"><span>Name <em>(as it appears on the schedule)</em></span><input id="sf-name" value="' + esc(s.name) + '" placeholder="e.g. A. Smith" maxlength="60" autocomplete="off" autofocus></label>' +
        '<div class="field"><span>School(s)</span><div class="check-grid">' + S.SCHOOLS.map(sc => '<label class="check-chip ' + (sc === 'Hoover' ? 'hoo' : 'inv') + '"><input type="checkbox" name="sf-school" value="' + sc + '"' + (s.schools.includes(sc) ? ' checked' : '') + '><span>' + sc + '</span></label>').join('') + '</div></div>' +
        '<div class="form-row"><label class="field"><span>Level</span><select id="sf-level">' + UI.options([{ value: '', label: 'Unassigned' }].concat(S.LEVELS.map((l, i) => ({ value: i, label: l }))), s.level === null ? '' : s.level) + '</select></label>' +
        '<label class="field"><span>Level since</span><input type="date" id="sf-since" value="' + esc(s.levelSince || '') + '"></label></div>' +
        (showBirth ? '<label class="field"><span>Birth date <em>(optional, owner only; checks the age rule for the next level)</em></span><input type="date" id="sf-birth" value="' + esc(s.birthDate || '') + '"></label>' : '') +
        (showContact ? '<div class="form-row"><label class="field"><span>Phone <em>(optional)</em></span><input id="sf-phone" type="tel" value="' + esc(s.phone) + '" autocomplete="off"></label>' +
        '<label class="field"><span>Email <em>(optional)</em></span><input id="sf-email" type="email" value="' + esc(s.email) + '" autocomplete="off"></label></div>' +
        '<label class="field"><span>Notes <em>(optional)</em></span><textarea id="sf-notes" rows="2">' + esc(s.notes) + '</textarea></label>' : '') +
        (showLastDay ? '<label class="field"><span>Last day <em>(phone, email and their login are deleted automatically 6 months after this; points and history stay)</em></span><input type="date" id="sf-lastday" value="' + esc(s.lastDay || '') + '"></label>' : ''),
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="sf-save">' + (id ? 'Save changes' : 'Add staff member') + '</button>',
      onMount: m => m.querySelector('#sf-save').addEventListener('click', () => {
        const name = m.querySelector('#sf-name').value.trim();
        const schools = Array.from(m.querySelectorAll('input[name=sf-school]:checked')).map(x => x.value);
        if (!name) { m.querySelector('#sf-name').classList.add('invalid'); m.querySelector('#sf-name').focus(); return; }
        const dupe = S.findStaffByName(name);
        if (dupe && dupe.id !== id) { UI.toast('Someone named ' + esc(dupe.name) + ' already exists' + (dupe.archived ? ' (archived)' : '') + '.', { type: 'error' }); return; }
        if (!schools.length) { UI.toast('Pick at least one school.', { type: 'error' }); return; }
        const lv = m.querySelector('#sf-level').value;
        const data = { name, schools, level: lv === '' ? null : +lv, levelSince: m.querySelector('#sf-since').value, by: S.settings().enteredBy };
        if (showBirth) data.birthDate = m.querySelector('#sf-birth').value;
        if (showContact) Object.assign(data, { phone: m.querySelector('#sf-phone').value.trim(), email: m.querySelector('#sf-email').value.trim(), notes: m.querySelector('#sf-notes').value.trim() });
        if (showLastDay) data.lastDay = m.querySelector('#sf-lastday').value;
        UI.closeModal();
        if (id) { S.updateStaff(id, data); UI.toast('Saved'); }
        else { const n = S.addStaff(data); UI.toast('<b>' + esc(n.name) + '</b> added', { action: 'Open', onAction: () => App.go('#/staff/' + n.id) }); }
      }),
    });
  };
  A['staff-add'] = () => App.staffForm(null);
  A['staff-edit'] = el => App.staffForm(el.dataset.id);

  /* ---------- profile ---------- */
  App.views.profile = function (r) {
    const s = S.getStaff(r.id);
    if (!s) return UI.empty('user', 'Staff member not found', 'They may have been deleted.', '<a class="btn ghost" href="#/staff">Back to Staff</a>');
    const month = App.thisMonth();
    const total = S.total(s.id), mtot = S.total(s.id, month), st = S.streak(s.id), prog = S.progress(s.id), ms = S.milestoneStatus(s.id);
    const nextLevel = s.level === null ? 0 : s.level + 1;
    const reviews = S.listReviews(s.id);
    const notes = S.listNotes({ staffId: s.id });
    const scores = S.listScores({ staffId: s.id }).sort((a, b) => b.date.localeCompare(a.date) || b.ts.localeCompare(a.ts));
    const shifts = S.listShifts(U.todayYmd()).filter(x => x.staffId === s.id).sort((a, b) => ((a.dow + 6) % 7) - ((b.dow + 6) % 7));

    let h = '<a class="back-link" href="#/staff">' + icon('chevL') + 'Staff</a>';
    h += '<section class="card profile-hero">' +
      '<div class="hero-main"><span class="avatar xl">' + esc(App.initials(s.name)) + '</span><div><h1>' + esc(s.name) + '</h1>' +
        '<div class="tags">' + s.schools.map(UI.schoolTag).join('') + (s.archived ? '<span class="tiny-tag warn">Archived</span>' : '') + '</div>' +
        '<div class="hero-level"><label class="sr-only" for="lv-profile">Level</label>' + App.levelSelect(s, 'lv-profile', 'hero-select') + (s.levelSince ? '<span class="muted small">since ' + esc(U.fmtDateShort(s.levelSince)) + '</span>' : '') + '</div></div></div>' +
      '<div class="hero-actions">' +
        (s.level !== null && nextLevel < S.LEVELS.length && !s.archived ? '<button class="btn primary" data-action="promote" data-id="' + s.id + '">' + icon('up') + 'Promote</button>' : '') +
        '<button class="btn ghost" data-action="staff-edit" data-id="' + s.id + '">' + icon('edit') + 'Edit</button>' +
        (s.archived ? '<button class="btn ghost" data-action="staff-unarchive" data-id="' + s.id + '">' + icon('restore') + 'Restore</button>' : '<button class="btn ghost" data-action="staff-archive" data-id="' + s.id + '">' + icon('archive') + 'Archive</button>') +
        (App.can('deleteStaff') ? '<button class="btn ghost danger-text" data-action="staff-delete" data-id="' + s.id + '">' + icon('trash') + 'Delete</button>' : '') +
      '</div></section>';

    h += App.statTiles(s.id, { total, mtot, st, ms, month });

    if (ms.pending.length) {
      h += '<section class="card perks-card"><header class="card-head"><h3>' + icon('award') + 'Milestone reached</h3></header>' +
        ms.pending.map(m => '<div class="perk-row"><span class="perk-what"><b>' + m.points + ' pts</b> · ' + esc(m.perk || 'Perk not set') + '</span><button class="btn ghost sm" data-action="perk-given" data-staff="' + s.id + '" data-ms="' + m.id + '">' + icon('check') + 'Mark given</button></div>').join('') + '</section>';
    }

    h += '<section class="card"><header class="card-head"><h3>' + icon('plus') + 'Quick points</h3><span class="muted">' + esc(U.fmtDateShort(App.day)) + '</span></header><div class="quick-row">' +
      ['made_meeting', 'missed_meeting', 'special_event'].map(t => '<button class="btn ghost" data-action="profile-score" data-type="' + t + '" data-id="' + s.id + '">' + esc(T[t].short) + ' ' + UI.ptsBadge(T[t].pts) + '</button>').join('') +
      '<button class="btn ghost" data-action="profile-custom" data-id="' + s.id + '">Other ±</button></div></section>';

    h += '<div class="profile-grid"><div class="col">';
    h += App.nextLevelCard(s, false);
    h += App.checklistCard(s, false);
    if (!App.adm() && !App.schoolOk(s)) {   // head instructor, other school (or none assigned yet)
      h += '<section class="card" id="scope-note"><header class="card-head"><h3>' + icon('info') + 'Notes & reviews</h3></header><p class="muted">' +
        (App.mySchools().length ? 'Notes, reviews and contact details for ' + esc(s.name) + ' are kept with the head instructor of ' + esc(s.schools.join(' / ')) + '.'
          : 'Your account isn\'t assigned to a school yet, so notes, reviews and contact details are hidden. Owner assigns schools under More › Users.') + '</p></section>';
    } else if (!App.adm()) {   // administrators: no reviews or notes
    // Reviews
    h += App.reviewsCard(s, reviews, true);
    // Notes
    h += '<section class="card"><header class="card-head"><h3>' + icon('note') + 'Notes & feedback</h3><button class="btn ghost sm" data-action="note-add" data-staff="' + s.id + '">' + icon('plus') + 'Add</button></header>' +
      (notes.length ? notes.slice(0, 20).map(n => App.noteItem(n, false)).join('') : '<p class="muted empty-inline">No notes yet.</p>') +
      (notes.length > 20 ? '<a class="link-btn" href="#/notes" data-action="notes-for" data-staff="' + s.id + '">See all ' + notes.length + '</a>' : '') + '</section>';
    }
    h += '</div><div class="col">';
    // Score history
    h += '<section class="card"><header class="card-head"><h3>' + icon('list') + 'Score history</h3><a class="link-btn" href="#/log" data-action="log-for" data-staff="' + s.id + '">Full log</a></header>' +
      (scores.length ? '<ul class="log-list compact">' + scores.slice(0, 15).map(sc => App.logItem(sc, { hideName: true })).join('') + '</ul>' : '<p class="muted empty-inline">No points yet.</p>') + '</section>';
    // Schedule
    h += '<section class="card"><header class="card-head"><h3>' + icon('calendar') + 'Weekly schedule</h3><a class="link-btn" href="#/schedule">' + (App.adm() ? 'Schedule' : 'Edit') + '</a></header>' +
      (shifts.length ? '<ul class="mini-sched">' + shifts.map(x => '<li><b>' + U.DOW_SHORT[x.dow] + '</b>' + UI.schoolTag(x.school) + '<span>' + esc(U.fmtRange(x.start, x.end)) + '</span>' + (x.role ? '<span class="muted small">' + esc(x.role) + '</span>' : '') + '</li>').join('') + '</ul>' : '<p class="muted empty-inline">Not on the weekly schedule.</p>') + '</section>';
    // Level history + details
    h += '<section class="card"><header class="card-head"><h3>' + icon('award') + 'Level history</h3></header>' +
      (s.levelHistory.length ? '<ul class="timeline">' + s.levelHistory.slice().reverse().map(l => '<li><b>' + esc(App.levelName(l.level)) + '</b><span class="muted small">' + esc(U.fmtDateShort(l.date)) + (l.by ? ' · by ' + esc(l.by) : '') + '</span></li>').join('') + '</ul>' : '<p class="muted empty-inline">No level recorded yet.</p>') +
      ((s.phone || s.email || s.notes) ? '<dl class="details">' + (s.phone ? '<dt>Phone</dt><dd><a href="tel:' + esc(s.phone) + '">' + esc(s.phone) + '</a></dd>' : '') + (s.email ? '<dt>Email</dt><dd>' + esc(s.email) + '</dd>' : '') + (s.notes ? '<dt>Notes</dt><dd>' + esc(s.notes) + '</dd>' : '') + '</dl>' : '') +
    '</section>';
    h += '</div></div>';
    return h;
  };


  /* ---------- next level requirements (path overview boxes) ---------- */
  const LV = global.WCTLevels;
  const chip = (ok, text) => '<span class="req-chip ' + (ok === true ? 'ok' : ok === false ? 'warn' : 'na') + '">' + (ok === true ? icon('check') : ok === false ? icon('clock') : '') + esc(text) + '</span>';
  /** Short date, plus the year when it isn't this year (eligibility dates are often next year). */
  App.fmtDateY = d => U.fmtDateShort(d) + (d.slice(0, 4) !== U.todayYmd().slice(0, 4) ? ', ' + d.slice(0, 4) : '');
  App.fmtSpan = m => (m.months ? m.months + ' mo ' : '') + m.days + ' day' + (m.days === 1 ? '' : 's');
  /** Time-at-level against the minimum. Returns null when the next level has no minimum. */
  App.timeAtLevel = function (s) {
    if (s.level === null || s.level + 1 >= S.LEVELS.length) return null;
    const R = LV.REACH[s.level + 1]; const today = U.todayYmd();
    if (!R.minMonths) return { instant: true };
    if (!s.levelSince) return { unknown: true, min: R.minMonths };
    const span = U.monthsBetween(s.levelSince, today);
    const eligible = U.addMonths(s.levelSince, R.minMonths);
    const totalDays = Math.max(1, Math.round((U.parseYmd(eligible) - U.parseYmd(s.levelSince)) / 86400000));
    const done = Math.max(0, Math.round((U.parseYmd(today) - U.parseYmd(s.levelSince)) / 86400000));
    return { span, eligible, met: today >= eligible, pct: Math.min(100, Math.round(done / totalDays * 100)), min: R.minMonths };
  };
  /** Age rule chip. Owner and the person themself see the age (from the birth date); head instructors and
   *  administrators only see eligible / not yet (+ month), from wct_age_status (the date never reaches them).
   *  Eligibility dates are shown to the MONTH only, for everyone ("eligible Mar 2027"; the owner, Oct 6 2026). */
  App.ageWhen = month => month === U.todayYmd().slice(0, 7) ? 'eligible ' + U.monthShort(month) + ' (this month)' : 'eligible ' + U.monthShort(month);
  App.ageChip = function (s, R, readOnly) {
    if (App.isOwner() || readOnly) {
      const age = U.ageOn(s.birthDate, U.todayYmd());
      if (age !== null) return chip(age >= R.minAge, (readOnly ? 'You are ' : 'Is ') + age + (age >= R.minAge ? '' : ' · ' + App.ageWhen(U.addMonths(s.birthDate, R.minAge * 12).slice(0, 7))));
      return chip(null, readOnly ? 'Birth date not set · ask Owner' : 'No birth date on file');
    }
    const a = App.ageStatus(s);
    if (!a || a.ok === null || a.ok === undefined) return chip(null, 'Birth date not set (owner)');
    if (a.ok) return chip(true, 'Meets the age rule');
    // Month precision: during the month someone reaches the age the server still says "not yet" (it never
    // flips on the birthday itself), so say "this month" instead of "not yet".
    if (a.month && a.month === U.todayYmd().slice(0, 7)) return chip(null, App.ageWhen(a.month).replace(/^e/, 'E'));
    return chip(false, 'Not yet' + (a.month ? ' · ' + App.ageWhen(a.month) : ''));
  };
  App.nextLevelCard = function (s, readOnly) {
    let h = '<section class="card next-level" id="next-level"><header class="card-head"><h3>' + icon('up') + 'Next level requirements</h3>';
    if (s.level === null) {
      return h + '</header><p class="muted">' + (readOnly ? 'Your head instructor will assign your level soon.' : 'Assign a level first. New team members usually start as <b>' + esc(S.LEVELS[0]) + '</b>.') + '</p><p class="blurb">' + esc(LV.LEVEL_BLURBS[0]) + '</p></section>';
    }
    if (s.level + 1 >= S.LEVELS.length) {
      return h + '</header><p><b>Top of the Assistant Instructor Path.</b></p><p class="blurb">' + esc(LV.LEVEL_BLURBS[s.level]) + '</p></section>';
    }
    const next = s.level + 1, R = LV.REACH[next], today = U.todayYmd();
    const prog = S.progress(s.id), t = App.timeAtLevel(s);
    const ageStatus = App.ageChip(s, R, readOnly);
    let timeRow;
    if (t.instant) timeRow = chip(true, 'No minimum time');
    else if (t.unknown) timeRow = chip(null, readOnly ? 'Start date not set' : 'Set a "level since" date (Edit)');
    else timeRow = '<div class="time-counter"><div class="tc-top"><b>' + esc(App.fmtSpan(t.span)) + '</b><span class="muted small">of ' + t.min + ' months at ' + esc(S.LEVELS[s.level]) + '</span></div>' + UI.progressBar(t.pct, 'Time at level') +
      chip(t.met, t.met ? 'Minimum met' : 'Eligible ' + App.fmtDateY(t.eligible)) + '</div>';
    const clDone = prog.total > 0 && prog.done === prog.total;
    // Points (the owner, Oct 6 2026): 0 is the baseline. An all-time score of 0 or above counts toward
    // promotion (with the other requirements); anything above 0 is extra.
    const pts = S.total(s.id);
    const ptsRow = chip(pts >= 0, (readOnly ? 'You have ' : 'Has ') + U.fmtPts(pts) + (pts > 0 ? ' · extra above the baseline' : pts === 0 ? ' · at the baseline' : ' · below the 0 baseline'));
    h += '<span class="muted">To be ' + (/^[AEIOU]/.test(S.LEVELS[next]) ? 'an ' : 'a ') + esc(S.LEVELS[next]) + '</span></header>';
    h += '<p class="blurb">' + esc(LV.LEVEL_BLURBS[next]) + '</p>';
    h += '<dl class="req-grid">' +
      '<dt>Age</dt><dd><span>' + esc(R.age) + '</span>' + ageStatus + '</dd>' +
      '<dt>Time</dt><dd><span>' + esc(R.time) + '</span>' + timeRow + '</dd>' +
      '<dt>Points</dt><dd><span>0 or above (all-time). 0 is the baseline; above 0 is extra.</span>' + ptsRow + '</dd>' +
      '<dt>Checklist</dt><dd><span>' + esc(S.LEVELS[s.level]) + ' sheet</span>' + chip(prog.total ? clDone : null, prog.total ? prog.done + ' of ' + prog.total + ' boxes · ' + prog.groupsDone + '/' + prog.groups + ' groups' : 'No items yet') + '</dd>' +
      '<dt>Main goal</dt><dd>' + esc(R.goal) + '</dd>' +
      '<dt>Benefit</dt><dd><b>' + esc(R.benefit) + '</b></dd>' +
    '</dl></section>';
    return h;
  };

  /* ---------- level checklist (grouped boxes) ---------- */
  App.clOpen = {};   // taskId -> true/false (UI-only open state for groups)
  const isOpen = (t, firstOpenId) => App.clOpen[t.id] !== undefined ? App.clOpen[t.id] : t.id === firstOpenId;
  // checkOnly (administrators): the boxes work, but no edit / delete / add / template sync.
  App.checklistGroup = function (t, ro, firstOpenId, checkOnly) {
    const tick = !ro || !!checkOnly;
    const b = S.taskBoxes(t); const n = (t.details || []).length;
    const state = b.done === b.total ? 'true' : b.done ? 'mixed' : 'false';
    const open = n && isOpen(t, firstOpenId);
    const pct = Math.round(b.done / b.total * 100);
    const box = '<span class="box">' + icon('check') + '<i class="dash"></i></span>';
    let h = '<li class="cl-group' + (t.done ? ' done' : '') + (open ? ' open' : '') + '" data-key="tk-' + t.id + '">';
    h += '<div class="cl-head">';
    if (!tick) h += '<span class="g-check" data-state="' + state + '" aria-hidden="true">' + box + '</span>';
    else h += '<button type="button" class="g-check" id="gc-' + t.id + '" role="checkbox" aria-checked="' + state + '" data-state="' + state + '" data-action="task-toggle" data-id="' + t.id + '" aria-label="' + (n ? (state === 'true' ? 'Clear all in ' : 'Check all in ') : '') + esc(t.text) + '">' + box + '</button>';
    const titleInner = '<span class="cl-title">' + esc(t.text) + (t.source !== 'template' ? '<span class="tiny-tag">Custom</span>' : '') + '</span>' +
      (n ? '<span class="cl-sum">' + (open ? '' : '<span class="cl-preview">' + esc(t.details.join(', ')) + '</span>') + '</span>' : '');
    h += n ? '<button type="button" class="cl-toggle" id="gx-' + t.id + '" data-action="task-collapse" data-id="' + t.id + '" aria-expanded="' + !!open + '">' + titleInner + '<span class="cl-count">' + b.done + '/' + b.total + '</span>' + icon('chevR', 'chev') + '</button>'
      : '<span class="cl-toggle static">' + titleInner + '<span class="cl-count">' + b.done + '/' + b.total + '</span></span>';
    if (!ro) h += '<span class="cl-tools"><button class="icon-btn sm" data-action="task-edit" data-id="' + t.id + '" aria-label="Edit ' + esc(t.text) + '">' + icon('edit') + '</button><button class="icon-btn sm" data-action="task-delete" data-id="' + t.id + '" aria-label="Delete ' + esc(t.text) + '">' + icon('trash') + '</button></span>';
    h += '</div>';
    if (n) h += '<div class="cl-bar" aria-hidden="true"><span style="width:' + pct + '%"></span></div>';
    if (open) {
      h += '<ul class="cl-subs">' + t.details.map((d, i) => {
        const on = !!(t.subDone || [])[i];
        return '<li class="task' + (on ? ' done' : '') + '">' + (!tick ? '<span class="task-check">' + box + '<span class="task-text">' + esc(d) + '</span></span>'
          : '<label class="task-check"><input type="checkbox" id="sub-' + t.id + '-' + i + '" data-change="task-sub" data-id="' + t.id + '" data-idx="' + i + '"' + (on ? ' checked' : '') + '>' + box + '<span class="task-text">' + esc(d) + '</span></label>') + '</li>';
      }).join('') + '</ul>';
    }
    return h + '</li>';
  };
  App.checklistCard = function (s, ro) {
    const view = ro;               // staff wording ("Your checklist")
    const checkOnly = App.adm();   // administrators: check items off only (no edit/delete/add), staff-neutral wording
    if (checkOnly) ro = true;
    const sheet = S.checklistSheet(s.id), tpl = sheet !== null ? S.template(sheet) : null;
    const tasks = S.listTasks(s.id), prog = S.progress(s.id);
    const oldTasks = ro ? [] : S.listTasks(s.id, true).filter(t => t.archivedAt);
    const firstOpen = (tasks.find(t => !t.done && (t.details || []).length) || {}).id;
    const top = s.level !== null && s.level + 1 >= S.LEVELS.length;
    let h = '<section class="card checklist" id="reqs"><header class="card-head"><h3>' + icon('check') + (view ? 'Your checklist' : sheet !== null ? esc(S.LEVELS[sheet]) + ' checklist' : 'Checklist') + '</h3>' +
      '<span class="muted">' + (sheet !== null ? 'Finish to become ' + esc(S.LEVELS[sheet + 1]) : top ? 'Top level' : 'No level yet') + '</span></header>';
    if (tpl && tpl.overview) h += '<p class="sheet-overview">' + icon('info') + '<span><b>Overview:</b> ' + esc(tpl.overview) + '</span></p>';
    if (tasks.length) {
      const anyGroups = tasks.some(t => (t.details || []).length);
      h += '<div class="prog-line">' + UI.progressBar(prog.pct, 'Checklist progress') + '<b>' + prog.pct + '%</b><span class="muted small">' + prog.done + ' of ' + prog.total + ' boxes · ' + prog.groupsDone + '/' + prog.groups + ' groups</span></div>';
      if (anyGroups) {
        const allOpen = tasks.filter(t => (t.details || []).length).every(t => isOpen(t, firstOpen));
        h += '<div class="cl-bulk"><button class="link-btn" data-action="cl-open-all" data-id="' + s.id + '" data-open="' + (allOpen ? '0' : '1') + '">' + (allOpen ? 'Collapse all' : 'Expand all') + '</button></div>';
      }
      h += '<ul class="cl-groups">' + tasks.map(t => App.checklistGroup(t, ro, firstOpen, checkOnly)).join('') + '</ul>';
      if (view) h += '<p class="muted small">Your head instructor or an administrator checks items off with you.</p>';
    } else if (s.level === null) {
      h += '<p class="muted empty-inline">' + (view ? 'Your head instructor will assign your level and checklist soon.' : 'Unassigned. Pick a level above and that level\'s checklist loads here automatically.') + '</p>';
    } else if (top) {
      h += '<p class="muted empty-inline">' + esc(S.LEVELS[s.level]) + ' is the top of the Assistant Instructor Path, so there\'s no checklist.' + (ro ? '' : ' Custom items can still be added.') + '</p>';
    } else {
      h += '<p class="muted empty-inline">This checklist has no items yet.' + (ro ? '' : ' Add some in More › Level checklists, or add a custom item below.') + '</p>';
    }
    if (!ro && sheet !== null) {
      const have = new Set(tasks.filter(t => t.source === 'template' && t.sheet === sheet).map(t => t.templateItemId));
      const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const titles = new Set(tasks.map(t => norm(t.text)));
      const missing = tpl.items.filter(i => !have.has(i.id) && !titles.has(norm(i.title))).length;
      if (missing) h += '<div class="sync-note">' + icon('info') + '<span>' + missing + ' item' + (missing === 1 ? ' is' : 's are') + ' on the ' + esc(S.LEVELS[sheet]) + ' template but not on this list.</span><button class="btn ghost sm" data-action="task-sync" data-id="' + s.id + '">Add ' + (missing === 1 ? 'it' : 'them') + '</button></div>';
    }
    if (tpl && tpl.note && !ro) h += '<p class="muted small sheet-note">' + esc(tpl.note) + '</p>';
    if (!ro) {
      h += '<form class="add-inline" data-form="task-add" data-id="' + s.id + '"><input id="task-new" placeholder="Add a custom item…" maxlength="160" aria-label="New custom checklist item"><button class="btn primary sm" type="submit">' + icon('plus') + 'Add</button></form>';
      if (oldTasks.length) {
        const byLevel = {};
        oldTasks.forEach(t => { const k = t.source === 'template' ? S.LEVELS[t.sheet] : (t.archivedLevel !== undefined && t.archivedLevel !== null ? S.LEVELS[t.archivedLevel] : 'Earlier'); (byLevel[k] = byLevel[k] || []).push(t); });
        h += '<details class="old-tasks"><summary>Earlier levels (' + oldTasks.length + ')</summary>' + Object.keys(byLevel).map(k => '<h5>' + esc(k) + '</h5><ul>' + byLevel[k].map(t => { const b = S.taskBoxes(t); return '<li class="' + (t.done ? 'ok' : '') + '">' + icon(t.done ? 'check' : 'x') + '<span>' + esc(t.text) + '</span><span class="muted small">' + b.done + '/' + b.total + '</span></li>'; }).join('') + '</ul>').join('') + '</details>';
      }
    }
    return h + '</section>';
  };

  App.statTiles = function (id, d) {
    const ms = d.ms;
    const msPct = ms.next ? Math.max(0, Math.min(100, Math.round((d.total / ms.next.points) * 100))) : 100;
    return '<div class="stat-tiles">' +
      '<div class="tile"><span class="tile-l">This month</span><span class="tile-v ' + U.ptsClass(d.mtot) + '">' + U.fmtPts(d.mtot) + '</span><span class="tile-s">' + U.monthLabel(d.month) + '</span></div>' +
      '<div class="tile"><span class="tile-l">All-time</span><span class="tile-v ' + U.ptsClass(d.total) + '">' + U.fmtPts(d.total) + '</span><span class="tile-s">points</span></div>' +
      '<div class="tile"><span class="tile-l">' + icon('flame') + 'Streak</span><span class="tile-v">' + d.st.current + '</span><span class="tile-s">shifts in a row · best ' + d.st.best + '</span></div>' +
      '<div class="tile"><span class="tile-l">' + icon('award') + 'Next milestone</span>' + (ms.next ? '<span class="tile-v">' + ms.toNext + '<small> to go</small></span><span class="tile-s">' + ms.next.points + ' pts · ' + esc(ms.next.perk || 'Perk not set') + '</span>' + UI.progressBar(msPct, 'Milestone progress') : '<span class="tile-v sm">' + (S.listMilestones().length ? 'All reached' : 'None set') + '</span><span class="tile-s">' + (S.listMilestones().length ? 'Nice work' : 'Set them under More') + '</span>') + '</div>' +
    '</div>';
  };

  App.reviewsCard = function (s, reviews, editable) {
    const latest = reviews[0];
    let h = '<section class="card"><header class="card-head"><h3>' + icon('star') + 'Monthly reviews</h3>' + (editable ? '<button class="btn ghost sm" data-action="review-add" data-staff="' + s.id + '">' + icon('plus') + 'Review</button>' : '') + '</header>';
    if (!latest) return h + '<p class="muted empty-inline">No head instructor reviews yet.' + (editable ? ' Rate Teaching, Energy and Leadership once a month.' : '') + '</p></section>';
    const avg = r => Math.round((r.teaching + r.energy + r.leadership) / 3 * 10) / 10;
    h += '<div class="review latest"><div class="review-top"><b>' + U.monthLabel(latest.month) + '</b><span class="muted small">by ' + esc(latest.reviewer || '?') + '</span><span class="avg">' + avg(latest) + '<small>/5</small></span></div>' +
      '<div class="ratings">' + [['Teaching', latest.teaching], ['Energy', latest.energy], ['Leadership', latest.leadership]].map(([l, v]) => '<div class="rating"><span>' + l + '</span>' + UI.stars(v) + '</div>').join('') + '</div>' +
      (latest.comment ? '<p class="review-comment">' + esc(latest.comment) + '</p>' : '') +
      (editable ? '<div class="row-actions"><button class="link-btn" data-action="review-edit" data-id="' + latest.id + '">Edit</button><button class="link-btn danger-text" data-action="review-delete" data-id="' + latest.id + '">Delete</button></div>' : '') + '</div>';
    if (reviews.length > 1) {
      h += '<details class="review-history"><summary>History (' + (reviews.length - 1) + ' earlier)</summary><ul>' + reviews.slice(1).map(r => '<li><div class="review-top"><b>' + U.monthLabel(r.month) + '</b><span class="muted small">T ' + r.teaching + ' · E ' + r.energy + ' · L ' + r.leadership + ' · by ' + esc(r.reviewer || '?') + '</span><span class="avg">' + avg(r) + '</span></div>' + (r.comment ? '<p class="review-comment">' + esc(r.comment) + '</p>' : '') +
        (editable ? '<div class="row-actions"><button class="link-btn" data-action="review-edit" data-id="' + r.id + '">Edit</button><button class="link-btn danger-text" data-action="review-delete" data-id="' + r.id + '">Delete</button></div>' : '') + '</li>').join('') + '</ul></details>';
    }
    return h + '</section>';
  };

  /* ---------- profile actions ---------- */
  A.promote = async el => {
    const s = S.getStaff(el.dataset.id);
    if (s.level === null || s.level + 1 >= S.LEVELS.length) return;
    const next = s.level + 1;
    const p = S.progress(s.id), t = App.timeAtLevel(s), R = global.WCTLevels.REACH[next];
    const age = App.isOwner() ? U.ageOn(s.birthDate, U.todayYmd()) : null, ast = App.isOwner() ? null : App.ageStatus(s);
    const warns = [];
    if (p.total && p.done < p.total) warns.push('Checklist: ' + p.done + ' of ' + p.total + ' boxes done. <b>Not all are checked off.</b>');
    if (t && !t.instant && !t.unknown && !t.met) warns.push('Time: ' + esc(App.fmtSpan(t.span)) + ' at this level. The minimum is ' + t.min + ' months (eligible ' + esc(App.fmtDateY(t.eligible)) + ').');
    if (age !== null && age < R.minAge) warns.push('Age: ' + age + '. ' + esc(S.LEVELS[next]) + ' is ' + esc(R.age) + '.');
    if (ast && ast.ok === false) warns.push(ast.month && ast.month === U.todayYmd().slice(0, 7)
      ? 'Age: reaches ' + esc(R.age.replace(/ and older$/, '')) + ' for ' + esc(S.LEVELS[next]) + ' this month (' + esc(U.monthShort(ast.month)) + '). Owner can confirm the exact date.'
      : 'Age: not old enough yet for ' + esc(S.LEVELS[next]) + ' (' + esc(R.age) + (ast.month ? '; eligible ' + esc(U.monthShort(ast.month)) : '') + ').');
    const pts = S.total(s.id);
    if (pts < 0) warns.push('Points: all-time score is ' + U.fmtPts(pts) + '. 0 or above is needed (0 is the baseline).');
    const nextSheet = global.WCTLevels.sheetForLevel(next);
    const msg = 'Move <b>' + esc(s.name) + '</b> to <b>' + esc(S.LEVELS[next]) + '</b> as of today.' +
      (warns.length ? '<span class="warn-list">' + warns.map(w => '<span>' + w + '</span>').join('') + '</span>' : '<br><br>') +
      'The ' + esc(S.LEVELS[s.level]) + ' checklist moves to "Earlier levels". ' +
      (nextSheet !== null ? 'The ' + esc(S.LEVELS[nextSheet]) + ' checklist (' + S.template(nextSheet).items.length + ' groups) is loaded.' : esc(S.LEVELS[next]) + ' has no checklist.') + ' Unchecked custom items stay.';
    if (!await UI.confirmDlg({ title: 'Promote ' + esc(s.name) + '?', message: msg, ok: 'Promote' })) return;
    const by = await App.needBy(); if (!by) return;
    const token = S.promote(s.id, by);
    if (token) levelToast(s, token);
  };
  A['staff-archive'] = async el => {
    const s = S.getStaff(el.dataset.id);
    const day = await UI.confirmDlg({ title: 'Archive ' + esc(s.name) + '?', message: 'They disappear from Today, the schedule and the staff list. Their scores, notes, reviews and tasks are kept, and you can restore them any time from Staff › Archived.<br><br>Their phone, email and login are deleted automatically 6 months after their last day (points, attendance and checklist history stay).', ok: 'Archive',
      date: { label: 'Last day', value: s.lastDay || U.todayYmd(), max: U.todayYmd() } });
    if (!day) return;
    S.archiveStaff(s.id, true, day);
    UI.toast('<b>' + esc(s.name) + '</b> archived', { action: 'Undo', onAction: () => S.archiveStaff(s.id, false) });
  };
  A['staff-unarchive'] = el => { S.archiveStaff(el.dataset.id, false); UI.toast('Restored'); };
  A['staff-delete'] = async el => {
    if (!App.can('deleteStaff')) { UI.toast('Only the owner can delete staff. Archive them instead.', { type: 'error' }); return; }
    const s = S.getStaff(el.dataset.id); const c = S.countAttached(s.id);
    const ok = await UI.confirmDlg({
      title: 'Delete ' + esc(s.name) + ' permanently?', danger: true, ok: 'Delete forever', requireText: 'DELETE',
      message: 'This also deletes their <b>' + c.scores + ' score entries, ' + c.notes + ' notes, ' + c.tasks + ' checklist items and ' + c.shifts + ' weekly shifts</b>. It cannot be undone except from a backup.<br><br>To keep their history, use <b>Archive</b> instead.',
    });
    if (!ok) return;
    S.deleteStaff(s.id); App.go('#/staff'); UI.toast(esc(s.name) + ' deleted');
  };
  A['profile-score'] = async el => {
    const by = await App.needBy(); if (!by) return;
    const s = S.getStaff(el.dataset.id);
    const sc = S.addScore({ date: App.day, staffId: s.id, school: s.schools[0] || '', type: el.dataset.type, enteredBy: by });
    UI.buzz();
    UI.toast('<b>' + esc(s.name) + '</b> · ' + esc(T[sc.type].label) + ' ' + UI.ptsBadge(sc.points), { action: 'Undo', onAction: () => S.undo([sc.id], [], by) });
  };
  A['profile-custom'] = el => { const s = S.getStaff(el.dataset.id); App.customPoints(s.id, s.schools[0], App.day); };

  // checklist items
  document.addEventListener('submit', e => {
    const f = e.target.closest('[data-form="task-add"]'); if (!f) return;
    if (App.adm()) { e.preventDefault(); return; }
    e.preventDefault();
    const inp = f.querySelector('input'); const v = inp.value.trim();
    if (!v) { inp.classList.add('invalid'); inp.focus(); return; }
    const t = S.addTask(f.dataset.id, v);
    App.flash = 'tk-' + t.id;
    setTimeout(() => { const i = document.getElementById('task-new'); if (i) i.focus(); }, 0);
  });
  A['task-toggle'] = el => { S.toggleTask(el.dataset.id); };
  // A group you're checking off stays open (otherwise it would fold away when its last box is checked).
  A['task-sub'] = el => { App.clOpen[el.dataset.id] = true; S.toggleSubTask(el.dataset.id, +el.dataset.idx); };
  A['task-collapse'] = el => { const open = el.getAttribute('aria-expanded') === 'true'; App.clOpen[el.dataset.id] = !open; App.render(); };
  A['cl-open-all'] = el => { const open = el.dataset.open === '1'; S.listTasks(el.dataset.id).forEach(t => { App.clOpen[t.id] = open; }); App.render(); };
  A['task-sync'] = el => { const r = S.syncChecklist(el.dataset.id); const n = r.added.length + r.restored.length; UI.toast(n + ' item' + (n === 1 ? '' : 's') + ' added from the template'); };
  App.itemForm = function (o) {
    UI.openModal({
      title: o.title, size: 'small', subtitle: o.subtitle,
      body: '<label class="field"><span>Heading</span><input id="it-title" value="' + esc(o.item.title) + '" maxlength="160" autocomplete="off" autofocus></label>' +
        '<label class="field"><span>Checkboxes <em>(one per line; leave empty for a single box)</em></span><textarea id="it-details" rows="7">' + esc((o.item.details || []).join('\n')) + '</textarea></label>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="it-save">Save</button>',
      onMount: m => m.querySelector('#it-save').addEventListener('click', () => {
        const title = m.querySelector('#it-title').value.trim();
        if (!title) { m.querySelector('#it-title').classList.add('invalid'); m.querySelector('#it-title').focus(); return; }
        const details = m.querySelector('#it-details').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        UI.closeModal(); o.save({ title, details });
      }),
    });
  };
  A['task-edit'] = el => {
    const t = S.raw().tasks.find(x => x.id === el.dataset.id);
    App.itemForm({ title: 'Edit checklist item', subtitle: t.source === 'template' ? 'Changes this person\'s copy only. Edit the template in More › Level checklists.' : '', item: { title: t.text, details: t.details },
      save: d => { S.updateTask(t.id, { text: d.title, details: d.details }); UI.toast('Saved'); } });
  };
  A['task-delete'] = async el => {
    const t = S.raw().tasks.find(x => x.id === el.dataset.id);
    if (await UI.confirmDlg({ title: 'Remove checklist item?', message: '“' + esc(t.text) + '”' + ((t.details || []).length ? ' and its ' + t.details.length + ' boxes' : '') + ' will be removed from this person\'s list.', ok: 'Remove', danger: true })) { S.deleteTask(t.id); UI.toast('Item removed'); }
  };

  // reviews
  App.reviewForm = function (staffId, reviewId) {
    const r = reviewId ? S.raw().reviews.find(x => x.id === reviewId) : null;
    const s = S.getStaff(r ? r.staffId : staffId);
    const vals = { teaching: r ? r.teaching : 0, energy: r ? r.energy : 0, leadership: r ? r.leadership : 0 };
    const rater = k => '<div class="rate-row"><span class="rate-l">' + k[0].toUpperCase() + k.slice(1) + '</span><div class="rate-btns" role="radiogroup" aria-label="' + k + '">' + [1, 2, 3, 4, 5].map(n => '<button type="button" class="rate-btn' + (vals[k] === n ? ' on' : '') + '" data-rate="' + k + '" data-v="' + n + '" role="radio" aria-checked="' + (vals[k] === n) + '">' + n + '</button>').join('') + '</div></div>';
    UI.openModal({
      title: (r ? 'Edit review' : 'Monthly review') + ' · ' + esc(s.name), subtitle: '1 = needs work · 3 = solid · 5 = outstanding',
      body: '<div class="form-row"><label class="field"><span>Month</span><input type="month" id="rv-month" value="' + (r ? r.month : App.thisMonth()) + '"></label>' +
        '<label class="field"><span>Reviewer</span><input id="rv-by" value="' + esc(r ? r.reviewer : S.settings().enteredBy) + '" placeholder="Head instructor"></label></div>' +
        rater('teaching') + rater('energy') + rater('leadership') +
        '<label class="field"><span>Comment</span><textarea id="rv-comment" rows="3" maxlength="600" placeholder="What went well, what to work on next month">' + esc(r ? r.comment : '') + '</textarea></label>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="rv-save">Save review</button>',
      onMount: m => {
        m.querySelectorAll('[data-rate]').forEach(b => b.addEventListener('click', () => {
          vals[b.dataset.rate] = +b.dataset.v;
          m.querySelectorAll('[data-rate="' + b.dataset.rate + '"]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
        }));
        m.querySelector('#rv-save').addEventListener('click', () => {
          const month = m.querySelector('#rv-month').value, reviewer = m.querySelector('#rv-by').value.trim();
          if (!vals.teaching || !vals.energy || !vals.leadership) { UI.toast('Pick a 1–5 rating for all three.', { type: 'error' }); return; }
          if (!month) { m.querySelector('#rv-month').classList.add('invalid'); return; }
          if (!reviewer) { m.querySelector('#rv-by').classList.add('invalid'); m.querySelector('#rv-by').focus(); return; }
          const data = { staffId: s.id, month, reviewer, comment: m.querySelector('#rv-comment').value, ...vals };
          if (r) S.updateReview(r.id, { month, reviewer, comment: data.comment.trim(), ...vals });
          else {
            const dup = S.listReviews(s.id).find(x => x.month === month);
            S.addReview(data);
            if (dup) UI.toast('Saved. Note: ' + esc(s.name) + ' already had a ' + U.monthLabel(month) + ' review.');
          }
          UI.closeModal(); if (r || !S.listReviews(s.id).filter(x => x.month === month)[1]) UI.toast('Review saved');
        });
      },
    });
  };
  A['review-add'] = el => App.reviewForm(el.dataset.staff, null);
  A['review-edit'] = el => App.reviewForm(null, el.dataset.id);
  A['review-delete'] = async el => {
    if (await UI.confirmDlg({ title: 'Delete review?', message: 'This removes the review permanently.', ok: 'Delete', danger: true })) { S.deleteReview(el.dataset.id); UI.toast('Review deleted'); }
  };
})(window);
