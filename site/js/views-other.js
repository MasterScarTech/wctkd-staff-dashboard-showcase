/* Log, Notes, Schedule (+ import), Settings (+ milestones, backup, import), staff home (#/me). */
(function (global) {
  'use strict';
  const U = global.U, UI = global.UI, S = global.Store, App = global.App;
  const T = S.SCORE_TYPES, A = App.actions, icon = UI.icon, esc = U.esc;

  /* ==================================================================== */
  /* LOG                                                                   */
  /* ==================================================================== */
  /* month null = not chosen yet (the log view fills in the current America/Chicago month).
     '' = All time, 'year:this' / 'year:last' = calendar years (America/Chicago), 'YYYY-MM' = one month.
     The log and the log's leaderboard follow it. Promotion eligibility is the all-time total (views-staff.js)
     and does not read LF.month. */
  const LF = App.logFilters = { staffId: '', school: '', type: '', month: null, deleted: false, limit: 150, monthOpen: false };

  function schoolMonth() { return U.chicagoYmd().slice(0, 7); }
  function schoolYear() { return Number(U.chicagoYmd().slice(0, 4)); }
  const RANGES = ['', 'year:this', 'year:last'];
  function validPick(m) { return RANGES.includes(m) || /^\d{4}-\d{2}$/.test(m); }
  /** Date prefix for a pick: '' (everything), 'YYYY' (a calendar year) or 'YYYY-MM'. Entry dates are school-local YYYY-MM-DD. */
  function rangePrefix(m) {
    if (m === 'year:this') return String(schoolYear());
    if (m === 'year:last') return String(schoolYear() - 1);
    return m || '';
  }
  function rangeLabel(m) {
    if (m === 'year:this') return 'This year (' + schoolYear() + ')';
    if (m === 'year:last') return 'Last year (' + (schoolYear() - 1) + ')';
    if (!m) return 'All time';
    return U.monthLabel(m);
  }
  App.logRangePrefix = () => rangePrefix(LF.month || '');

  /** All time, This year, Last year, then months that have a score (including deleted, so the Deleted view can
   *  still be filtered) plus this month, newest first. */
  function logMonthChoices() {
    const cur = schoolMonth();
    const have = new Set([cur]);
    const take = list => list.forEach(s => {
      const m = s && s.date ? String(s.date).slice(0, 7) : '';
      if (/^\d{4}-\d{2}$/.test(m)) have.add(m);
    });
    take(S.listScores());
    take(S.listDeletedScores());
    if (LF.month && /^\d{4}-\d{2}$/.test(LF.month)) have.add(LF.month);
    const months = Array.from(have).sort((a, b) => b.localeCompare(a));
    return RANGES.map((v, i) => ({ value: v, label: rangeLabel(v), range: true, last: i === RANGES.length - 1 }))
      .concat(months.map(m => ({ value: m, label: U.monthLabel(m) + (m === cur ? ' · this month' : '') })));
  }

  function optId(v) { return v === '' ? 'all' : v.replace(':', '-'); }
  function monthPicker() {
    const choices = logMonthChoices();
    const value = LF.month || '';
    const selected = choices.find(o => o.value === value) || choices[0];
    const open = !!LF.monthOpen;
    let menu = '';
    if (open) {
      menu = '<ul class="month-menu" id="lf-month-menu" role="listbox" aria-label="Month or range">' + choices.map(o => {
        const on = o.value === value;
        const cls = o.range ? 'range' + (o.last ? ' range-last' : '') : '';
        return '<li' + (cls ? ' class="' + cls + '"' : '') + '><button type="button" class="month-opt" role="option" id="lf-opt-' + optId(o.value) + '" aria-selected="' + on + '" data-action="log-month-pick" data-month="' + esc(o.value) + '">' + esc(o.label) + '</button></li>';
      }).join('') + '</ul>';
    }
    return '<div class="field inline month-field"><span id="lf-month-label" data-action="log-month-toggle">Month</span>' +
      '<button type="button" class="month-btn" id="lf-month" aria-labelledby="lf-month-label" aria-haspopup="listbox" aria-expanded="' + open + '"' + (open ? ' aria-controls="lf-month-menu"' : '') + ' data-action="log-month-toggle">' + esc(selected.label) + '</button>' +
      menu + '</div>';
  }

  App.logItem = function (sc, o) {
    o = o || {};
    const del = !!sc.deletedAt;
    return '<li class="log-item' + (del ? ' deleted' : '') + '" data-key="lg-' + sc.id + '">' + UI.ptsBadge(sc.points) +
      '<div class="log-main"><div class="log-title">' + (o.hideName ? '' : '<a href="#/staff/' + sc.staffId + '"><b>' + esc(App.staffName(sc.staffId)) + '</b></a> · ') + esc(sc.reason || T[sc.type].label) + '</div>' +
      '<div class="log-meta">' + esc(U.fmtDateShort(sc.date)) + (sc.school ? ' · ' + esc(sc.school) : '') + ' · by ' + esc(sc.enteredBy || '?') + ' · <time>' + esc(U.fmtDateTime(sc.ts)) + '</time>' +
      (del ? '<br><span class="del-note">' + esc(sc.deleteReason || 'Deleted') + ' by ' + esc(sc.deletedBy || '?') + ' · ' + esc(U.fmtDateTime(sc.deletedAt)) + '</span>' : '') + '</div></div>' +
      (o.readOnly ? '' : del ? '<button class="icon-btn sm" data-action="log-restore" data-id="' + sc.id + '" aria-label="Restore entry" title="Restore">' + icon('restore') + '</button>'
        : '<button class="icon-btn sm" data-action="log-delete" data-id="' + sc.id + '" aria-label="Delete entry" title="Delete / undo">' + icon('trash') + '</button>') +
    '</li>';
  };

  function filteredLog() {
    const src = LF.deleted ? S.listDeletedScores() : S.listScores();
    return src.filter(s => (!LF.staffId || s.staffId === LF.staffId) && (!LF.school || s.school === LF.school) && (!LF.type || s.type === LF.type) && String(s.date).startsWith(rangePrefix(LF.month || '')))
      .sort((a, b) => LF.deleted ? (b.deletedAt || '').localeCompare(a.deletedAt || '') : (b.ts.localeCompare(a.ts)));
  }

  App.views.log = function () {
    if (LF.month === null) LF.month = schoolMonth();
    const list = filteredLog();
    const net = Math.round(list.reduce((a, s) => a + s.points, 0) * 100) / 100;
    const staffOpts = [{ value: '', label: 'All staff' }].concat(S.listStaff({ includeArchived: true }).map(s => ({ value: s.id, label: s.name + (s.archived ? ' (archived)' : '') })));
    const pick = LF.month || '';
    const blurb = /^\d{4}-\d{2}$/.test(pick)
      ? 'Point changes in ' + U.monthLabel(pick) + ', who entered them and when. Newest first. The leaderboard is that same month.'
      : pick ? 'Point changes in ' + rangeLabel(pick).replace(/^This year/, 'this year').replace(/^Last year/, 'last year') + ', who entered them and when. Newest first. The leaderboard is that same year.'
      : 'Every point change, who entered it and when. Newest first. The leaderboard is all time. Pick a month or year to narrow both.';
    let h = '<div class="page-head"><div><h1>Score log</h1><p class="muted">' + esc(blurb) + '</p></div>' +
      '<button class="btn ghost" data-action="log-export">' + icon('download') + 'Export CSV</button></div>';
    const monthDirty = LF.month !== schoolMonth();
    h += '<div class="toolbar card">' +
      '<label class="field inline"><span>Staff</span><select id="lf-staff" data-change="log-filter" data-key="staffId">' + UI.options(staffOpts, LF.staffId) + '</select></label>' +
      '<label class="field inline"><span>School</span><select id="lf-school" data-change="log-filter" data-key="school">' + UI.options([{ value: '', label: 'All' }].concat(S.SCHOOLS), LF.school) + '</select></label>' +
      '<label class="field inline"><span>Type</span><select id="lf-type" data-change="log-filter" data-key="type">' + UI.options([{ value: '', label: 'All types' }].concat(Object.keys(T).map(k => ({ value: k, label: T[k].label }))), LF.type) + '</select></label>' +
      monthPicker() +
      '<button class="btn ghost sm' + (LF.deleted ? ' active' : '') + '" data-action="log-deleted" aria-pressed="' + LF.deleted + '">' + icon('trash') + (LF.deleted ? 'Showing deleted' : 'Deleted') + '</button>' +
      ((LF.staffId || LF.school || LF.type || monthDirty) ? '<button class="link-btn" data-action="log-clear">Clear filters</button>' : '') +
    '</div>';
    h += '<div class="summary-chips"><span class="chip static"><b>' + list.length + '</b> entries</span>' + (LF.deleted ? '' : '<span class="chip static">Net ' + UI.ptsBadge(net) + '</span>') + '</div>';
    // Leaderboard follows the picked range (top 3 per school, positive totals only). Promotion points are all-time
    // and are not filtered here.
    h += '<div id="log-leaderboard">' + App.leaderboardCard(rangePrefix(pick), null, false, rangeLabel(pick)) + '</div>';
    if (!list.length) return h + UI.empty('list', LF.deleted ? 'Nothing deleted' : 'No entries yet', LF.deleted ? 'Deleted and undone entries show up here so nothing is lost.' : 'Score someone from the Today tab and it shows up here.');
    h += '<ul class="log-list card">' + list.slice(0, LF.limit).map(sc => App.logItem(sc)).join('') + '</ul>';
    if (list.length > LF.limit) h += '<button class="btn ghost block" data-action="log-more">Show more (' + (list.length - LF.limit) + ')</button>';
    return h;
  };
  A['log-filter'] = el => { LF[el.dataset.key] = el.value; LF.limit = 150; App.render(); };
  A['log-month-toggle'] = () => {
    LF.monthOpen = !LF.monthOpen;
    if (LF.monthOpen) App.afterRender = root => {
      const menu = root.querySelector('#lf-month-menu');
      const btn = root.querySelector('#lf-month');
      if (menu && btn) {
        const bottomGap = window.innerWidth < 900 ? 76 : 12;
        const space = window.innerHeight - btn.getBoundingClientRect().bottom - 8 - bottomGap;
        menu.style.maxHeight = Math.max(132, space) + 'px';
      }
      const sel = root.querySelector('#lf-month-menu [aria-selected="true"]');
      if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
    };
    App.render();
  };
  A['log-month-pick'] = el => {
    const m = el.getAttribute('data-month') || '';
    if (!validPick(m)) return;
    LF.month = m; LF.monthOpen = false; LF.limit = 150; App.render();
  };
  A['log-deleted'] = () => { LF.deleted = !LF.deleted; App.render(); };
  A['log-clear'] = () => { Object.assign(LF, { staffId: '', school: '', type: '', month: schoolMonth(), monthOpen: false }); App.render(); };
  A['log-more'] = () => { LF.limit += 300; App.render(); };
  A['log-for'] = el => { Object.assign(LF, { staffId: el.dataset.staff, school: '', type: '', month: '', deleted: false, monthOpen: false }); App.go('#/log'); };

  document.addEventListener('click', e => {
    if (!LF.monthOpen) return;
    if (e.target.closest && e.target.closest('#lf-month-label, #lf-month, #lf-month-menu')) return;
    LF.monthOpen = false;
    if (App.route && App.route.name === 'log') App.render();
  });
  document.addEventListener('keydown', e => {
    if (!LF.monthOpen) return;
    const menu = document.getElementById('lf-month-menu');
    if (e.key === 'Escape') { LF.monthOpen = false; App.render(); const b = document.getElementById('lf-month'); if (b) b.focus(); return; }
    if (!menu || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const opts = Array.from(menu.querySelectorAll('[role="option"]'));
    if (!opts.length) return;
    e.preventDefault();
    const i = opts.indexOf(document.activeElement);
    const n = e.key === 'ArrowDown' ? Math.min(opts.length - 1, (i < 0 ? -1 : i) + 1) : Math.max(0, (i < 0 ? 1 : i) - 1);
    opts[n].focus();
  });
  window.addEventListener('hashchange', () => { if (!/^#\/log(\/|$)/.test(location.hash || '')) LF.monthOpen = false; });
  A['log-delete'] = async el => {
    const sc = S.listScores().find(x => x.id === el.dataset.id); if (!sc) return;
    const linked = sc.linkedId ? S.listScores().find(x => x.id === sc.linkedId) : null;
    const ok = await UI.confirmDlg({
      title: 'Delete this entry?', danger: true, ok: 'Delete',
      message: '<b>' + esc(App.staffName(sc.staffId)) + '</b> · ' + esc(sc.reason) + ' (' + U.fmtPts(sc.points) + ') on ' + esc(U.fmtDateShort(sc.date)) + '.' +
        (linked ? '<br><br>The linked entry for <b>' + esc(App.staffName(linked.staffId)) + '</b> (' + esc(linked.reason) + ', ' + U.fmtPts(linked.points) + ') is removed too.' : '') +
        '<br><br>It moves to Deleted, so you can restore it.',
    });
    if (!ok) return;
    const by = await App.needBy(); if (!by) return;
    const ids = S.deleteScore(sc.id, by, 'Deleted from log');
    UI.toast(ids.length > 1 ? '2 linked entries deleted' : 'Entry deleted', { action: 'Undo', onAction: () => S.undo([], ids, by) });
  };
  A['log-restore'] = el => {
    const d = S.listDeletedScores().find(x => x.id === el.dataset.id);
    const ids = [d.id];
    if (d.linkedId && S.listDeletedScores().some(x => x.id === d.linkedId)) ids.push(d.linkedId);
    if (d.type !== 'covered' && T[d.type].kind === 'attendance' && S.attendanceFor(d.date, d.staffId, d.school)) { UI.toast('That shift already has a newer mark. Clear it first.', { type: 'error' }); return; }
    S.undo([], ids, S.settings().enteredBy); UI.toast('Restored');
  };
  A['log-export'] = () => {
    const rows = [['Date', 'Staff', 'School', 'Type', 'Reason', 'Points', 'Entered by', 'Entered at']];
    filteredLog().slice().reverse().forEach(s => rows.push([s.date, App.staffName(s.staffId), s.school, T[s.type].label, s.reason, s.points, s.enteredBy, s.ts]));
    U.download('wct-score-log-' + U.todayYmd() + '.csv', U.toCSV(rows), 'text/csv');
    UI.toast('Score log exported');
  };

  /* ==================================================================== */
  /* NOTES                                                                 */
  /* ==================================================================== */
  const NF = App.notesFilters = { staffId: '', school: '', kind: '' };
  const KIND = { shift: 'Shift note', feedback: 'Head instructor feedback' };

  App.noteItem = function (n, showName, readOnly) {
    return '<article class="note-item k-' + n.kind + '" data-key="nt-' + n.id + '"><div class="note-top">' +
      '<span class="kind-tag k-' + n.kind + '">' + esc(KIND[n.kind] || n.kind) + '</span>' +
      (showName ? '<a href="#/staff/' + n.staffId + '"><b>' + esc(App.staffName(n.staffId)) + '</b></a>' : '') +
      '<span class="muted small">' + esc(U.fmtDateShort(n.date)) + (n.school ? ' · ' + esc(n.school) : '') + (n.shift ? ' · ' + esc(n.shift) : '') + '</span></div>' +
      '<p class="note-text">' + esc(n.text).replace(/\n/g, '<br>') + '</p>' +
      '<div class="note-foot"><span class="muted small">— ' + esc(n.author || '?') + (n.editedAt ? ' · edited' : '') + '</span>' +
      (readOnly ? '' : '<span class="row-actions"><button class="link-btn" data-action="note-edit" data-id="' + n.id + '">Edit</button><button class="link-btn danger-text" data-action="note-delete" data-id="' + n.id + '">Delete</button></span>') + '</div></article>';
  };

  App.views.notes = function () {
    const list = S.listNotes({ staffId: NF.staffId, school: NF.school, kind: NF.kind });
    let h = '<div class="page-head"><div><h1>Notes & feedback</h1><p class="muted">Shift notes and head instructor feedback, newest first.</p></div>' +
      '<button class="btn primary" data-action="note-add">' + icon('plus') + 'Add note</button></div>';
    h += '<div class="toolbar card">' +
      '<label class="field inline"><span>Staff</span><select id="nf-staff" data-change="notes-filter" data-key="staffId">' + UI.options([{ value: '', label: 'All staff' }].concat(S.listStaff({ includeArchived: true }).map(s => ({ value: s.id, label: s.name }))), NF.staffId) + '</select></label>' +
      '<label class="field inline"><span>School</span><select id="nf-school" data-change="notes-filter" data-key="school">' + UI.options([{ value: '', label: 'All' }].concat(S.SCHOOLS), NF.school) + '</select></label>' +
      '<div class="seg" role="group" aria-label="Kind">' + [['', 'All'], ['shift', 'Shift notes'], ['feedback', 'Feedback']].map(([v, l]) => '<button class="seg-btn' + (NF.kind === v ? ' on' : '') + '" data-action="notes-kind" data-kind="' + v + '" aria-pressed="' + (NF.kind === v) + '">' + l + '</button>').join('') + '</div>' +
    '</div>';
    if (!list.length) return h + UI.empty('note', 'No notes yet', 'Add a note from here, from a staff profile, or from the ⋯ More button on a shift.', '<button class="btn primary" data-action="note-add">' + icon('plus') + 'Add note</button>');
    return h + '<div class="notes-list">' + list.map(n => App.noteItem(n, true)).join('') + '</div>';
  };
  A['notes-filter'] = el => { NF[el.dataset.key] = el.value; App.render(); };
  A['notes-kind'] = el => { NF.kind = el.dataset.kind; App.render(); };
  A['notes-for'] = el => { NF.staffId = el.dataset.staff; App.go('#/notes'); };

  App.noteForm = function (pre, noteId) {
    const n = noteId ? S.raw().notes.find(x => x.id === noteId) : null;
    const d = n || Object.assign({ date: App.day, staffId: '', school: '', shift: '', kind: 'shift', author: S.settings().enteredBy, text: '' }, pre || {});
    if (!n && !d.author) d.author = S.settings().enteredBy;
    if (!d.school && d.staffId) { const s = S.getStaff(d.staffId); d.school = s ? s.schools[0] : ''; }
    UI.openModal({
      title: n ? 'Edit note' : 'Add note',
      body: '<div class="seg full" role="radiogroup" aria-label="Kind">' + Object.keys(KIND).map(k => '<button type="button" class="seg-btn' + (d.kind === k ? ' on' : '') + '" data-kind="' + k + '" role="radio" aria-checked="' + (d.kind === k) + '">' + KIND[k] + '</button>').join('') + '</div>' +
        '<label class="field"><span>Staff member</span><select id="nt-staff">' + (d.staffId ? '' : '<option value="">Choose…</option>') + UI.options(S.listStaff({ includeArchived: !!n }).map(s => ({ value: s.id, label: s.name })), d.staffId) + '</select></label>' +
        '<div class="form-row"><label class="field"><span>Date</span><input type="date" id="nt-date" value="' + esc(d.date) + '"></label>' +
        '<label class="field"><span>School</span><select id="nt-school">' + UI.options([{ value: '', label: '—' }].concat(S.SCHOOLS), d.school) + '</select></label></div>' +
        '<div class="form-row"><label class="field"><span>Shift <em>(optional)</em></span><input id="nt-shift" value="' + esc(d.shift) + '" placeholder="e.g. 3:30–7:45 PM"></label>' +
        '<label class="field"><span>Author</span><input id="nt-author" value="' + esc(d.author) + '" placeholder="Your name"></label></div>' +
        '<label class="field"><span>Note</span><textarea id="nt-text" rows="4" maxlength="1500" placeholder="What happened? What should they keep doing or work on?" autofocus>' + esc(d.text) + '</textarea></label>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="nt-save">' + (n ? 'Save' : 'Add note') + '</button>',
      onMount: m => {
        let kind = d.kind;
        m.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => { kind = b.dataset.kind; m.querySelectorAll('[data-kind]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); }));
        m.querySelector('#nt-save').addEventListener('click', () => {
          const v = { staffId: m.querySelector('#nt-staff').value, date: m.querySelector('#nt-date').value, school: m.querySelector('#nt-school').value, shift: m.querySelector('#nt-shift').value.trim(), author: m.querySelector('#nt-author').value.trim(), text: m.querySelector('#nt-text').value.trim(), kind };
          for (const [k, sel] of [['staffId', '#nt-staff'], ['date', '#nt-date'], ['author', '#nt-author'], ['text', '#nt-text']]) {
            if (!v[k]) { const f = m.querySelector(sel); f.classList.add('invalid'); f.focus(); return; }
          }
          if (n) S.updateNote(n.id, v); else S.addNote(v);
          if (v.author && v.author !== S.settings().enteredBy && !S.settings().enteredBy) S.setEnteredBy(v.author);
          UI.closeModal(); UI.toast(n ? 'Note saved' : (kind === 'feedback' ? 'Feedback' : 'Note') + ' added for <b>' + esc(App.staffName(v.staffId)) + '</b>');
        });
      },
    });
  };
  A['note-add'] = el => App.noteForm(el.dataset.staff ? { staffId: el.dataset.staff } : {});
  A['note-edit'] = el => App.noteForm(null, el.dataset.id);
  A['note-delete'] = async el => { if (await UI.confirmDlg({ title: 'Delete note?', message: 'This removes the note permanently.', ok: 'Delete', danger: true })) { S.deleteNote(el.dataset.id); UI.toast('Note deleted'); } };

  /* ==================================================================== */
  /* SCHEDULE                                                              */
  /* ==================================================================== */
  const SF = App.schedState = { tab: 'weekly', school: 'Inverness', asOf: '', pastChanges: false, plan: null, fileName: '', replace: true, effective: '', createNew: false };
  const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

  App.views.schedule = function () {
    const tabs = [['weekly', 'Weekly'], ['dates', 'Date changes'], ['import', 'Upload template']];
    let h = '<div class="page-head"><div><h1>Schedule</h1><p class="muted">Recurring weekly shifts, plus one-off date changes. Upload a spreadsheet to change it in bulk.</p></div></div>';
    h += '<div class="seg tabs-seg" role="tablist">' + tabs.map(([k, l]) => '<button class="seg-btn' + (SF.tab === k ? ' on' : '') + '" role="tab" aria-selected="' + (SF.tab === k) + '" data-action="sched-tab" data-tab="' + k + '">' + l + '</button>').join('') + '</div>';
    if (SF.tab === 'weekly') h += weeklyView();
    else if (SF.tab === 'dates') h += datesView();
    else h += importView();
    return h;
  };

  function weeklyView() {
    const asOf = SF.asOf || U.todayYmd();
    const shifts = S.listShifts(asOf).filter(x => x.school === SF.school && (S.getStaff(x.staffId) && !S.getStaff(x.staffId).archived));
    const effs = Array.from(new Set(shifts.map(x => x.from).filter(Boolean))).sort();
    let h = '<div class="toolbar card">' +
      '<div class="seg" role="group" aria-label="School">' + S.SCHOOLS.map(s => '<button class="seg-btn ' + (s === 'Hoover' ? 'hoo' : 'inv') + (SF.school === s ? ' on' : '') + '" data-action="sched-school" data-school="' + s + '" aria-pressed="' + (SF.school === s) + '">' + s + '</button>').join('') + '</div>' +
      '<label class="field inline"><span>As of</span><input type="date" id="sch-asof" value="' + asOf + '" data-change="sched-asof"></label>' +
      '<span class="muted small grow">' + shifts.length + ' weekly shifts' + (effs.length ? ' · effective ' + effs.map(U.fmtDateShort).join(', ') : '') + '</span>' +
      '<button class="btn ghost sm" data-action="sched-export">' + icon('download') + 'Download as CSV</button>' +
      '<button class="btn primary sm" data-action="shift-add">' + icon('plus') + 'Add weekly shift</button>' +
    '</div>';
    const days = DAY_ORDER.filter(d => d !== 0 && d !== 5 || shifts.some(x => x.dow === d));
    h += '<div class="week-grid">' + days.map(d => {
      const list = shifts.filter(x => x.dow === d).sort((a, b) => a.start.localeCompare(b.start) || App.staffName(a.staffId).localeCompare(App.staffName(b.staffId)));
      return '<div class="week-col"><h3>' + U.DOW_NAMES[d] + '<span>' + list.length + '</span></h3>' +
        (list.length ? list.map(x => '<button class="shift-chip ' + (SF.school === 'Hoover' ? 'hoo' : 'inv') + '" data-action="shift-edit" data-id="' + x.id + '"><b>' + esc(App.staffName(x.staffId)) + '</b><span>' + esc(U.fmtRange(x.start, x.end)) + '</span>' + (x.role ? '<em>' + esc(x.role) + '</em>' : '') + '</button>').join('') : '<p class="muted small none">No shifts</p>') + '</div>';
    }).join('') + '</div>';
    h += '<p class="muted small">No Friday shifts on the current schedule, so Friday and Sunday are hidden until someone is scheduled.</p>';
    return h;
  }
  A['sched-tab'] = el => { SF.tab = el.dataset.tab; App.render(); };
  A['sched-school'] = el => { SF.school = el.dataset.school; App.render(); };
  A['sched-asof'] = el => { SF.asOf = el.value; App.render(); };
  A['sched-export'] = () => {
    const asOf = SF.asOf || U.todayYmd();
    const rows = [['Date', 'Day of Week', 'School', 'Staff Name', 'Shift Start', 'Shift End', 'Role', 'Action']];
    S.listShifts(asOf).filter(x => S.getStaff(x.staffId) && !S.getStaff(x.staffId).archived)
      .sort((a, b) => a.school.localeCompare(b.school) || DAY_ORDER.indexOf(a.dow) - DAY_ORDER.indexOf(b.dow) || a.start.localeCompare(b.start))
      .forEach(x => rows.push(['', U.DOW_NAMES[x.dow], x.school, App.staffName(x.staffId), U.fmtTime(x.start, true), U.fmtTime(x.end, true), x.role, '']));
    S.listOverrides().filter(o => o.date >= U.todayYmd()).forEach(o => rows.push([o.date, U.DOW_NAMES[U.dowOf(o.date)], o.school, App.staffName(o.staffId), U.fmtTime(o.start, true), U.fmtTime(o.end, true), o.role, o.type === 'off' ? 'Off' : 'Add']));
    U.download('wct-schedule-' + asOf + '.csv', U.toCSV(rows), 'text/csv');
    UI.toast('Schedule downloaded. Edit it and upload it back on the Upload tab.');
  };

  App.shiftForm = function (id) {
    const x = id ? S.raw().shifts.find(s => s.id === id) : { staffId: '', school: SF.school, dow: 1, start: '15:30', end: '19:00', role: '', from: '', to: '' };
    UI.openModal({
      title: id ? 'Edit weekly shift' : 'Add weekly shift', size: 'small',
      body: '<label class="field"><span>Staff member</span><select id="sh-staff">' + (x.staffId ? '' : '<option value="">Choose…</option>') + UI.options(S.listStaff().map(s => ({ value: s.id, label: s.name })), x.staffId) + '</select></label>' +
        '<div class="form-row"><label class="field"><span>School</span><select id="sh-school">' + UI.options(S.SCHOOLS, x.school) + '</select></label>' +
        '<label class="field"><span>Day</span><select id="sh-dow">' + UI.options(DAY_ORDER.map(d => ({ value: d, label: U.DOW_NAMES[d] })), x.dow) + '</select></label></div>' +
        '<div class="form-row"><label class="field"><span>Start</span><input type="time" id="sh-start" value="' + esc(x.start) + '"></label><label class="field"><span>End</span><input type="time" id="sh-end" value="' + esc(x.end) + '"></label></div>' +
        '<label class="field"><span>Role <em>(optional)</em></span><input id="sh-role" value="' + esc(x.role) + '" maxlength="60" placeholder="e.g. Floor assistant"></label>' +
        '<div class="form-row"><label class="field"><span>Starts <em>(optional)</em></span><input type="date" id="sh-from" value="' + esc(x.from) + '"></label><label class="field"><span>Ends <em>(optional)</em></span><input type="date" id="sh-to" value="' + esc(x.to) + '"></label></div>',
      footer: (id ? '<button class="btn ghost danger-text push-left" id="sh-del">' + icon('trash') + 'Delete</button>' : '') + '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="sh-save">Save</button>',
      onMount: m => {
        m.querySelector('#sh-save').addEventListener('click', () => {
          const v = { staffId: m.querySelector('#sh-staff').value, school: m.querySelector('#sh-school').value, dow: +m.querySelector('#sh-dow').value, start: m.querySelector('#sh-start').value, end: m.querySelector('#sh-end').value, role: m.querySelector('#sh-role').value.trim(), from: m.querySelector('#sh-from').value, to: m.querySelector('#sh-to').value };
          if (!v.staffId) { m.querySelector('#sh-staff').classList.add('invalid'); return; }
          if (v.start && v.end && v.end <= v.start) { UI.toast('End time must be after start time.', { type: 'error' }); return; }
          if (id) S.updateShift(id, v); else S.addShift(v);
          UI.closeModal(); UI.toast('Weekly schedule saved');
        });
        const del = m.querySelector('#sh-del');
        if (del) del.addEventListener('click', async () => {
          UI.closeModal();
          if (await UI.confirmDlg({ title: 'Delete weekly shift?', message: esc(App.staffName(x.staffId)) + ' · ' + U.DOW_NAMES[x.dow] + ' ' + esc(U.fmtRange(x.start, x.end)) + ' at ' + esc(x.school) + '. Past scores are kept.', ok: 'Delete', danger: true })) { S.deleteShift(id); UI.toast('Shift deleted'); }
        });
      },
    });
  };
  A['shift-add'] = () => App.shiftForm(null);
  A['shift-edit'] = el => App.shiftForm(el.dataset.id);

  function datesView() {
    const today = U.todayYmd();
    const all = S.listOverrides();
    const list = all.filter(o => SF.pastChanges ? o.date < today : o.date >= today);
    if (SF.pastChanges) list.reverse();
    let h = '<div class="toolbar card"><span class="muted small grow">One-day changes: an extra shift for someone, or someone off for the day. They don\'t change the weekly schedule.</span>' +
      '<button class="btn ghost sm' + (SF.pastChanges ? ' active' : '') + '" data-action="dates-past">' + (SF.pastChanges ? 'Showing past' : 'Show past (' + all.filter(o => o.date < today).length + ')') + '</button>' +
      '<button class="btn primary sm" data-action="override-add">' + icon('plus') + 'Add date change</button></div>';
    if (!list.length) return h + UI.empty('calendar', SF.pastChanges ? 'No past date changes' : 'No upcoming date changes', 'Add one here, from the Today tab, or with dated rows in the upload template.');
    return h + '<ul class="card plain-list">' + list.map(o => '<li class="ov-item"><span class="ov-date"><b>' + esc(U.fmtDateShort(o.date)) + '</b></span><span class="kind-tag ' + (o.type === 'off' ? 'off' : 'add') + '">' + (o.type === 'off' ? 'Off' : 'Extra shift') + '</span>' +
      '<span class="grow"><a href="#/staff/' + o.staffId + '"><b>' + esc(App.staffName(o.staffId)) + '</b></a> ' + UI.schoolTag(o.school) + (o.type === 'add' ? ' <span class="muted small">' + esc(U.fmtRange(o.start, o.end)) + (o.role ? ' · ' + esc(o.role) : '') + '</span>' : '') + '</span>' +
      '<button class="icon-btn sm" data-action="override-delete" data-id="' + o.id + '" aria-label="Delete date change">' + icon('trash') + '</button></li>').join('') + '</ul>';
  }
  A['dates-past'] = () => { SF.pastChanges = !SF.pastChanges; App.render(); };
  A['override-delete'] = async el => { if (await UI.confirmDlg({ title: 'Delete date change?', message: 'That day goes back to the weekly schedule.', ok: 'Delete', danger: true })) { S.deleteOverride(el.dataset.id); UI.toast('Date change deleted'); } };
  A['override-add'] = () => {
    UI.openModal({
      title: 'Add date change', size: 'small',
      body: '<div class="seg full" role="radiogroup">' + [['add', 'Extra shift'], ['off', 'Off this day']].map(([k, l], i) => '<button type="button" class="seg-btn' + (i === 0 ? ' on' : '') + '" data-ovtype="' + k + '">' + l + '</button>').join('') + '</div>' +
        '<label class="field"><span>Date</span><input type="date" id="ov-date" value="' + App.day + '"></label>' +
        '<div class="form-row"><label class="field"><span>Staff member</span><select id="ov-staff">' + UI.options(S.listStaff().map(s => ({ value: s.id, label: s.name }))) + '</select></label>' +
        '<label class="field"><span>School</span><select id="ov-school">' + UI.options(S.SCHOOLS, SF.school) + '</select></label></div>' +
        '<div class="form-row ov-times"><label class="field"><span>Start</span><input type="time" id="ov-start" value="15:30"></label><label class="field"><span>End</span><input type="time" id="ov-end" value="19:00"></label></div>' +
        '<label class="field ov-times"><span>Role <em>(optional)</em></span><input id="ov-role" maxlength="60"></label>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="ov-save">Save</button>',
      onMount: m => {
        let type = 'add';
        m.querySelectorAll('[data-ovtype]').forEach(b => b.addEventListener('click', () => { type = b.dataset.ovtype; m.querySelectorAll('[data-ovtype]').forEach(x => x.classList.toggle('on', x === b)); m.querySelectorAll('.ov-times').forEach(x => { x.hidden = type === 'off'; }); }));
        m.querySelector('#ov-save').addEventListener('click', () => {
          const date = m.querySelector('#ov-date').value; if (!date) { m.querySelector('#ov-date').classList.add('invalid'); return; }
          S.addOverride({ date, type, staffId: m.querySelector('#ov-staff').value, school: m.querySelector('#ov-school').value, start: m.querySelector('#ov-start').value, end: m.querySelector('#ov-end').value, role: m.querySelector('#ov-role').value.trim() });
          UI.closeModal(); UI.toast('Date change saved for ' + esc(U.fmtDateShort(date)));
        });
      },
    });
  };

  /* ---------- import ---------- */
  const HEADER_MAP = {
    date: 'date', specificdate: 'date', dayofweek: 'dow', day: 'dow', weekday: 'dow', school: 'school', location: 'school',
    staffname: 'name', name: 'name', staff: 'name', staffmember: 'name', shiftstart: 'start', start: 'start', starttime: 'start', timein: 'start',
    shiftend: 'end', end: 'end', endtime: 'end', timeout: 'end', role: 'role', position: 'role', action: 'action', type: 'action', time: 'time', shift: 'time',
  };

  /** Turn spreadsheet rows into a preview plan. Exposed for tests. */
  App.buildImportPlan = function (rows) {
    if (!rows.length) throw new Error('The file is empty.');
    let hi = rows.findIndex(r => r.some(c => /staff|name/i.test(String(c))) && r.some(c => /school/i.test(String(c))));
    if (hi < 0) throw new Error('Could not find the header row. It needs at least “School” and “Staff Name” columns.');
    const cols = {};
    rows[hi].forEach((c, i) => { const k = HEADER_MAP[String(c).toLowerCase().replace(/[^a-z]/g, '')]; if (k && cols[k] === undefined) cols[k] = i; });
    if (cols.name === undefined || cols.school === undefined) throw new Error('Missing a “School” or “Staff Name” column.');
    if (cols.date === undefined && cols.dow === undefined) throw new Error('Add a “Date” or “Day of Week” column.');
    const out = [];
    rows.slice(hi + 1).forEach((r, idx) => {
      const get = k => cols[k] === undefined ? '' : (r[cols[k]] === undefined ? '' : r[cols[k]]);
      const rawName = String(get('name')).trim();
      if (!rawName && !String(get('school')).trim()) return;
      if (/^(example|sample)/i.test(String(get('role'))) || /^\s*#/.test(rawName)) return; // instruction / example rows
      const row = { line: hi + idx + 2, name: rawName, errors: [], warnings: [] };
      const sch = S.SCHOOLS.find(s => s.toLowerCase() === String(get('school')).trim().toLowerCase().replace(/ school$/, ''));
      if (!sch) row.errors.push('School must be Inverness or Hoover'); else row.school = sch;
      const date = U.parseDate(get('date'));
      if (String(get('date')).trim() && !date) row.errors.push('Date not understood (use YYYY-MM-DD or MM/DD/YYYY)');
      const dow = U.parseDow(get('dow'));
      if (date) { row.date = date; row.dow = U.dowOf(date); if (dow !== null && dow !== row.dow) row.warnings.push('Day of week does not match the date; using the date'); }
      else if (dow !== null) row.dow = dow;
      else if (!row.errors.length) row.errors.push('Needs a Date or a Day of Week');
      let st = get('start'), en = get('end');
      if (!String(st).trim() && String(get('time')).includes('-')) { [st, en] = String(get('time')).split('-'); }
      const action = String(get('action')).trim().toLowerCase();
      row.type = /^(off|remove|out|cancel)/.test(action) ? 'off' : 'add';
      row.start = U.parseTime(st); row.end = U.parseTime(en);
      if (row.type === 'add') {
        if (String(st).trim() && !row.start) row.errors.push('Shift Start not understood');
        if (String(en).trim() && !row.end) row.errors.push('Shift End not understood');
        if (row.start && row.end && row.end <= row.start) {
          const fixed = U.parseTime(en, true);
          if (fixed && fixed > row.start) row.end = fixed; else row.errors.push('Shift End is before Shift Start');
        }
        if (!row.start) row.warnings.push('No start time');
      }
      if (row.type === 'off' && !row.date) row.errors.push('“Off” rows need a specific Date');
      row.role = String(get('role')).trim();
      if (!rawName) row.errors.push('Missing staff name');
      const s = rawName ? S.findStaffByName(rawName) : null;
      if (s) { row.staffId = s.id; row.name = s.name; if (s.archived) row.warnings.push(s.name + ' is archived and won\'t show on Today'); }
      else if (rawName) row.isNew = true;
      out.push(row);
    });
    const newNames = Array.from(new Set(out.filter(r => r.isNew && !r.errors.length).map(r => r.name)));
    return { rows: out, newNames };
  };

  function importView() {
    const p = SF.plan;
    let h = '<section class="card steps">' +
      '<div class="step"><span class="step-n">1</span><div><h3>Get the template</h3><p class="muted small">Columns: Date, Day of Week, School, Staff Name, Shift Start, Shift End, Role, Action. Leave <b>Date</b> blank for a weekly shift; fill it in for a one-day change (Action <b>Off</b> = not working that day).</p>' +
        '<div class="btn-row"><a class="btn ghost sm" href="schedule-template.xlsx" download>' + icon('file') + 'Template (.xlsx)</a><a class="btn ghost sm" href="schedule-template.csv" download>' + icon('file') + 'Template (.csv)</a><button class="btn ghost sm" data-action="sched-export">' + icon('download') + 'Current schedule (.csv)</button></div></div></div>' +
      '<div class="step"><span class="step-n">2</span><div><h3>Upload your file</h3><p class="muted small">CSV or Excel (.xlsx). Nothing changes until you review and apply.</p>' +
        '<label class="file-drop" id="file-drop">' + icon('upload') + '<span>' + (SF.fileName ? '<b>' + esc(SF.fileName) + '</b> · choose another' : 'Choose a .csv or .xlsx file') + '</span><input type="file" id="sched-file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-change="sched-file"></label></div></div>';
    if (p) {
      const ok = p.rows.filter(r => !r.errors.length && (!r.isNew || SF.createNew));
      const weekly = ok.filter(r => !r.date), dated = ok.filter(r => r.date);
      const bad = p.rows.filter(r => r.errors.length), skippedNew = p.rows.filter(r => !r.errors.length && r.isNew && !SF.createNew);
      const schools = Array.from(new Set(weekly.map(r => r.school)));
      h += '<div class="step"><span class="step-n">3</span><div class="grow"><h3>Review & apply</h3>' +
        '<div class="summary-chips"><span class="chip static"><b>' + weekly.length + '</b> weekly</span><span class="chip static"><b>' + dated.length + '</b> date changes</span>' + (bad.length ? '<span class="chip static err"><b>' + bad.length + '</b> with errors (skipped)</span>' : '') + (skippedNew.length ? '<span class="chip static warn"><b>' + skippedNew.length + '</b> unknown name' + (skippedNew.length === 1 ? '' : 's') + ' (skipped)</span>' : '') + '</div>' +
        (p.newNames.length ? '<div class="callout warn">' + icon('alert') + '<div><b>' + p.newNames.length + ' name' + (p.newNames.length > 1 ? 's don\'t' : ' doesn\'t') + ' match anyone on staff:</b> ' + p.newNames.map(esc).join(', ') + '. Check spelling (it must match the Staff tab), or <label class="inline-check"><input type="checkbox" data-change="imp-new"' + (SF.createNew ? ' checked' : '') + '> add them as new staff</label>.</div></div>' : '') +
        (weekly.length ? '<fieldset class="radio-set"><legend>Weekly rows</legend>' +
          '<label><input type="radio" name="imp-mode" value="replace" data-change="imp-mode"' + (SF.replace ? ' checked' : '') + '> <b>Replace</b> the weekly schedule for ' + schools.join(' & ') + '</label>' +
          '<label><input type="radio" name="imp-mode" value="add" data-change="imp-mode"' + (!SF.replace ? ' checked' : '') + '> <b>Add</b> these shifts to the existing weekly schedule</label>' +
          '<label class="field inline"><span>Effective from</span><input type="date" id="imp-eff" value="' + esc(SF.effective) + '" data-change="imp-eff"></label><p class="muted small">Past days keep the old schedule. Leave blank to apply to every date.</p></fieldset>' : '') +
        '<div class="table-wrap"><table class="preview"><thead><tr><th>Row</th><th>Status</th><th>When</th><th>School</th><th>Staff</th><th>Time</th><th>Role</th></tr></thead><tbody>' +
          p.rows.map(r => {
            const status = r.errors.length ? '<span class="st err">' + esc(r.errors.join('; ')) + '</span>' : r.isNew ? '<span class="st warn">' + (SF.createNew ? 'New staff' : 'Unknown name') + '</span>' : r.warnings.length ? '<span class="st warn">' + esc(r.warnings.join('; ')) + '</span>' : '<span class="st ok">' + icon('check') + 'OK</span>';
            return '<tr class="' + (r.errors.length ? 'row-err' : '') + '"><td>' + r.line + '</td><td>' + status + '</td><td>' + (r.date ? esc(U.fmtDateShort(r.date)) + (r.type === 'off' ? ' · <b>Off</b>' : '') : r.dow !== undefined ? 'Every ' + U.DOW_NAMES[r.dow] : '') + '</td><td>' + esc(r.school || '') + '</td><td>' + esc(r.name) + '</td><td>' + (r.type === 'off' ? '—' : esc(U.fmtRange(r.start, r.end))) + '</td><td>' + esc(r.role) + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
        '<div class="btn-row end"><button class="btn ghost" data-action="imp-cancel">Cancel</button><button class="btn primary" data-action="imp-apply"' + (ok.length ? '' : ' disabled') + '>Apply ' + ok.length + ' row' + (ok.length === 1 ? '' : 's') + '</button></div></div></div>';
    }
    return h + '</section>';
  }

  A['sched-file'] = async el => {
    const f = el.files && el.files[0]; if (!f) return;
    try {
      let rows;
      if (/\.xlsx$/i.test(f.name)) rows = (await global.XlsxReader.readXlsx(await f.arrayBuffer())).rows;
      else if (/\.xls$/i.test(f.name)) throw new Error('Old .xls files aren\'t supported. Save as .xlsx or .csv.');
      else rows = U.parseCSV(await f.text());
      SF.plan = App.buildImportPlan(rows); SF.fileName = f.name; SF.createNew = false; SF.replace = true;
      SF.effective = SF.effective || U.todayYmd();
      App.render();
    } catch (e) { console.warn(e); UI.toast(esc(e.message || 'Could not read that file.'), { type: 'error', ms: 6000 }); }
  };
  A['imp-new'] = el => { SF.createNew = el.checked; App.render(); };
  A['imp-mode'] = el => { SF.replace = el.value === 'replace'; App.render(); };
  A['imp-eff'] = el => { SF.effective = el.value; };
  A['imp-cancel'] = () => { SF.plan = null; SF.fileName = ''; App.render(); };
  A['imp-apply'] = async () => {
    const p = SF.plan;
    const ok = p.rows.filter(r => !r.errors.length && (!r.isNew || SF.createNew));
    const weekly = ok.filter(r => !r.date), dated = ok.filter(r => r.date);
    const schools = Array.from(new Set(weekly.map(r => r.school)));
    const newStaff = SF.createNew ? p.newNames.map(n => ({ name: n, schools: Array.from(new Set(p.rows.filter(r => r.name === n && r.school).map(r => r.school))) })) : [];
    const msg = (weekly.length ? (SF.replace ? 'Replace the weekly schedule for <b>' + schools.join(' & ') + '</b> with ' + weekly.length + ' shifts' + (SF.effective ? ' starting <b>' + esc(U.fmtDateLong(SF.effective)) + '</b>' : '') + '.' : 'Add ' + weekly.length + ' weekly shifts.') + '<br>' : '') +
      (dated.length ? 'Save ' + dated.length + ' date changes.<br>' : '') + (newStaff.length ? 'Add ' + newStaff.length + ' new staff: ' + newStaff.map(n => esc(n.name)).join(', ') + '.' : '');
    if (!await UI.confirmDlg({ title: 'Apply schedule?', message: msg, ok: 'Apply' })) return;
    const res = S.applyImport({ weekly, dated, replaceWeekly: SF.replace, effectiveFrom: SF.effective, newStaff });
    SF.plan = null; SF.fileName = ''; SF.tab = res.weekly ? 'weekly' : 'dates'; SF.asOf = SF.effective && SF.effective > U.todayYmd() ? SF.effective : '';
    App.render();
    UI.toast('Schedule updated: ' + res.weekly + ' weekly, ' + res.dated + ' date changes' + (res.newStaff ? ', ' + res.newStaff + ' new staff' : ''));
  };

  /* ==================================================================== */
  /* SETTINGS / MORE                                                       */
  /* ==================================================================== */
  App.views.settings = function (r) {
    if (r && r.id === 'checklists') return App.checklistEditor();
    if (r && r.id === 'users') return App.usersView();
    if (r && r.id === 'audit') return App.auditView();
    const st = S.settings();
    const raw = S.raw();
    const ms = S.listMilestones();
    const lb = st.lastBackupAt;
    const owner = App.can('editMilestones');
    const a = App.ctx.adapter, ss = a.status;
    let h = '<div class="page-head"><div><h1>More</h1><p class="muted">Level checklists, milestones, users, backup and settings.</p></div></div>';
    h += '<div class="settings-grid">';
    h += '<section class="card" id="levels-card"><header class="card-head"><h3>' + icon('check') + 'Level checklists</h3><a class="btn ' + (App.can('editTemplates') ? 'primary' : 'ghost') + ' sm" href="#/settings/checklists">' + icon(App.can('editTemplates') ? 'edit' : 'eye') + (App.can('editTemplates') ? 'Edit' : 'View') + '</a></header>' +
      '<p class="muted small">The Assistant Instructor Path. Each person works on the checklist for the level they\'re at. Assigning or promoting loads it into their list.</p>' +
      '<ol class="levels-ref">' + S.LEVELS.map((l, i) => { const t = S.template(i); return '<li>' + App.levelPill(i) + '<span class="muted small">' + (t ? t.items.length + ' groups · ' + t.items.reduce((x, y) => x + (y.details.length || 1), 0) + ' boxes' : 'Top level · no checklist') + '</span></li>'; }).join('') + '</ol></section>';

    h += '<section class="card" id="account-card"><header class="card-head"><h3>' + icon('user') + 'Your account</h3></header>' +
      '<p><b>' + esc(App.me.name) + '</b> · ' + esc(global.Auth.ROLE_LABEL[App.role]) + '</p><p class="muted small">' + esc(App.me.email) + ' · your name is stamped on every score, note and review you enter.</p>' +
      '<p class="muted small" id="acct-security">For security this screen locks after ' + esc(global.Auth.idleText(App.role) || '12 hours') + ' without activity — enter your password to unlock (your 2-step login stays on). <b>2-step login</b> is asked when you sign in fresh, not again while you stay signed in.</p>' +
      '<div class="btn-row"><button class="btn ghost sm" data-action="acct-password">' + icon('edit') + 'Change password</button><button class="btn ghost sm" data-action="acct-mfa">' + icon('check') + '2-step login</button><button class="btn ghost sm" data-action="acct-signout">' + icon('logout') + 'Sign out</button></div></section>';

    if (App.can('users')) h += '<section class="card" id="users-card"><header class="card-head"><h3>' + icon('users') + 'Users &amp; invites</h3><a class="btn primary sm" href="#/settings/users">' + icon('edit') + 'Manage</a></header>' +
      '<p class="muted small">Invite head instructors, administrators and staff, set their role, and link each staff login to their staff profile. Staff logins see only their own page; administrators only mark attendance and points.</p></section>';
    if (App.can('auditLog')) h += '<section class="card" id="audit-card"><header class="card-head"><h3>' + icon('list') + 'Audit log</h3><a class="btn ghost sm" href="#/settings/audit">' + icon('eye') + 'View</a></header>' +
      '<p class="muted small">Every change to points, attendance, schedule, staff, notes, roles and settings: who made it, when, and before → after. Only you can see it.</p></section>';

    if (App.isOwner()) {
      const es = App._emailStatus;
      if (!es && !App._esLoading) { App._esLoading = true; global.Auth.client.rpc('wct_email_status').then(r => { App._emailStatus = r.error ? { error: r.error.message } : r.data; App.render(); }).catch(() => {}).finally(() => { App._esLoading = false; }); }
      h += '<section class="card" id="email-card"><header class="card-head"><h3>' + icon('msg') + 'Staff email reminders</h3></header>' +
        '<p class="muted small">Opt-in only: each staff member turns reminders on in their own Your account page (shift day-before / 2 hours before, marked late, new feedback; the feedback email never includes the text). Sent from owner@example.com, at most 25 an hour.</p>' +
        (!es ? '<p class="muted small">Loading…</p>' : es.error ? '<p class="muted small">Status unavailable.</p>' :
          '<p class="backup-status ' + (es.sending_enabled ? 'ok' : 'warn') + '" id="email-switch">' + icon(es.sending_enabled ? 'check' : 'info') + 'Sending is <b>' + (es.sending_enabled ? 'ON' : 'OFF') + '</b> (master switch)</p>' +
          '<p class="muted small">' + Number(es.opted_in || 0) + ' staff opted in · ' + Number(es.queued || 0) + ' waiting · ' + Number(es.sent_last_hour || 0) + ' sent in the last hour (cap ' + Number(es.hourly_cap || 25) + ') · ' + Number(es.sent_last_7_days || 0) + ' in 7 days</p>' +
          (es.sending_enabled ? '' : '<p class="muted small">The master switch is turned on from the Supabase SQL editor (see DEPLOY.md, "Email reminders").</p>')) + '</section>';
    }
    h += '<section class="card" id="milestones"><header class="card-head"><h3>' + icon('award') + 'Milestones & rewards</h3>' + (owner ? '<button class="btn ghost sm" data-action="ms-add">' + icon('plus') + 'Add</button>' : '') + '</header>' +
      '<p class="muted small">When someone\'s all-time score reaches a threshold, they\'re flagged on Today and on their profile until you mark the perk as given.' + (owner ? ' <b>The rows below start as placeholders; set your own points and perks.</b>' : ' Only the owner can change these.') + '</p>' +
      (ms.length ? (owner ? '<div class="ms-table">' + ms.map(m => '<div class="ms-row"><label class="field"><span>Points</span><input type="number" step="0.5" inputmode="decimal" value="' + m.points + '" data-change="ms-edit" data-id="' + m.id + '" data-key="points" id="ms-p-' + m.id + '"></label>' +
        '<label class="field grow"><span>Perk</span><input value="' + esc(m.perk) + '" maxlength="80" data-change="ms-edit" data-id="' + m.id + '" data-key="perk" id="ms-k-' + m.id + '" placeholder="What do they earn?"></label>' +
        '<button class="icon-btn" data-action="ms-delete" data-id="' + m.id + '" aria-label="Delete milestone">' + icon('trash') + '</button></div>').join('') + '</div>'
        : '<table class="ref-table ms-ro"><tbody>' + ms.map(m => '<tr><td>' + esc(m.perk || 'Perk not set') + '</td><td>' + UI.ptsBadge(m.points) + '</td></tr>').join('') + '</tbody></table>')
        : '<p class="muted empty-inline">No milestones yet.</p>') + '</section>';

    h += '<section class="card" id="sync-card"><header class="card-head"><h3>' + icon('restore') + 'Cloud sync</h3>' + (ss.pending || ss.state === 'offline' ? '<button class="btn ghost sm" data-action="sync-retry">Retry now</button>' : '') + '</header>' +
      '<p class="muted small">Everything is saved to the World Class Staff database and shows up on every signed-in computer and phone. ' + (ss.realtime === 'on' ? 'Live updates are on.' : 'Other devices\' changes load when you come back to this tab.') + '</p>' +
      '<p class="backup-status ' + (ss.pending || ss.state === 'error' ? 'warn' : 'ok') + '">' + icon(ss.pending || ss.state === 'error' ? 'alert' : 'check') + (ss.pending ? ss.pending + ' change' + (ss.pending === 1 ? '' : 's') + ' waiting to upload' : 'All changes saved') + (ss.lastSync ? ' · last upload ' + esc(U.fmtDateTime(ss.lastSync)) : '') + '</p>' +
      (a.failures.length ? '<details class="sync-failures"><summary>' + a.failures.length + ' rejected change' + (a.failures.length === 1 ? '' : 's') + ' this session</summary><ul>' + a.failures.slice(-10).reverse().map(f => '<li>' + esc(U.fmtDateTime(f.at)) + ' · ' + esc(f.table) + ' · ' + esc(f.message) + '</li>').join('') + '</ul></details>' : '') + '</section>';

    if (!App.adm()) h += '<section class="card" id="backup-card"><header class="card-head"><h3>' + icon('download') + 'Backup</h3></header>' +
      '<p class="muted small">The cloud database is the main copy. A downloaded backup is extra insurance (and works with the original single-computer version).</p>' +
      '<p class="backup-status ' + (lb ? 'ok' : 'warn') + '">' + icon(lb ? 'check' : 'info') + (lb ? 'Last backup from this device ' + esc(U.fmtDateTime(lb)) : 'No backup downloaded on this device yet') + '</p>' +
      '<div class="btn-row"><button class="btn primary sm" data-action="backup-export">' + icon('download') + 'Download backup (.json)</button>' +
      '<button class="btn ghost sm" data-action="log-export">' + icon('download') + 'Score log (.csv)</button></div>' +
      '<p class="muted small">' + raw.staff.length + ' staff · ' + raw.scores.length + ' score entries · ' + raw.notes.length + ' notes · ' + raw.reviews.length + ' reviews · ' + raw.tasks.length + ' checklist items</p></section>';

    if (App.can('importBackup')) h += '<section class="card danger-zone" id="import-card"><header class="card-head"><h3>' + icon('upload') + 'Import a v1 backup</h3></header>' +
      '<p class="muted small">Move data from the original one-computer dashboard: there, open <b>More › Backup › Export backup</b>, then choose that file here. <b>It replaces the cloud data for everyone</b> (staff, schedule, scores, notes, reviews, checklists, templates, milestones). Logins and roles are not affected.</p>' +
      '<label class="btn ghost sm file-btn">' + icon('upload') + 'Choose v1 backup (.json)<input type="file" accept=".json,application/json" data-change="backup-import" id="backup-file"></label></section>';

    h += '<section class="card" id="point-values"><header class="card-head"><h3>' + icon('info') + 'Point values</h3></header>' +
      '<p class="muted small" id="points-rule"><b>0 is the baseline.</b> A score of 0 or above counts as promotion-eligible (together with the other requirements); anything above 0 is extra.</p><table class="ref-table"><tbody>' +
      ['showed', 'late', 'noshow_cover', 'noshow', 'missed_meeting', 'made_meeting', 'special_event', 'covered'].map(k => '<tr><td>' + esc(T[k].label) + (k === 'noshow_cover' ? ' <span class="muted small">(the person covering gets ' + esc(U.fmtPts(T.covered.pts)) + ')</span>' : '') + (k === 'covered' ? ' <span class="muted small">(automatic)</span>' : '') + '</td><td>' + UI.ptsBadge(T[k].pts) + '</td></tr>').join('') +
      '</tbody></table></section>';
    h += '</div>';
    h += '<p class="muted small center foot-note">World Class Staff Dashboard · cloud edition' + (App.ctx.mock ? ' · TEST MODE (mock database)' : '') + ' · data source: ' + esc((raw.meta && raw.meta.seedSource) || '') + '</p>';
    return h;
  };
  A['acct-password'] = () => global.Auth.changePassword();
  A['acct-mfa'] = () => global.Auth.mfaSettings();
  A['acct-signout'] = () => global.Auth.signOut();
  A['sync-retry'] = () => { App.ctx.adapter.retryNow(); UI.toast('Retrying…'); };
  A['ms-add'] = () => { if (!App.can('editMilestones')) return; const ms = S.listMilestones(); const top = ms.length ? ms[ms.length - 1].points : 0; const m = S.addMilestone({ points: top + 5, perk: '' }); App.afterRender = main => { const i = main.querySelector('#ms-k-' + m.id); if (i) i.focus(); }; App.render(); };
  A['ms-edit'] = el => { if (!App.can('editMilestones')) return; S.updateMilestone(el.dataset.id, { [el.dataset.key]: el.dataset.key === 'points' ? el.value : el.value.trim() }); UI.toast('Milestone saved'); };
  A['ms-delete'] = async el => { if (!App.can('editMilestones')) return; if (await UI.confirmDlg({ title: 'Delete milestone?', message: 'Anyone flagged for it will no longer be flagged.', ok: 'Delete', danger: true })) S.deleteMilestone(el.dataset.id); };
  A['backup-export'] = () => {
    S.setSetting('lastBackupAt', new Date().toISOString());
    U.download('wct-staff-backup-' + U.todayYmd() + '.json', S.exportJSON(), 'application/json');
    UI.toast('Backup downloaded');
  };
  A['backup-import'] = async el => {
    const f = el.files && el.files[0]; if (!f) return;
    if (!App.can('importBackup')) { el.value = ''; return; }
    try {
      const text = await f.text();
      const parsed = JSON.parse(text); const d = parsed.data || parsed;
      if (!d || !Array.isArray(d.staff) || !d.version) throw new Error('That file is not a World Class Staff backup.');
      const ok = await UI.confirmDlg({ title: 'Replace the cloud data with this backup?', danger: true, ok: 'Replace cloud data', requireText: 'REPLACE',
        message: '<b>' + esc(f.name) + '</b>' + (parsed.exportedAt ? ' from ' + esc(U.fmtDateTime(parsed.exportedAt)) : '') + ': ' + d.staff.length + ' staff, ' + (d.scores || []).length + ' score entries, ' + (d.notes || []).length + ' notes, ' + (d.tasks || []).length + ' checklist items.<br><br>' +
          'Everything currently in the cloud is replaced <b>for every device</b>. Download a backup of the current cloud data first if you might need it. Type REPLACE to continue.' });
      if (!ok) { el.value = ''; return; }
      const r = S.importJSON(text);
      S.settings().enteredBy = App.me.name;
      const n = App.ctx.adapter.outbox.size;
      UI.toast('Backup loaded: ' + r.staff + ' staff, ' + r.scores + ' entries. Uploading ' + n + ' change' + (n === 1 ? '' : 's') + '…', { ms: 6000 });
    } catch (e) { UI.toast(esc(e.message || 'Could not read that backup.'), { type: 'error', ms: 6000 }); }
    el.value = '';
  };


  /* ==================================================================== */
  /* LEVEL CHECKLIST TEMPLATES (Settings › Level checklists)               */
  /* ==================================================================== */
  App.tplSheet = 0;
  App.checklistEditor = function () {
    const LV = global.WCTLevels;
    const n = S.CHECKLIST_LEVELS;
    if (App.tplSheet >= n) App.tplSheet = 0;
    const sheet = App.tplSheet, tpl = S.template(sheet);
    const edit = App.can('editTemplates');
    const boxes = t => t.items.reduce((a, x) => a + (x.details.length || 1), 0);
    let h = '<a class="back-link" href="#/settings">' + icon('chevL') + 'More</a>';
    h += '<div class="page-head"><div><h1>Level checklists</h1><p class="muted">the owner\'s Assistant Instructor Path sheets. Each heading is a group and each line under it is its own checkbox.</p></div></div>';
    h += '<div class="tpl-tabs" role="tablist" aria-label="Level">' + Array.from({ length: n }, (_, i) => { const t = S.template(i); return '<button class="tpl-tab' + (i === sheet ? ' on' : '') + '" role="tab" id="tpl-tab-' + i + '" aria-selected="' + (i === sheet) + '" data-action="tpl-tab" data-sheet="' + i + '"><span class="tt-num">0' + (i + 1) + '</span><span class="tt-name">' + esc(S.LEVELS[i]) + '</span><span class="tt-count">' + t.items.length + ' groups · ' + boxes(t) + ' boxes</span></button>'; }).join('') +
      '<div class="tpl-tab top" aria-disabled="true"><span class="tt-num">0' + S.LEVELS.length + '</span><span class="tt-name">' + esc(S.LEVELS[S.LEVELS.length - 1]) + '</span><span class="tt-count">Top level · no checklist</span></div></div>';
    const users = S.staffOnSheet(sheet);
    h += '<section class="card tpl-card" role="tabpanel" aria-labelledby="tpl-tab-' + sheet + '"><header class="card-head"><h3>' + icon('check') + esc(S.LEVELS[sheet]) + '</h3>' +
      (edit ? '<div class="btn-row"><button class="btn ghost sm" data-action="tpl-reset" data-sheet="' + sheet + '">' + icon('restore') + 'Restore sheet</button><button class="btn primary sm" data-action="tpl-add" data-sheet="' + sheet + '">' + icon('plus') + 'Add group</button></div>' : '<span class="tiny-tag ro-tag">View only · the owner edits templates</span>') + '</header>' +
      '<div class="tpl-info"><p><b>Who works on it:</b> staff at ' + App.levelPill(sheet) + ' (' + users + ' now). Finishing it, plus the age and time rules, earns <b>' + esc(S.LEVELS[sheet + 1]) + '</b>.</p>' +
      (tpl.overview ? '<p><b>Sheet overview:</b> ' + esc(tpl.overview) + '</p>' : '') + '</div>';
    if (tpl.items.length) {
      h += '<ol class="tpl-list">' + tpl.items.map((it, i) => '<li class="tpl-item" data-key="ti-' + it.id + '"><span class="tpl-num">' + (i + 1) + '</span><div class="tpl-body"><b>' + esc(it.title) + '</b>' +
        (it.details.length ? '<ul class="tpl-lines">' + it.details.map(d => '<li>' + esc(d) + '</li>').join('') + '</ul>' : '<span class="muted small">Single checkbox</span>') + '</div>' +
        (edit ? '<div class="tpl-tools"><button class="icon-btn sm" id="tpl-up-' + it.id + '" data-action="tpl-move" data-dir="-1" data-sheet="' + sheet + '" data-id="' + it.id + '" aria-label="Move ' + esc(it.title) + ' up"' + (i === 0 ? ' disabled' : '') + '>' + icon('up') + '</button>' +
        '<button class="icon-btn sm" id="tpl-down-' + it.id + '" data-action="tpl-move" data-dir="1" data-sheet="' + sheet + '" data-id="' + it.id + '" aria-label="Move ' + esc(it.title) + ' down"' + (i === tpl.items.length - 1 ? ' disabled' : '') + '>' + icon('up', 'flip') + '</button>' +
        '<button class="icon-btn sm" data-action="tpl-edit" data-sheet="' + sheet + '" data-id="' + it.id + '" aria-label="Edit ' + esc(it.title) + '">' + icon('edit') + '</button>' +
        '<button class="icon-btn sm" data-action="tpl-delete" data-sheet="' + sheet + '" data-id="' + it.id + '" aria-label="Remove ' + esc(it.title) + '">' + icon('trash') + '</button></div>' : '') + '</li>').join('') + '</ol>';
    } else h += UI.empty('check', 'No groups yet', 'Add the first group, or restore the original sheet.');
    if (tpl.note) h += '<p class="muted small sheet-note">' + esc(tpl.note) + '</p>';
    h += '<p class="muted small tpl-foot">' + icon('info') + 'Changes apply the next time someone is assigned or promoted to this level. People already on it keep their own copy and check marks; their profile offers an “Add them” button for new groups.</p></section>';
    h += '<p class="muted small center foot-note">Level requirements (age, time, main goal, benefit) come from the path overview and show on each profile under “Next level requirements”.</p>';
    return h;
  };
  A['tpl-tab'] = el => { App.tplSheet = +el.dataset.sheet; App.afterRender = m => { const b = m.querySelector('#tpl-tab-' + App.tplSheet); if (b) b.focus(); }; App.render(); };
  A['tpl-add'] = el => {
    if (!App.can('editTemplates')) return;
    const sheet = +el.dataset.sheet;
    App.itemForm({ title: 'Add group to ' + esc(S.LEVELS[sheet]), item: { title: '', details: [] },
      save: d => { const it = S.addTemplateItem(sheet, d); App.flash = 'ti-' + it.id; UI.toast('Group added'); } });
  };
  A['tpl-edit'] = el => {
    if (!App.can('editTemplates')) return;
    const sheet = +el.dataset.sheet; const it = S.template(sheet).items.find(x => x.id === el.dataset.id);
    App.itemForm({ title: 'Edit group', item: it, save: d => { S.updateTemplateItem(sheet, it.id, d); App.flash = 'ti-' + it.id; UI.toast('Saved'); } });
  };
  A['tpl-delete'] = async el => {
    if (!App.can('editTemplates')) return;
    const sheet = +el.dataset.sheet; const it = S.template(sheet).items.find(x => x.id === el.dataset.id);
    if (!await UI.confirmDlg({ title: 'Remove “' + esc(it.title) + '”?', message: 'It\'s removed from the ' + esc(S.LEVELS[sheet]) + ' template. People who already have it keep their copy.', ok: 'Remove', danger: true })) return;
    const r = S.deleteTemplateItem(sheet, it.id);
    UI.toast('Group removed', { action: 'Undo', onAction: () => S.restoreTemplateItem(sheet, r.item, r.index) });
  };
  A['tpl-move'] = el => {
    if (!App.can('editTemplates')) return;
    const sheet = +el.dataset.sheet, id = el.dataset.id, dir = +el.dataset.dir;
    App.flash = 'ti-' + id;
    App.afterRender = m => { const b = m.querySelector('#tpl-' + (dir < 0 ? 'up' : 'down') + '-' + id); const alt = m.querySelector('#tpl-' + (dir < 0 ? 'down' : 'up') + '-' + id); (b && !b.disabled ? b : alt).focus(); };
    if (!S.moveTemplateItem(sheet, id, dir)) { App.afterRender = null; App.flash = null; }
  };
  A['tpl-reset'] = async el => {
    if (!App.can('editTemplates')) return;
    const sheet = +el.dataset.sheet;
    if (!await UI.confirmDlg({ title: 'Restore the original sheet?', danger: true, ok: 'Restore', message: 'The ' + esc(S.LEVELS[sheet]) + ' template goes back to the owner\'s sheet exactly as transcribed. Your edits to this template are lost. People\'s own checklists don\'t change.' })) return;
    S.resetTemplate(sheet); UI.toast('Sheet restored');
  };

  /* ==================================================================== */
  /* STAFF HOME (#/me): what a staff login sees. Read-only, own data only  */
  /* (RLS means the browser never even receives other people's rows).      */
  /* ==================================================================== */
  /* ---------- "My path to next level" (staff, read-only) ---------- */
  App.pathCard = function (s) {
    const LV = global.WCTLevels, today = U.todayYmd(), NS = 'Not set';
    let h = '<section class="card" id="my-path"><header class="card-head"><h3>' + icon('up') + 'My path to next level</h3>';
    if (s.level === null || s.level === undefined) return h + '</header><p class="muted">Your level isn\'t set yet. Your head instructor will assign it soon.</p></section>';
    if (s.level + 1 >= S.LEVELS.length) return h + '</header><p><b>You\'re at the top of the Assistant Instructor Path.</b></p></section>';
    const next = s.level + 1, R = LV.REACH[next] || {};
    const perks = (App.ctx.adapter && App.ctx.adapter.appSettings && App.ctx.adapter.appSettings.level_perks) || null;
    const perk = (perks && perks[next]) || R.benefit || '';
    const pts = S.total(s.id), prog = S.progress(s.id);
    const row = (label, value, ok) => '<li class="path-row"><span class="path-l">' + esc(label) + '</span><span class="path-v' + (ok === true ? ' ok' : ok === false ? ' warn' : '') + '">' + value + '</span></li>';
    let time;
    if (!s.levelSince) time = row('Time at ' + S.LEVELS[s.level], NS, null);
    else {
      const span = U.monthsBetween(s.levelSince, today);
      const met = !R.minMonths || today >= U.addMonths(s.levelSince, R.minMonths);
      time = row('Time at ' + S.LEVELS[s.level], esc(App.fmtSpan(span)) + ' <span class="muted small">since ' + esc(App.fmtDateY(s.levelSince)) + (R.minMonths ? ' · minimum ' + R.minMonths + ' months' : ' · no minimum') + '</span>', met);
    }
    h += '<span class="muted">Next: ' + esc(S.LEVELS[next]) + '</span></header><ul class="path-list">' +
      row('All-time score', '<b>' + esc(U.fmtPts(pts)) + '</b> <span class="muted small">' + (pts >= 0 ? '0 or above meets the points rule (0 is the baseline)' : 'below the 0 baseline; 0 or above is needed') + '</span>', pts >= 0) +
      row('Checklist for ' + S.LEVELS[next], prog.total ? '<b>' + prog.pct + '%</b> <span class="muted small">' + prog.done + ' of ' + prog.total + ' boxes</span>' : NS, prog.total ? prog.done === prog.total : null) +
      time +
      row('Age rule', esc(R.age || NS), null) +
      row('Perk at ' + S.LEVELS[next], perk ? '<b>' + esc(perk) + '</b>' : NS, null) +
      '</ul><p class="muted small">Read-only. Promotions also need your head instructor\'s OK.</p></section>';
    return h;
  };

  /* ---------- reminder emails: strictly opt-in, the person turns them on themselves ---------- */
  App.remindersCard = function (au) {
    const p = (App.ctx && App.ctx.profile) || {};
    const on = !!p.email_reminders;
    return '<section class="card" id="me-reminders"><header class="card-head"><h3>' + icon('msg') + 'Email reminders</h3></header>' +
      '<label class="switch-row"><input type="checkbox" id="rem-toggle" data-change="acct-reminders"' + (on ? ' checked' : '') + '><span><b>' + (on ? 'On' : 'Off') + '</b> · email me the day before and 2 hours before my shifts, when I\'m marked late, and when I get new feedback</span></label>' +
      '<p class="muted small">Emails only (never texts), sent to <b>' + esc((au && au.email) || p.email || '') + '</b>. Off unless you turn it on. Every email has a one-click unsubscribe link.</p></section>';
  };
  App.actions['acct-reminders'] = async el => {
    const want = !!el.checked;
    const r = await global.Auth.client.from('profiles').update({ email_reminders: want }).eq('id', App.me.id).select('email_reminders');
    if (r.error || !r.data || !r.data.length) { el.checked = !want; UI.toast('Couldn\'t save that. ' + esc((r.error && r.error.message) || 'Try again.'), { type: 'error' }); return; }
    App.ctx.profile.email_reminders = !!r.data[0].email_reminders;
    UI.toast(want ? 'Email reminders on' : 'Email reminders off');
    App.render();
  };

  App.views.me = function () {
    const s = S.getStaff(App.me.staffId);
    if (!s) return UI.empty('user', 'Your profile isn\'t available', 'Your login isn\'t linked to a staff profile yet. Ask Owner.');
    const month = App.thisMonth();
    const total = S.total(s.id), mtot = S.total(s.id, month), st = S.streak(s.id), ms = S.milestoneStatus(s.id);
    const feedback = S.listNotes({ staffId: s.id, kind: 'feedback' });
    const scores = S.listScores({ staffId: s.id }).sort((a, b) => b.date.localeCompare(a.date) || b.ts.localeCompare(a.ts));
    const today = U.todayYmd();
    const week = []; for (let i = 0; i < 7; i++) { const d = U.addDays(today, i); S.scheduleFor(d).filter(x => x.staffId === s.id).forEach(x => week.push({ d, x })); }
    const lb = App.ctx.adapter.leaderboard[month];
    if (!lb && !App._lbLoading) { App._lbLoading = true; App.ctx.adapter.fetchLeaderboard(month).then(() => App.render()).catch(() => {}).finally(() => { App._lbLoading = false; }); }
    const lbRows = school => (lb || []).filter(r => r.school === school).map(r => ({ staff: { id: r.staff_id, name: r.name }, pts: Number(r.points) }));

    let h = '<div class="pv-wrap" id="me-page">';
    h += '<section class="pv-hello card"><span class="avatar xl">' + esc(App.initials(s.name)) + '</span><div><p class="muted small">Welcome back</p><h1>' + esc(s.name) + '</h1><div class="tags">' + App.levelPill(s.level) + s.schools.map(UI.schoolTag).join('') + '</div></div></section>';
    h += App.statTiles(s.id, { total, mtot, st, ms, month });
    if (ms.pending.length) h += '<section class="card perks-card"><header class="card-head"><h3>' + icon('award') + 'You reached a milestone!</h3></header>' + ms.pending.map(m => '<div class="perk-row"><span class="perk-what"><b>' + m.points + ' pts</b> · ' + esc(m.perk || 'Perk coming soon') + '</span></div>').join('') + '</section>';
    h += '<div class="profile-grid"><div class="col">';
    h += App.pathCard(s);
    h += App.nextLevelCard(s, true);
    h += App.checklistCard(s, true);
    h += App.reviewsCard(s, S.listReviews(s.id), false);
    h += '<section class="card"><header class="card-head"><h3>' + icon('msg') + 'Feedback</h3></header>' + (feedback.length ? feedback.slice(0, 10).map(n => App.noteItem(n, false, true)).join('') : '<p class="muted empty-inline">No feedback yet.</p>') + '</section>';
    h += '</div><div class="col">';
    h += lb ? App.leaderboardCard(month, lbRows, true) : '<section class="card leaderboard"><header class="card-head"><h3>' + icon('trophy') + 'Leaderboard</h3></header><p class="muted empty-inline">' + (App._lbLoading ? 'Loading…' : 'Leaderboard unavailable offline.') + '</p></section>';
    h += '<section class="card"><header class="card-head"><h3>' + icon('calendar') + 'Your next 7 days</h3></header>' + (week.length ? '<ul class="mini-sched">' + week.map(w => '<li><b>' + esc(U.fmtDateShort(w.d)) + '</b>' + UI.schoolTag(w.x.school) + '<span>' + esc(U.fmtRange(w.x.start, w.x.end)) + '</span></li>').join('') + '</ul>' : '<p class="muted empty-inline">No shifts in the next 7 days.</p>') + '</section>';
    h += '<section class="card" id="me-points"><header class="card-head"><h3>' + icon('list') + 'Your points</h3></header>' + (scores.length ? '<ul class="log-list compact">' + scores.slice(0, 30).map(sc => App.logItem(sc, { hideName: true, readOnly: true })).join('') + '</ul>' : '<p class="muted empty-inline">No points yet.</p>') + '</section>';
    const au = global.Auth && global.Auth.session ? global.Auth.session.user : null;
    if (au) h += '<section class="card" id="me-account"><header class="card-head"><h3>' + icon('user') + 'Your account</h3></header><p class="muted small">Signed in as <b>' + esc(au.email || '') + '</b></p>' +
      '<div class="btn-row"><button class="btn ghost sm" data-action="acct-password">' + icon('edit') + 'Change password</button><button class="btn ghost sm" data-action="acct-signout">' + icon('logout') + 'Sign out</button></div></section>';
    h += App.remindersCard(au);
    h += '</div></div><p class="muted small center foot-note">Read-only. Questions about your points or checklist? Ask your head instructor.</p></div>';
    return h;
  };
})(window);
