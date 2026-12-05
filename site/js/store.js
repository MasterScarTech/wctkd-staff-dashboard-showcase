/*
 * DATA LAYER. The UI only talks to `Store`. Store keeps the state in memory (the cache) and hands
 * every change to a persistence adapter with two methods, load() and save(state, change).
 * Cloud version: the adapter is CloudAdapter (js/cloud.js), which diffs the state into Supabase rows,
 * writes them through (queued + retried while offline) and pushes remote changes back in with
 * Store.replaceState(). LocalStorageAdapter is kept for tests and offline tooling.
 */
(function (global) {
  'use strict';
  const U = global.U;

  const SCHOOLS = ['Inverness', 'Hoover'];

  const LV = global.WCTLevels;
  const LEVELS = LV.LEVELS;

  // kind: 'attendance' = one per person per school per day (re-marking replaces it).
  const SCORE_TYPES = {
    // Point values (the owner, Oct 12 2026, 6:42 PM CT). Each score entry SAVES its points when it is entered, so
    // changing a value here only affects new entries; past entries keep the value they were entered with.
    // Before Oct 12: Late -1, No show with cover -2, No show without cover -3 (the others are unchanged).
    showed:         { label: 'Showed (on time)',          short: 'Showed',        pts: 0,    kind: 'attendance' },
    late:           { label: 'Late',                      short: 'Late',          pts: -0.5, kind: 'attendance' },
    noshow_cover:   { label: 'No-show but got cover',     short: 'No-show + cover', pts: -1, kind: 'attendance' },
    noshow:         { label: 'No-show, no cover',         short: 'No-show',       pts: -2,   kind: 'attendance' },
    missed_meeting: { label: 'Missed staff meeting',      short: 'Missed meeting', pts: -1,  kind: 'extra' },
    made_meeting:   { label: 'Attended staff meeting',    short: 'Made meeting',  pts: 0.5,  kind: 'extra' },
    special_event:  { label: 'Special event',             short: 'Special event', pts: 1,    kind: 'extra' },
    covered:        { label: 'Covering a shift',          short: 'Covered',       pts: 1,    kind: 'auto' },
    adjust:         { label: 'Other (custom points)',     short: 'Other',         pts: null, kind: 'extra' },
  };

  const STORAGE_KEY = 'wct-staff-dashboard:v1';

  class LocalStorageAdapter {
    constructor(key) { this.key = key || STORAGE_KEY; }
    load() {
      try { const raw = localStorage.getItem(this.key); return raw ? JSON.parse(raw) : null; }
      catch (e) { console.error('Could not read saved data', e); return null; }
    }
    save(state /*, change */) {
      localStorage.setItem(this.key, JSON.stringify(state));
    }
    clear() { localStorage.removeItem(this.key); }
  }

  let state = null;
  let adapter = null;
  const listeners = new Set();

  let batchDepth = 0, batchPending = null;
  function emit(op, payload) {
    if (batchDepth) { batchPending = { op, payload }; return; }
    try { adapter.save(state, { op, payload }); }
    catch (e) { console.error(e); listeners.forEach(fn => fn({ op: 'save-error', error: e })); }
    listeners.forEach(fn => fn({ op, payload }));
  }

  function normalize(s) {
    const seed = global.WCTSeed.buildSeed();
    const out = Object.assign({}, seed, s);
    ['staff', 'shifts', 'overrides', 'scores', 'deletedScores', 'notes', 'tasks', 'reviews', 'milestones', 'milestoneAwards'].forEach(k => { if (!Array.isArray(out[k])) out[k] = []; });
    out.settings = Object.assign({}, seed.settings, s.settings || {});
    if (!s.milestones) out.milestones = seed.milestones;
    out.meta = Object.assign({}, s.meta || {});
    // Level checklist templates: keep saved edits, fill any missing sheet from the defaults.
    const defs = global.WCTLevels.defaultTemplates();
    const saved = Array.isArray(s.levelTemplates) ? s.levelTemplates : [];
    out.levelTemplates = defs.map((d, i) => {
      const t = saved[i];
      if (!t || !Array.isArray(t.items)) return d;
      return { level: i, overview: t.overview !== undefined ? t.overview : d.overview, note: t.note !== undefined ? t.note : d.note,
        items: t.items.map(x => ({ id: x.id || U.uid('ti'), title: String(x.title || ''), details: Array.isArray(x.details) ? x.details.map(String) : [] })) };
    });
    out.tasks.forEach(t => {
      if (!Array.isArray(t.details)) t.details = [];
      if (!Array.isArray(t.subDone)) t.subDone = t.details.map(() => !!t.done);
      if (!t.source) t.source = 'custom';
    });
    out.staff.forEach(st => {
      if (st.birthDate === undefined) st.birthDate = '';
      if (st.lastDay === undefined) st.lastDay = '';
      if (!Array.isArray(st.levelHistory)) st.levelHistory = [];
      // Cloud rows need ids. Older backups have none: derive a stable one so re-imports don't duplicate.
      st.levelHistory.forEach((h, i) => { if (!h.id) h.id = 'lh_' + st.id + '_' + i + '_' + String(h.ts || h.date || '').replace(/[^0-9]/g, ''); });
    });
    return out;
  }

  const sortName = n => { const w = String(n).replace(/\./g, ' ').trim().split(/\s+/); return (w.length > 1 ? w[w.length - 1] + ' ' + w.slice(0, -1).join(' ') : w[0] || '').toLowerCase(); };
  const byId = (arr, id) => arr.find(x => x.id === id);

  const Store = {
    SCHOOLS, LEVELS, SCORE_TYPES, CHECKLIST_LEVELS: LV.CHECKLIST_LEVELS,

    init(a) {
      adapter = a || new LocalStorageAdapter();
      const loaded = adapter.load();
      if (loaded && loaded.version) state = normalize(loaded);
      else { state = global.WCTSeed.buildSeed(); adapter.save(state, { op: 'seed' }); }
      return this;
    },
    /** Run several mutations and save/notify once. */
    batch(fn) {
      batchDepth++;
      try { return fn(); }
      finally { batchDepth--; if (!batchDepth && batchPending) { const p = batchPending; batchPending = null; emit(p.op, p.payload); } }
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Swap in state that came from the server (realtime / refetch). Notifies the UI, never saves. */
    replaceState(s, why) {
      state = normalize(s);
      listeners.forEach(fn => fn({ op: 'remote', payload: { why: why || 'remote' } }));
    },
    normalize(s) { return normalize(s); },
    raw() { return state; },

    /* ---------- settings ---------- */
    settings() { return state.settings; },
    setSetting(key, value) { state.settings[key] = value; emit('setting', { key, value }); },
    setEnteredBy(name) {
      name = String(name || '').trim();
      state.settings.enteredBy = name;
      if (name) {
        const h = state.settings.enteredByHistory.filter(n => n.toLowerCase() !== name.toLowerCase());
        h.unshift(name); state.settings.enteredByHistory = h.slice(0, 12);
      }
      emit('setting', { key: 'enteredBy', value: name });
    },

    /* ---------- staff ---------- */
    listStaff(opts) {
      opts = opts || {};
      return state.staff.filter(s => opts.includeArchived || !s.archived)
        .slice().sort((a, b) => sortName(a.name).localeCompare(sortName(b.name)));
    },
    getStaff(id) { return byId(state.staff, id); },
    findStaffByName(name) {
      const n = U.normName(name);
      return state.staff.find(s => U.normName(s.name) === n) || null;
    },
    addStaff(data) {
      const s = {
        id: U.uid('st'), name: String(data.name || '').trim(), schools: (data.schools || []).slice(),
        level: data.level === '' || data.level === undefined ? null : data.level, levelSince: data.levelSince || '',
        levelHistory: [], birthDate: data.birthDate || '', under16: null, phone: data.phone || '', email: data.email || '',
        notes: data.notes || '', archived: false, archivedAt: null, createdAt: new Date().toISOString(),
      };
      if (!s.name) throw new Error('Name is required.');
      state.staff.push(s);
      if (s.level !== null) {
        const lv = s.level; s.level = null;
        this._applyLevel(s, lv, { date: s.levelSince || U.todayYmd(), by: data.by || '' });
      }
      emit('staff.add', s); return s;
    },
    updateStaff(id, patch) {
      const s = byId(state.staff, id); if (!s) return null;
      const { by, level, levelSince, ...rest } = patch;
      let change = null;
      if (level !== undefined && level !== s.level) change = this._applyLevel(s, level, { date: levelSince || U.todayYmd(), by: by || '' });
      else if (levelSince !== undefined) rest.levelSince = levelSince;
      Object.assign(s, rest); emit('staff.update', { id, patch: rest, level: change ? s.level : undefined }); return s;
    },

    /* ---------- levels & checklists ---------- */
    /** Sheet (level index) this person works on: the sheet for their current level; null = no checklist. */
    checklistSheet(staffId) {
      const s = byId(state.staff, staffId); if (!s) return null;
      return LV.sheetForLevel(s.level);
    },
    /**
     * Set a person's level. Records level history and levelSince, then loads the checklist template
     * for the new level (see _applyLevel). Returns an undo token for undoLevel().
     */
    setLevel(id, level, opts) {
      const s = byId(state.staff, id); if (!s) return null;
      level = level === '' || level === null || level === undefined ? null : +level;
      if (level === s.level) return null;
      const token = this._applyLevel(s, level, opts || {});
      emit('staff.level', { id, level }); return token;
    },
    promote(id, by) {
      const s = byId(state.staff, id); if (!s) return null;
      const next = s.level === null ? 0 : s.level + 1;
      if (next >= LEVELS.length) return null;
      const token = this._applyLevel(s, next, { by });
      emit('staff.promote', { id, level: next }); return token;
    },
    /**
     * Core of every level change (assign, promote, edit form):
     *  1. Template items from any other sheet leave the active list and are filed under "earlier levels"
     *     (kept with their check marks, never deleted).
     *  2. On a promotion (moving UP), custom items that are checked off are filed away too, because they
     *     were earned at the old level. Unchecked custom items always stay on the list.
     *  3. The new sheet's template items are added, skipping any item already on the list (same template
     *     item, or same title). If this person had the sheet before (e.g. a level was corrected back),
     *     their old items are restored with their check marks instead of creating new copies.
     */
    _applyLevel(s, level, opts) {
      const now = new Date().toISOString();
      const token = { staffId: s.id, prevLevel: s.level, prevSince: s.levelSince, historyLen: s.levelHistory.length, added: [], archived: [], restored: [] };
      const up = level !== null && (s.level === null || level > s.level);
      const date = opts.date || U.todayYmd();
      s.levelHistory.push({ id: U.uid('lh'), level, date, by: opts.by || '', ts: now, from: s.level });
      s.level = level; s.levelSince = level === null ? '' : date;
      const sheet = LV.sheetForLevel(level);
      state.tasks.forEach(t => {
        if (t.staffId !== s.id || t.archivedAt) return;
        const file = t.source === 'template' ? t.sheet !== sheet : (up && t.done);
        if (file) { t.archivedAt = now; t.archivedLevel = token.prevLevel; token.archived.push(t.id); }
      });
      if (sheet !== null) {
        const r = this._loadSheet(s.id, sheet);
        token.added = r.added; token.restored = r.restored;
      }
      return token;
    },
    _loadSheet(staffId, sheet) {
      const tpl = state.levelTemplates[sheet]; const added = [], restored = [];
      if (!tpl) return { added, restored };
      const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const mine = () => state.tasks.filter(t => t.staffId === staffId);
      let order = Math.max(0, ...mine().filter(t => !t.archivedAt).map(t => t.order || 0));
      tpl.items.forEach(item => {
        const active = mine().filter(t => !t.archivedAt);
        if (active.some(t => (t.source === 'template' && t.sheet === sheet && t.templateItemId === item.id) || norm(t.text) === norm(item.title))) return;
        const old = mine().filter(t => t.archivedAt && t.source === 'template' && t.sheet === sheet && t.templateItemId === item.id)
          .sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)))[0];
        if (old) { old.archivedAt = null; delete old.archivedLevel; restored.push(old.id); return; }
        const t = { id: U.uid('tk'), staffId, text: item.title, details: item.details.slice(), subDone: item.details.map(() => false),
          done: false, doneDate: '', order: ++order, archivedAt: null, createdAt: new Date().toISOString(),
          source: 'template', sheet, templateItemId: item.id };
        state.tasks.push(t); added.push(t.id);
      });
      // Template order first, then anything else (custom items) after, keeping their relative order.
      const pos = new Map(tpl.items.map((x, i) => [x.id, i]));
      const act = mine().filter(t => !t.archivedAt).sort((a, b) => {
        const pa = a.source === 'template' && a.sheet === sheet && pos.has(a.templateItemId) ? pos.get(a.templateItemId) : 1e6;
        const pb = b.source === 'template' && b.sheet === sheet && pos.has(b.templateItemId) ? pos.get(b.templateItemId) : 1e6;
        return pa - pb || (a.order || 0) - (b.order || 0);
      });
      act.forEach((t, i) => { t.order = i + 1; });
      return { added, restored };
    },
    /** Add any items from the person's current template that aren't on their list yet (after template edits). */
    syncChecklist(staffId) {
      const sheet = this.checklistSheet(staffId); if (sheet === null) return { added: [], restored: [] };
      const r = this._loadSheet(staffId, sheet);
      emit('task.sync', { staffId, added: r.added.length }); return r;
    },
    /** Revert a level change made by setLevel/promote. */
    undoLevel(token) {
      if (!token) return;
      const s = byId(state.staff, token.staffId); if (!s) return;
      s.level = token.prevLevel; s.levelSince = token.prevSince; s.levelHistory.length = token.historyLen;
      const added = new Set(token.added);
      state.tasks = state.tasks.filter(t => !added.has(t.id));
      state.tasks.forEach(t => {
        if (token.archived.includes(t.id)) { t.archivedAt = null; delete t.archivedLevel; }
        if (token.restored.includes(t.id)) t.archivedAt = t.archivedAt || new Date().toISOString();
      });
      emit('staff.level.undo', { id: s.id });
    },

    /* ---------- level checklist templates (Settings) ---------- */
    templates() { return state.levelTemplates; },
    template(sheet) { return state.levelTemplates[sheet] || null; },
    _cleanItem(d) {
      const details = (Array.isArray(d.details) ? d.details : String(d.details || '').split(/\r?\n/)).map(x => String(x).trim()).filter(Boolean);
      return { title: String(d.title || '').trim(), details };
    },
    addTemplateItem(sheet, d) {
      const c = this._cleanItem(d); if (!c.title) throw new Error('Give the item a title.');
      const item = { id: U.uid('ti'), title: c.title, details: c.details };
      state.levelTemplates[sheet].items.push(item); emit('template.add', { sheet, item }); return item;
    },
    updateTemplateItem(sheet, itemId, d) {
      const item = state.levelTemplates[sheet].items.find(x => x.id === itemId); if (!item) return null;
      const c = this._cleanItem(d); if (!c.title) throw new Error('Give the item a title.');
      Object.assign(item, c); emit('template.update', { sheet, itemId }); return item;
    },
    deleteTemplateItem(sheet, itemId) {
      const t = state.levelTemplates[sheet]; const i = t.items.findIndex(x => x.id === itemId); if (i < 0) return null;
      const [item] = t.items.splice(i, 1); emit('template.delete', { sheet, itemId }); return { item, index: i };
    },
    restoreTemplateItem(sheet, item, index) { state.levelTemplates[sheet].items.splice(index, 0, item); emit('template.add', { sheet, item }); },
    moveTemplateItem(sheet, itemId, dir) {
      const items = state.levelTemplates[sheet].items; const i = items.findIndex(x => x.id === itemId); const j = i + dir;
      if (i < 0 || j < 0 || j >= items.length) return false;
      [items[i], items[j]] = [items[j], items[i]]; emit('template.move', { sheet, itemId, dir }); return true;
    },
    resetTemplate(sheet) { state.levelTemplates[sheet] = global.WCTLevels.defaultTemplates()[sheet]; emit('template.reset', { sheet }); },
    setTemplateNote(sheet, note) { state.levelTemplates[sheet].note = String(note || '').trim(); emit('template.note', { sheet }); },
    /** How many active staff are working on this sheet right now. */
    staffOnSheet(sheet) { return state.staff.filter(s => !s.archived && LV.sheetForLevel(s.level) === sheet).length; },

    archiveStaff(id, archived, lastDay) {
      const s = byId(state.staff, id); if (!s) return;
      s.archived = !!archived; s.archivedAt = archived ? new Date().toISOString() : null;
      // Last day (staff data policy): set when archiving (today unless given), cleared on restore.
      s.lastDay = archived ? (lastDay || s.lastDay || U.todayYmd()) : '';
      emit('staff.archive', { id, archived: s.archived });
    },
    /** Permanently removes the person and everything attached to them. */
    deleteStaff(id) {
      state.staff = state.staff.filter(s => s.id !== id);
      state.shifts = state.shifts.filter(x => x.staffId !== id);
      state.overrides = state.overrides.filter(x => x.staffId !== id);
      state.scores = state.scores.filter(x => x.staffId !== id);
      state.deletedScores = state.deletedScores.filter(x => x.staffId !== id);
      state.notes = state.notes.filter(x => x.staffId !== id);
      state.tasks = state.tasks.filter(x => x.staffId !== id);
      state.reviews = state.reviews.filter(x => x.staffId !== id);
      state.milestoneAwards = state.milestoneAwards.filter(x => x.staffId !== id);
      emit('staff.delete', { id });
    },
    countAttached(id) {
      return {
        scores: state.scores.filter(x => x.staffId === id).length,
        notes: state.notes.filter(x => x.staffId === id).length,
        tasks: state.tasks.filter(x => x.staffId === id).length,
        shifts: state.shifts.filter(x => x.staffId === id).length,
      };
    },

    /* ---------- schedule ---------- */
    shiftActiveOn(sh, date) { return (!sh.from || sh.from <= date) && (!sh.to || date <= sh.to); },
    listShifts(asOf) {
      return state.shifts.filter(sh => !asOf || this.shiftActiveOn(sh, asOf));
    },
    addShift(d) {
      const sh = { id: U.uid('sh'), staffId: d.staffId, school: d.school, dow: +d.dow, start: d.start || '', end: d.end || '', role: d.role || '', from: d.from || '', to: d.to || '' };
      state.shifts.push(sh); emit('shift.add', sh); return sh;
    },
    updateShift(id, patch) { const sh = byId(state.shifts, id); if (sh) { Object.assign(sh, patch); emit('shift.update', { id, patch }); } return sh; },
    deleteShift(id) { state.shifts = state.shifts.filter(x => x.id !== id); emit('shift.delete', { id }); },

    listOverrides() { return state.overrides.slice().sort((a, b) => a.date.localeCompare(b.date)); },
    addOverride(d) {
      const o = { id: U.uid('ov'), date: d.date, staffId: d.staffId, school: d.school, type: d.type === 'off' ? 'off' : 'add', start: d.start || '', end: d.end || '', role: d.role || '' };
      state.overrides.push(o); emit('override.add', o); return o;
    },
    deleteOverride(id) { state.overrides = state.overrides.filter(x => x.id !== id); emit('override.delete', { id }); },

    /** Shifts on a date: recurring weekly + date-specific adds - date-specific "off" rows. Archived staff hidden. */
    scheduleFor(date) {
      const dow = U.dowOf(date);
      const ovs = state.overrides.filter(o => o.date === date);
      // An "off" row hides the weekly shift; a dated "add" row for someone already on the weekly
      // schedule replaces that day's weekly hours (no double listing).
      const off = new Set(ovs.map(o => o.staffId + '|' + o.school));
      const list = [];
      state.shifts.forEach(sh => {
        if (sh.dow !== dow || !this.shiftActiveOn(sh, date)) return;
        if (off.has(sh.staffId + '|' + sh.school)) return;
        list.push({ key: sh.id, source: 'weekly', staffId: sh.staffId, school: sh.school, start: sh.start, end: sh.end, role: sh.role });
      });
      ovs.filter(o => o.type === 'add').forEach(o => list.push({ key: o.id, source: 'date', overrideId: o.id, staffId: o.staffId, school: o.school, start: o.start, end: o.end, role: o.role }));
      return list.filter(x => { const s = byId(state.staff, x.staffId); return s && !s.archived; })
        .sort((a, b) => (a.start || '99').localeCompare(b.start || '99') || this.getStaff(a.staffId).name.localeCompare(this.getStaff(b.staffId).name));
    },

    /**
     * Apply an import plan (built and previewed by the UI).
     * plan = { weekly: [...], dated: [...], replaceWeekly: bool, effectiveFrom: 'YYYY-MM-DD'|'', newStaff: [{name, schools}] }
     */
    applyImport(plan) {
      const created = {};
      (plan.newStaff || []).forEach(ns => {
        const s = { id: U.uid('st'), name: ns.name, schools: ns.schools, level: null, levelSince: '', levelHistory: [], birthDate: '', under16: null, phone: '', email: '', notes: '', archived: false, archivedAt: null, createdAt: new Date().toISOString() };
        state.staff.push(s); created[U.normName(ns.name)] = s.id;
      });
      const idFor = r => r.staffId || created[U.normName(r.name)];
      const eff = plan.effectiveFrom || '';
      if (plan.replaceWeekly && plan.weekly.length) {
        const schools = new Set(plan.weekly.map(r => r.school));
        const dayBefore = eff ? U.addDays(eff, -1) : '';
        state.shifts = state.shifts.filter(sh => {
          if (!schools.has(sh.school)) return true;
          if (!eff) return false;                         // replace outright
          if (sh.from && sh.from >= eff) return false;     // would never be active
          if (!sh.to || sh.to > dayBefore) sh.to = dayBefore; // end the old schedule the day before
          return true;
        });
      }
      let w = 0, d = 0;
      plan.weekly.forEach(r => { const id = idFor(r); if (!id) return; state.shifts.push({ id: U.uid('sh'), staffId: id, school: r.school, dow: r.dow, start: r.start, end: r.end, role: r.role || '', from: eff, to: '' }); w++; });
      plan.dated.forEach(r => {
        const id = idFor(r); if (!id) return;
        state.overrides = state.overrides.filter(o => !(o.date === r.date && o.staffId === id && o.school === r.school));
        state.overrides.push({ id: U.uid('ov'), date: r.date, staffId: id, school: r.school, type: r.type, start: r.start, end: r.end, role: r.role || '' }); d++;
      });
      emit('schedule.import', { weekly: w, dated: d, newStaff: Object.keys(created).length });
      return { weekly: w, dated: d, newStaff: Object.keys(created).length };
    },

    /* ---------- scores ---------- */
    listScores(f) {
      f = f || {};
      return state.scores.filter(s =>
        (!f.staffId || s.staffId === f.staffId) && (!f.school || s.school === f.school) &&
        (!f.type || s.type === f.type) && (!f.from || s.date >= f.from) && (!f.to || s.date <= f.to) &&
        (!f.month || s.date.slice(0, 7) === f.month) && (!f.date || s.date === f.date));
    },
    listDeletedScores() { return state.deletedScores.slice(); },
    attendanceFor(date, staffId, school) {
      return state.scores.find(s => s.date === date && s.staffId === staffId && s.school === school && SCORE_TYPES[s.type] && SCORE_TYPES[s.type].kind === 'attendance') || null;
    },
    coversOn(date) { return state.scores.filter(s => s.date === date && s.type === 'covered'); },

    _newScore(d) {
      const t = SCORE_TYPES[d.type];
      const pts = t.pts === null ? Number(d.points) || 0 : t.pts;
      return {
        id: U.uid('sc'), date: d.date, staffId: d.staffId, school: d.school || '', type: d.type, points: pts,
        reason: d.reason || t.label, note: d.note || '', enteredBy: d.enteredBy || '', ts: new Date().toISOString(),
        linkedId: d.linkedId || null, coverStaffId: d.coverStaffId || null, coveredForId: d.coveredForId || null,
      };
    },
    _softDelete(sc, by, why) {
      state.scores = state.scores.filter(x => x.id !== sc.id);
      state.deletedScores.push(Object.assign({}, sc, { deletedBy: by || '', deletedAt: new Date().toISOString(), deleteReason: why || 'Deleted' }));
    },

    /** Add a non-attendance score (meeting, event, custom). Returns created score. */
    addScore(d) { const sc = this._newScore(d); state.scores.push(sc); emit('score.add', sc); return sc; },
    addScoresBulk(list) { const out = list.map(d => this._newScore(d)); state.scores.push(...out); emit('score.addBulk', out); return out; },

    /**
     * Mark attendance for a scheduled shift. Replaces any earlier attendance mark for that person/school/day.
     * For 'noshow_cover', coverStaffId gets an automatic +1 "Covered a shift" entry linked to this one.
     * Returns { created: [ids], replaced: [ids] }.
     */
    setAttendance(d) {
      const prev = this.attendanceFor(d.date, d.staffId, d.school);
      const replaced = [];
      if (prev) {
        const linked = prev.linkedId ? byId(state.scores, prev.linkedId) : null;
        this._softDelete(prev, d.enteredBy, 'Replaced by ' + SCORE_TYPES[d.type].label);
        replaced.push(prev.id);
        if (linked) { this._softDelete(linked, d.enteredBy, 'Linked no-show was changed'); replaced.push(linked.id); }
      }
      const main = this._newScore(d);
      const created = [main.id];
      state.scores.push(main);
      if (d.type === 'noshow_cover' && d.coverStaffId) {
        const absent = byId(state.staff, d.staffId);
        const cov = this._newScore({ date: d.date, staffId: d.coverStaffId, school: d.school, type: 'covered', reason: 'Covered for ' + (absent ? absent.name : 'a teammate'), enteredBy: d.enteredBy, linkedId: main.id, coveredForId: d.staffId });
        main.linkedId = cov.id;
        state.scores.push(cov); created.push(cov.id);
      }
      emit('score.attendance', { created, replaced });
      return { created, replaced };
    },

    /** Delete a score (and its linked cover / no-show partner). Kept in deletedScores for the audit trail. */
    deleteScore(id, by, why) {
      const sc = byId(state.scores, id); if (!sc) return [];
      const ids = [sc.id];
      const linked = sc.linkedId ? byId(state.scores, sc.linkedId) : null;
      this._softDelete(sc, by, why);
      if (linked) { this._softDelete(linked, by, (why || 'Deleted') + ' (linked entry)'); ids.push(linked.id); }
      emit('score.delete', { ids });
      return ids;
    },
    /** Undo = remove entries just created and bring back what they replaced. */
    undo(created, replaced, by) {
      created.forEach(id => { const sc = byId(state.scores, id); if (sc) this._softDelete(sc, by, 'Undone'); });
      (replaced || []).forEach(id => {
        const i = state.deletedScores.findIndex(x => x.id === id);
        if (i >= 0) { const r = state.deletedScores.splice(i, 1)[0]; ['deletedBy', 'deletedAt', 'deleteReason'].forEach(k => delete r[k]); state.scores.push(r); }
      });
      emit('score.undo', { created, replaced });
    },

    total(staffId, month) {
      let t = 0;
      for (const s of state.scores) if (s.staffId === staffId && (!month || s.date.slice(0, 7) === month)) t += s.points;
      return Math.round(t * 100) / 100;
    },
    /** Top N for a school in a month ('YYYY-MM'; the Score log also passes 'YYYY' for a calendar year or '' for all time): people assigned to that school with a POSITIVE total that month
     *  (same rule as the staff-facing wct_leaderboard RPC; nobody's deductions are put on display). */
    leaderboard(school, month, n) {
      const rows = this.listStaff().filter(s => s.schools.includes(school)).map(s => {
        const entries = state.scores.filter(x => x.staffId === s.id && String(x.date).startsWith(month || ''));
        return { staff: s, pts: Math.round(entries.reduce((a, x) => a + x.points, 0) * 100) / 100, count: entries.length };
      }).filter(r => r.count > 0 && r.pts > 0);
      rows.sort((a, b) => b.pts - a.pts || a.staff.name.localeCompare(b.staff.name));
      n = n || 3;
      if (rows.length <= n) return rows;
      const cut = rows[n - 1].pts;
      return rows.filter((r, i) => i < n || r.pts === cut).slice(0, n + 3);
    },

    /* ---------- notes ---------- */
    listNotes(f) {
      f = f || {};
      return state.notes.filter(n => (!f.staffId || n.staffId === f.staffId) && (!f.school || n.school === f.school) && (!f.kind || n.kind === f.kind) && (!f.date || n.date === f.date))
        .sort((a, b) => b.date.localeCompare(a.date) || b.ts.localeCompare(a.ts));
    },
    addNote(d) {
      const n = { id: U.uid('nt'), date: d.date, staffId: d.staffId, school: d.school || '', shift: d.shift || '', kind: d.kind || 'shift', author: d.author || '', text: String(d.text || '').trim(), ts: new Date().toISOString() };
      if (!n.text) throw new Error('Write a note first.');
      state.notes.push(n); emit('note.add', n); return n;
    },
    updateNote(id, patch) { const n = byId(state.notes, id); if (n) { Object.assign(n, patch, { editedAt: new Date().toISOString() }); emit('note.update', { id, patch }); } return n; },
    deleteNote(id) { state.notes = state.notes.filter(x => x.id !== id); emit('note.delete', { id }); },

    /* ---------- tasks (next raise / promotion requirements) ---------- */
    listTasks(staffId, includeArchived) {
      return state.tasks.filter(t => t.staffId === staffId && (includeArchived || !t.archivedAt)).sort((a, b) => a.order - b.order);
    },
    /**
     * Every sub-line is its own checkbox. A group with no sub-lines (e.g. an essay) is one box.
     * Progress counts boxes; groupsDone counts fully finished groups.
     */
    taskBoxes(t) {
      const n = (t.details || []).length;
      if (!n) return { done: t.done ? 1 : 0, total: 1 };
      return { done: t.details.filter((_, i) => (t.subDone || [])[i]).length, total: n };
    },
    progress(staffId) {
      const t = this.listTasks(staffId); let done = 0, total = 0;
      t.forEach(x => { const b = this.taskBoxes(x); done += b.done; total += b.total; });
      return { done, total, pct: total ? Math.round(done / total * 100) : 0, groups: t.length, groupsDone: t.filter(x => x.done).length };
    },
    addTask(staffId, text, details) {
      text = String(text || '').trim(); if (!text) return null;
      details = (details || []).map(x => String(x).trim()).filter(Boolean);
      const order = Math.max(0, ...this.listTasks(staffId).map(t => t.order || 0)) + 1;
      const t = { id: U.uid('tk'), staffId, text, details, subDone: details.map(() => false), done: false, doneDate: '', order, archivedAt: null, createdAt: new Date().toISOString(), source: 'custom' };
      state.tasks.push(t); emit('task.add', t); return t;
    },
    /** Edit one person's copy of an item. Changing sub-lines keeps the check marks of lines that stay. */
    updateTask(id, patch) {
      const t = byId(state.tasks, id); if (!t) return t;
      if (patch.details) {
        const was = new Map((t.details || []).map((d, i) => [d, !!(t.subDone || [])[i]]));
        patch = Object.assign({}, patch, { details: patch.details.map(x => String(x).trim()).filter(Boolean) });
        patch.subDone = patch.details.map(d => was.has(d) ? was.get(d) : false);
        if (patch.details.length) { const all = patch.subDone.every(Boolean); patch.done = all; patch.doneDate = all ? (t.doneDate || U.todayYmd()) : ''; }
      }
      Object.assign(t, patch); emit('task.update', { id, patch }); return t;
    },
    /** Group-level "check all": checks every sub-line in the group, or clears them all if it was complete. */
    toggleTask(id) {
      const t = byId(state.tasks, id); if (!t) return t;
      t.done = !t.done; t.doneDate = t.done ? U.todayYmd() : ''; t.subDone = (t.details || []).map(() => t.done);
      emit('task.toggle', { id, done: t.done }); return t;
    },
    /** Check one sub-line. The item checks itself when every sub-line is done, and unchecks if one is cleared. */
    toggleSubTask(id, idx) {
      const t = byId(state.tasks, id); if (!t || !t.details || idx < 0 || idx >= t.details.length) return t;
      t.subDone = t.details.map((_, i) => !!(t.subDone || [])[i]);
      t.subDone[idx] = !t.subDone[idx];
      const all = t.subDone.every(Boolean);
      if (all !== t.done) { t.done = all; t.doneDate = all ? U.todayYmd() : ''; }
      emit('task.sub', { id, idx }); return t;
    },
    deleteTask(id) { state.tasks = state.tasks.filter(x => x.id !== id); emit('task.delete', { id }); },

    /* ---------- perfect-attendance streak ---------- */
    /**
     * Consecutive attendance marks of "Showed", counting back from the most recent mark.
     * Late or any no-show ends the streak. Shifts nobody marked are skipped (we can't know what happened).
     */
    streak(staffId) {
      const marks = state.scores.filter(s => s.staffId === staffId && SCORE_TYPES[s.type] && SCORE_TYPES[s.type].kind === 'attendance')
        .sort((a, b) => b.date.localeCompare(a.date) || b.ts.localeCompare(a.ts));
      let current = 0, best = 0, run = 0, broken = false;
      for (const m of marks) {
        if (m.type === 'showed') { run++; if (!broken) current = run; }
        else { broken = true; best = Math.max(best, run); run = 0; }
      }
      best = Math.max(best, run, current);
      return { current, best };
    },

    /* ---------- milestones & rewards ---------- */
    listMilestones() { return state.milestones.slice().sort((a, b) => a.points - b.points); },
    addMilestone(d) { const m = { id: U.uid('ms'), points: Number(d.points) || 0, perk: String(d.perk || '').trim() }; state.milestones.push(m); emit('milestone.add', m); return m; },
    updateMilestone(id, patch) { const m = byId(state.milestones, id); if (m) { if (patch.points !== undefined) patch.points = Number(patch.points) || 0; Object.assign(m, patch); emit('milestone.update', { id, patch }); } return m; },
    deleteMilestone(id) { state.milestones = state.milestones.filter(m => m.id !== id); state.milestoneAwards = state.milestoneAwards.filter(a => a.milestoneId !== id); emit('milestone.delete', { id }); },
    /** Milestone status from the all-time total: reached-but-not-given perks are flagged until marked given. */
    milestoneStatus(staffId) {
      const total = this.total(staffId);
      const ms = this.listMilestones();
      const awards = state.milestoneAwards.filter(a => a.staffId === staffId);
      const reached = ms.filter(m => total >= m.points);
      const pending = reached.filter(m => !awards.some(a => a.milestoneId === m.id));
      const next = ms.find(m => total < m.points) || null;
      return { total, reached, pending, next, toNext: next ? Math.round((next.points - total) * 100) / 100 : 0, awards };
    },
    markPerkGiven(staffId, milestoneId, by) {
      if (state.milestoneAwards.some(a => a.staffId === staffId && a.milestoneId === milestoneId)) return;
      state.milestoneAwards.push({ id: U.uid('aw'), staffId, milestoneId, date: U.todayYmd(), by: by || '', ts: new Date().toISOString() });
      emit('milestone.award', { staffId, milestoneId });
    },
    unmarkPerkGiven(staffId, milestoneId) { state.milestoneAwards = state.milestoneAwards.filter(a => !(a.staffId === staffId && a.milestoneId === milestoneId)); emit('milestone.unaward', { staffId, milestoneId }); },

    /* ---------- monthly head instructor reviews ---------- */
    listReviews(staffId) { return state.reviews.filter(r => !staffId || r.staffId === staffId).sort((a, b) => b.month.localeCompare(a.month) || b.ts.localeCompare(a.ts)); },
    latestReview(staffId) { return this.listReviews(staffId)[0] || null; },
    addReview(d) {
      const r = { id: U.uid('rv'), staffId: d.staffId, month: d.month, teaching: +d.teaching, energy: +d.energy, leadership: +d.leadership, comment: String(d.comment || '').trim(), reviewer: d.reviewer || '', ts: new Date().toISOString() };
      if (![r.teaching, r.energy, r.leadership].every(v => v >= 1 && v <= 5)) throw new Error('Pick a 1 to 5 rating for Teaching, Energy and Leadership.');
      state.reviews.push(r); emit('review.add', r); return r;
    },
    updateReview(id, patch) { const r = byId(state.reviews, id); if (r) { Object.assign(r, patch, { editedAt: new Date().toISOString() }); emit('review.update', { id, patch }); } return r; },
    deleteReview(id) { state.reviews = state.reviews.filter(r => r.id !== id); emit('review.delete', { id }); },

    /* ---------- backup ---------- */
    exportJSON() {
      return JSON.stringify({ app: 'World Class Staff Dashboard', exportedAt: new Date().toISOString(), data: state }, null, 2);
    },
    importJSON(text) {
      const obj = JSON.parse(text);
      const data = obj && obj.data ? obj.data : obj;
      if (!data || !Array.isArray(data.staff) || !data.version) throw new Error('That file is not a World Class Staff backup.');
      state = normalize(data);
      emit('backup.import', {});
      return { staff: state.staff.length, scores: state.scores.length };
    },
    resetToSeed() { state = global.WCTSeed.buildSeed(); emit('reset', {}); },
  };

  global.Store = Store;
  global.LocalStorageAdapter = LocalStorageAdapter;
})(window);
