/*
 * CLOUD SYNC ADAPTER (Supabase).
 *
 * Store keeps the whole state in memory and calls adapter.save(state, change) after every change.
 * CloudAdapter turns the state into database rows (one table per collection, see TABLES), compares
 * them with the last rows it knows about (the "shadow"), and queues only what changed in an OUTBOX:
 *
 *   change in UI -> Store mutates memory -> save() diffs -> outbox (also kept in localStorage)
 *                -> flush(): upserts parents-first, deletes children-first, in batches of 500
 *                -> success: op removed from outbox      network/5xx: retried with backoff + on "online"
 *                -> permission/validation error: dropped, user told, data re-fetched from the server
 *
 *   other device -> Supabase realtime (postgres_changes) or a re-fetch on focus/reconnect
 *                -> server rows updated -> state rebuilt = server rows + still-pending outbox ops
 *                -> Store.replaceState() re-renders without saving.
 *
 * Nothing typed is lost silently: queued changes survive a reload or a closed laptop (localStorage),
 * the top bar shows "Offline · N waiting", and closing the tab with unsent changes asks first.
 * Concurrency is last-write-wins per row (two people editing the same note at the same moment).
 */
(function (global) {
  'use strict';

  const d = v => (v ? v : null);                          // '' -> null (dates)
  const ud = v => (v === null || v === undefined ? '' : String(v)); // null -> ''
  const ts = v => { if (!v) return null; const t = new Date(v); return isNaN(t) ? null : t.toISOString(); };
  const num = v => (v === null || v === undefined || v === '' ? 0 : Number(v));
  const intOrNull = v => (v === null || v === undefined || v === '' ? null : Number(v));
  const EPOCH = '2026-08-03T00:00:00.000Z';

  function scoreRow(x, del) {
    return {
      id: x.id, date: x.date, staff_id: x.staffId, school: x.school || '', type: x.type, points: num(x.points),
      reason: x.reason || '', note: x.note || '', entered_by: x.enteredBy || '', ts: ts(x.ts) || EPOCH,
      linked_id: x.linkedId || null, cover_staff_id: x.coverStaffId || null, covered_for_id: x.coveredForId || null,
      deleted: !!del, deleted_by: del ? (x.deletedBy || '') : null, deleted_at: del ? (ts(x.deletedAt) || EPOCH) : null,
      delete_reason: del ? (x.deleteReason || 'Deleted') : null,
    };
  }
  function scoreFromRow(r) {
    const s = {
      id: r.id, date: r.date, staffId: r.staff_id, school: r.school || '', type: r.type, points: num(r.points),
      reason: r.reason || '', note: r.note || '', enteredBy: r.entered_by || '', ts: ts(r.ts) || EPOCH,
      linkedId: r.linked_id || null, coverStaffId: r.cover_staff_id || null, coveredForId: r.covered_for_id || null,
    };
    if (r.deleted) Object.assign(s, { deletedBy: r.deleted_by || '', deletedAt: ts(r.deleted_at) || EPOCH, deleteReason: r.delete_reason || 'Deleted' });
    return s;
  }

  /** Tables in foreign-key order (parents first). rows(state) -> array of rows; pk defaults to 'id'. */
  const TABLES = [
    { name: 'staff', rows: s => s.staff.map(st => ({
      id: st.id, name: st.name, schools: (st.schools || []).slice(), level: intOrNull(st.level), level_since: d(st.levelSince),
      last_day: d(st.lastDay),   // under16 is no longer sent: it's live from wct_under16_status (Oct 7 2026)
      archived: !!st.archived, archived_at: ts(st.archivedAt), created_at: ts(st.createdAt) || EPOCH })) },
    // Staff data policy (Oct 2026): phone/email and birth dates live in their own tables so the database
    // can apply per-row rules (contacts: owner + the head instructor of that school + the person; birth
    // dates: owner + the person). The old staff.phone/email/birth_date columns are kept blank.
    { name: 'staff_contact', pk: 'staff_id', rows: s => s.staff.filter(st => st.phone || st.email).map(st => ({ staff_id: st.id, phone: st.phone || '', email: st.email || '' })) },
    { name: 'staff_birth', pk: 'staff_id', rows: s => s.staff.filter(st => st.birthDate).map(st => ({ staff_id: st.id, birth_date: st.birthDate })) },
    // Private profile notes: admin-only table (staff logins can't read it), one row per person with notes.
    { name: 'staff_private', pk: 'staff_id', adminOnly: true, rows: s => s.staff.filter(st => st.notes).map(st => ({ staff_id: st.id, notes: st.notes })) },
    { name: 'milestones', rows: s => s.milestones.map(m => ({ id: m.id, points: num(m.points), perk: m.perk || '' })) },
    { name: 'checklist_templates', pk: 'level', rows: s => s.levelTemplates.map((t, i) => ({
      level: i, overview: t.overview || '', note: t.note || '',
      items: (t.items || []).map(x => ({ id: x.id, title: x.title, details: (x.details || []).slice() })) })) },
    { name: 'level_history', rows: s => [].concat(...s.staff.map(st => (st.levelHistory || []).map(h => ({
      id: h.id, staff_id: st.id, level: intOrNull(h.level), from_level: intOrNull(h.from), date: h.date || (ts(h.ts) || EPOCH).slice(0, 10),
      by: h.by || '', ts: ts(h.ts) || EPOCH })))) },
    { name: 'shifts', rows: s => s.shifts.map(x => ({
      id: x.id, staff_id: x.staffId, school: x.school, dow: Number(x.dow), start_time: x.start || '', end_time: x.end || '',
      role: x.role || '', valid_from: d(x.from), valid_to: d(x.to) })) },
    { name: 'schedule_overrides', rows: s => s.overrides.map(o => ({
      id: o.id, date: o.date, staff_id: o.staffId, school: o.school, type: o.type, start_time: o.start || '', end_time: o.end || '', role: o.role || '' })) },
    { name: 'score_entries', rows: s => s.scores.map(x => scoreRow(x, false)).concat(s.deletedScores.map(x => scoreRow(x, true))) },
    { name: 'notes', rows: s => s.notes.map(n => ({
      id: n.id, date: n.date, staff_id: n.staffId, school: n.school || '', shift: n.shift || '', kind: n.kind || 'shift',
      author: n.author || '', text: n.text, ts: ts(n.ts) || EPOCH, edited_at: ts(n.editedAt) })) },
    { name: 'reviews', rows: s => s.reviews.map(r => ({
      id: r.id, staff_id: r.staffId, month: r.month, teaching: Number(r.teaching), energy: Number(r.energy), leadership: Number(r.leadership),
      comment: r.comment || '', reviewer: r.reviewer || '', ts: ts(r.ts) || EPOCH, edited_at: ts(r.editedAt) })) },
    { name: 'checklist_items', rows: s => s.tasks.map(t => ({
      id: t.id, staff_id: t.staffId, text: t.text, details: (t.details || []).slice(), sub_done: (t.subDone || []).map(Boolean),
      done: !!t.done, done_date: d(t.doneDate), sort_order: Math.round(Number(t.order) || 0), archived_at: ts(t.archivedAt),
      archived_level: intOrNull(t.archivedLevel), source: t.source === 'template' ? 'template' : 'custom', sheet: intOrNull(t.sheet),
      template_item_id: t.templateItemId || null, created_at: ts(t.createdAt) || EPOCH })) },
    { name: 'milestone_awards', rows: s => s.milestoneAwards.map(a => ({
      id: a.id, staff_id: a.staffId, milestone_id: a.milestoneId, date: a.date, by: a.by || '', ts: ts(a.ts) || EPOCH })) },
  ];
  // Soft-delete tables (audit release): "delete" = set deleted_at; rows with deleted_at are hidden.
  // Every row the app writes says deleted_at = null, so re-adding a removed row brings it back.
  const SOFT = ['level_history', 'shifts', 'schedule_overrides', 'notes', 'reviews', 'checklist_items', 'milestone_awards'];
  TABLES.forEach(t => {
    if (!SOFT.includes(t.name)) return;
    const base = t.rows; t.soft = true;
    t.rows = s => base(s).map(r => Object.assign(r, { deleted_at: null }));
  });
  const live = (t, r) => !(t.soft && r && r.deleted_at);
  const TABLE = Object.fromEntries(TABLES.map(t => [t.name, t]));
  const pkOf = t => t.pk || 'id';
  const keyOf = (tn, id) => tn + '\u0001' + String(id);

  /** Rows (Map per table, id -> row) -> app state (the same shape v1 stored in localStorage). */
  /** Live under-16 value from wct_under16_status: true / false, or null when unknown (no birth date on file,
   *  not visible to this login, or not fetched yet). Never read from the retired staff.under16 column. */
  function u16Of(extra, id) {
    const m = (extra && extra.under16) || {};
    return m[id] === true || m[id] === false ? m[id] : null;
  }
  function stateFromRows(rows, settings, appSettings, extra) {
    const list = tn => Array.from((rows[tn] || new Map()).values());
    const hist = {}, priv = {}, contact = {}, birth = {};
    list('staff_private').forEach(r => { priv[r.staff_id] = r.notes || ''; });
    list('staff_contact').forEach(r => { contact[r.staff_id] = r; });
    list('staff_birth').forEach(r => { birth[r.staff_id] = r.birth_date; });
    list('level_history').forEach(r => { (hist[r.staff_id] = hist[r.staff_id] || []).push(r); });
    const staff = list('staff').map(r => ({
      id: r.id, name: r.name, schools: r.schools || [], level: intOrNull(r.level), levelSince: ud(r.level_since),
      levelHistory: (hist[r.id] || []).sort((a, b) => String(ts(a.ts)).localeCompare(String(ts(b.ts))) || String(a.id).localeCompare(String(b.id)))
        .map(h => ({ id: h.id, level: intOrNull(h.level), date: ud(h.date), by: h.by || '', ts: ts(h.ts) || EPOCH, from: intOrNull(h.from_level) })),
      birthDate: ud(birth[r.id]), under16: u16Of(extra, r.id), phone: (contact[r.id] && contact[r.id].phone) || '', email: (contact[r.id] && contact[r.id].email) || '', notes: priv[r.id] || '',
      lastDay: ud(r.last_day), archived: !!r.archived, archivedAt: ts(r.archived_at), createdAt: ts(r.created_at) || EPOCH,
    }));
    const tpl = list('checklist_templates').sort((a, b) => a.level - b.level);
    const levelTemplates = [];
    tpl.forEach(t => { levelTemplates[Number(t.level)] = { level: Number(t.level), overview: t.overview || '', note: t.note || '', items: Array.isArray(t.items) ? t.items : [] }; });
    const scores = [], deletedScores = [];
    list('score_entries').sort((a, b) => String(ts(a.ts)).localeCompare(String(ts(b.ts)))).forEach(r => (r.deleted ? deletedScores : scores).push(scoreFromRow(r)));
    return {
      version: 1,
      staff,
      shifts: list('shifts').map(r => ({ id: r.id, staffId: r.staff_id, school: r.school, dow: Number(r.dow), start: r.start_time || '', end: r.end_time || '', role: r.role || '', from: ud(r.valid_from), to: ud(r.valid_to) })),
      overrides: list('schedule_overrides').map(r => ({ id: r.id, date: r.date, staffId: r.staff_id, school: r.school, type: r.type, start: r.start_time || '', end: r.end_time || '', role: r.role || '' })),
      scores, deletedScores,
      notes: list('notes').map(r => { const n = { id: r.id, date: r.date, staffId: r.staff_id, school: r.school || '', shift: r.shift || '', kind: r.kind, author: r.author || '', text: r.text, ts: ts(r.ts) || EPOCH }; if (r.edited_at) n.editedAt = ts(r.edited_at); return n; }),
      reviews: list('reviews').map(r => { const v = { id: r.id, staffId: r.staff_id, month: r.month, teaching: Number(r.teaching), energy: Number(r.energy), leadership: Number(r.leadership), comment: r.comment || '', reviewer: r.reviewer || '', ts: ts(r.ts) || EPOCH }; if (r.edited_at) v.editedAt = ts(r.edited_at); return v; }),
      tasks: list('checklist_items').map(r => {
        const t = { id: r.id, staffId: r.staff_id, text: r.text, details: Array.isArray(r.details) ? r.details : [], subDone: Array.isArray(r.sub_done) ? r.sub_done.map(Boolean) : [],
          done: !!r.done, doneDate: ud(r.done_date), order: Number(r.sort_order) || 0, archivedAt: ts(r.archived_at), createdAt: ts(r.created_at) || EPOCH,
          source: r.source || 'custom' };
        if (r.archived_level !== null && r.archived_level !== undefined) t.archivedLevel = Number(r.archived_level);
        if (r.sheet !== null && r.sheet !== undefined) t.sheet = Number(r.sheet);
        if (r.template_item_id) t.templateItemId = r.template_item_id;
        return t;
      }),
      milestones: list('milestones').map(r => ({ id: r.id, points: num(r.points), perk: r.perk || '' })),
      milestoneAwards: list('milestone_awards').map(r => ({ id: r.id, staffId: r.staff_id, milestoneId: r.milestone_id, date: r.date, by: r.by || '', ts: ts(r.ts) || EPOCH })),
      levelTemplates: levelTemplates.filter(Boolean).length === levelTemplates.length ? levelTemplates : levelTemplates.filter(Boolean),
      settings: settings || {},
      meta: { seedSource: (appSettings && appSettings.seed_source) || '', cloud: true, ageStatus: (extra && extra.ageStatus) || {} },
    };
  }

  /** state -> Map(key -> {t, id, row, json}) */
  function computeRows(state) {
    const out = new Map();
    TABLES.forEach(t => t.rows(state).forEach(row => {
      const id = row[pkOf(t)];
      out.set(keyOf(t.name, id), { t: t.name, id: String(id), row, json: JSON.stringify(row) });
    }));
    return out;
  }
  function rowsByTable(state) {
    const rows = {}; TABLES.forEach(t => { rows[t.name] = t.rows(state); }); return rows;
  }

  /** 'auth' | 'transient' | 'permanent' */
  function classify(error, status) {
    const msg = String((error && (error.message || error.error_description)) || error || '');
    const code = String((error && error.code) || '');
    if (status === 401 || /^PGRST30[0-9]$/.test(code) || /JWT|jwt expired|invalid claim/i.test(msg)) return 'auth';
    if (!status || /Failed to fetch|NetworkError|Load failed|fetch failed|network|timed? ?out|ECONN|ENOTFOUND/i.test(msg)) return 'transient';
    if (status >= 500 || status === 408 || status === 429 || code === '57014' || code === '40001' || code === '40P01') return 'transient';
    return 'permanent';
  }
  function friendly(error) {
    const code = String((error && error.code) || '');
    if (code === '42501') return 'You don\'t have permission to make that change.';
    if (code === '23503') return 'That record was removed on another device.';
    if (code === '23505') return 'That was already saved on another device.';
    if (code === '23514' || code === '22P02' || code === '22007' || code === '22008') return 'The server rejected a value (' + ((error && error.message) || code) + ').';
    return (error && error.message) || 'Unknown error';
  }

  /** True when two checklist rows differ only in the check-off fields an administrator may change. */
  function checkOffOnly(a, b) {
    const strip = r => { const x = Object.assign({}, r); delete x.done; delete x.done_date; delete x.sub_done; return JSON.stringify(x); };
    return strip(a) === strip(b) && JSON.stringify((a.sub_done || []).length) === JSON.stringify((b.sub_done || []).length);
  }

  const BACKOFF = [2000, 4000, 8000, 15000, 30000, 60000];
  const PAGE = 1000, CHUNK = 500;

  class CloudAdapter {
    constructor(client, user, opts) {
      opts = opts || {};
      this.client = client; this.user = user; this.role = opts.role || 'staff';
      this.readOnly = !['owner', 'head_instructor', 'administrator'].includes(this.role);
      // Administrators: attendance + points only. Only score_entries changes are ever sent.
      this.scoreOnly = this.role === 'administrator';
      this.server = {}; TABLES.forEach(t => { this.server[t.name] = new Map(); });
      this.appSettings = {};
      this.shadow = new Map();
      this.outbox = new Map();
      this.recent = new Map();
      this.seq = 0;
      // Outbox is per TAB (two tabs of the same person must not overwrite each other's queue).
      // The tab id lives in sessionStorage, so a reload of the same tab picks its queue back up.
      let tab = null; try { tab = sessionStorage.getItem('wct-tab-id'); if (!tab) { tab = Math.random().toString(36).slice(2, 10); sessionStorage.setItem('wct-tab-id', tab); } } catch (e) { tab = 'main'; }
      this.k = { outboxPrefix: 'wct-cloud-outbox:' + user.id + ':', outbox: 'wct-cloud-outbox:' + user.id + ':' + tab, cache: 'wct-cloud-cache:' + user.id, settings: 'wct-cloud-settings' };
      this.status = { state: 'connecting', pending: 0, error: null, realtime: 'off', fromCache: false, lastSync: null };
      this.listeners = new Set();
      this.failures = [];
      this.retryIdx = 0; this.retryTimer = null; this.flushTimer = null; this.rebuildTimer = null;
      this.lastFetch = 0; this.leaderboard = {}; this.lbTimer = null;
      this.Store = opts.Store || global.Store;
    }

    /* ---------- lifecycle ---------- */
    async start() {
      this.adoptOutboxes(true);
      try {
        await this.fetchAll();
        this.setStatus({ state: this.outbox.size ? 'saving' : 'synced', fromCache: false });
      } catch (e) {
        const cache = this.readCache();
        if (e.kind === 'permanent' || !cache) throw e;
        this.loadServerRows(cache.rows); this.appSettings = cache.appSettings || {};
        this.setStatus({ state: 'offline', fromCache: cache.at, error: null });
        this.scheduleRetry(() => this.refetch('retry'));
      }
      this.initialState = this.buildState();
      return this;
    }
    /** Called by Store.init(). */
    load() { return this.initialState; }
    /** After Store.init: compute shadow, subscribe, hook browser events, push anything queued. */
    attach() {
      this.shadow = computeRows(this.Store.raw());
      this.subscribe();
      this._onOnline = () => { this.retryIdx = 0; this.flush(); if (Date.now() - this.lastFetch > 5000) this.refetch('online'); };
      this._onOffline = () => this.setStatus({ state: 'offline' });
      this._onFocus = () => { if (document.visibilityState === 'hidden') return; this.flush(); if (Date.now() - this.lastFetch > 30000) this.refetch('focus'); };
      this._onUnload = e => { if (this.outbox.size) { e.preventDefault(); e.returnValue = ''; return ''; } };
      global.addEventListener('online', this._onOnline);
      global.addEventListener('offline', this._onOffline);
      global.addEventListener('focus', this._onFocus);
      document.addEventListener('visibilitychange', this._onFocus);
      global.addEventListener('beforeunload', this._onUnload);
      this.poll = setInterval(() => { if (this.status.realtime !== 'on' && document.visibilityState !== 'hidden') this.refetch('poll'); }, 60000);
      this.heartbeat = setInterval(() => { if (this.outbox.size) this.persistOutbox(); this.adoptOutboxes(false); }, 5000);
      if (this.outbox.size) this.scheduleFlush(50);
      this.emitStatus();
    }
    stop() {
      ['online', 'offline', 'focus', 'beforeunload'].forEach((ev, i) => global.removeEventListener(ev, [this._onOnline, this._onOffline, this._onFocus, this._onUnload][i]));
      document.removeEventListener('visibilitychange', this._onFocus);
      clearInterval(this.poll); clearInterval(this.heartbeat); clearTimeout(this.retryTimer); clearTimeout(this.flushTimer);
      if (this.channel) try { this.client.removeChannel(this.channel); } catch (e) { /* ignore */ }
    }
    onStatus(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    setStatus(p) { Object.assign(this.status, p); this.emitStatus(); }
    emitStatus() { this.status.pending = this.outbox.size; this.listeners.forEach(fn => { try { fn(this.status); } catch (e) { console.error(e); } }); }

    /* ---------- 2-step switch ----------
     * When the owner turns on "2-step login required" (wct_security.mfa_enforced) while an owner/head tab is open
     * on a session without the code (aal1), the database starts returning no rows and refusing writes. Instead of
     * showing an empty dashboard or dropping queued changes, the tab stops syncing (queue kept on the device) and
     * hands over to Auth (onMfaNeeded), which asks for the code / setup before loading anything again. */
    async mfaBlocked(force) {
      if (this.readOnly || this.mfaStopped) return !!this.mfaStopped;
      if (!force && this.mfaOkAt && Date.now() - this.mfaOkAt < 60000) return false;
      let r; try { r = await this.client.rpc('wct_security_status'); } catch (e) { return false; }
      if (!r || r.error || !r.data) return false;   // offline / unknown: the database still enforces it
      if (r.data.mfa_enforced && r.data.aal !== 'aal2') return true;
      this.mfaOkAt = Date.now(); return false;
    }
    mfaNeeded() {
      if (this.mfaStopped) return; this.mfaStopped = true;
      this.persistOutbox(); this.stop();
      this.setStatus({ state: 'error', error: '2-step code needed' });
      if (this.onMfaNeeded) { try { this.onMfaNeeded(); } catch (e) { console.error(e); } }
    }
    mfaError() { const e = new Error('2-step code needed'); e.kind = 'mfa'; return e; }

    /* ---------- reading ---------- */
    async fetchTable(t) {
      const out = []; const pk = pkOf(t);
      for (let from = 0; ; from += PAGE) {
        let q = this.client.from(t.name).select('*');
        if (t.soft) q = q.is('deleted_at', null);
        const { data, error, status } = await q.order(pk, { ascending: true }).range(from, from + PAGE - 1);
        if (error) { const e = new Error(friendly(error)); e.kind = classify(error, status); e.raw = error; throw e; }
        out.push(...data);
        if (data.length < PAGE) break;
      }
      return out;
    }
    async fetchAll() {
      const started = Date.now();
      const [results, settings] = await Promise.all([
        Promise.all(TABLES.map(t => (t.adminOnly && this.readOnly ? Promise.resolve([]) : this.fetchTable(t)))),
        this.client.from('app_settings').select('key,value'),
      ]);
      const rows = {}; TABLES.forEach((t, i) => { rows[t.name] = results[i]; });
      this.loadServerRows(rows);
      // keep rows we finished writing while the fetch was in flight (the fetch may predate them)
      for (const [k, v] of this.recent) { if (v.at >= started) { const [tn, id] = k.split('\u0001'); if (v.row) this.server[tn].set(id, v.row); else this.server[tn].delete(id); } }
      this.recent.clear();
      if (!settings.error) { this.appSettings = {}; (settings.data || []).forEach(r => { this.appSettings[r.key] = r.value; }); }
      await this.fetchAgeStatus();
      await this.fetchUnder16();
      this.lastFetch = Date.now();
      this.writeCache();
    }
    /** Owner / head instructor / administrator: next-level age eligibility per person (never the birth
     *  date itself; public.wct_age_status). Staff logins read their own birth date instead. */
    async fetchAgeStatus() {
      if (this.readOnly) return;
      try {
        const { data, error } = await this.client.rpc('wct_age_status');
        if (error || !Array.isArray(data)) return;
        const m = {}; data.forEach(r => { m[r.staff_id] = { ok: r.age_ok, month: r.eligible_month || '', minAge: r.min_age, next: r.next_level }; });
        this.ageStatus = m;
      } catch (e) { /* keep the last known */ }
    }
    /** Under 16, live (Oct 7 2026): staff_id + true/false/null from public.wct_under16_status. The birth date
     *  never comes back. Owner, head instructors, administrators: the roster; staff: their own row. Exact
     *  birthday for everyone. Missing birth date = null ("Not set"), never false. */
    async fetchUnder16() {
      try {
        const { data, error } = await this.client.rpc('wct_under16_status');
        if (error || !Array.isArray(data)) return;
        const m = {}; data.forEach(r => { m[r.staff_id] = r.under16 === true || r.under16 === false ? r.under16 : null; });
        this.under16 = m;
      } catch (e) { /* keep the last known */ }
    }
    loadServerRows(rows) {
      TABLES.forEach(t => { const m = new Map(); (rows[t.name] || []).forEach(r => { if (live(t, r)) m.set(String(r[pkOf(t)]), r); }); this.server[t.name] = m; });
    }
    async refetch(why) {
      if (this.fetching || this.mfaStopped) return; this.fetching = true;
      try {
        if (await this.mfaBlocked(true)) { this.mfaNeeded(); return; }
        await this.fetchAll();
        this.rebuild(why || 'refetch');
        if (this.status.state === 'offline' || this.status.fromCache) this.setStatus({ state: this.outbox.size ? 'saving' : 'synced', fromCache: false });
        if (this.outbox.size) this.flush();
      } catch (e) {
        if (e.kind === 'auth') { try { await this.client.auth.refreshSession(); } catch (x) { /* ignore */ } }
        if (e.kind === 'permanent' && !this.readOnly && await this.mfaBlocked(true)) { this.mfaNeeded(); return; }
        if (e.kind !== 'permanent') { this.setStatus({ state: 'offline' }); this.scheduleRetry(() => this.refetch('retry')); }
        else this.setStatus({ state: 'error', error: e.message });
      } finally { this.fetching = false; }
    }

    localSettings() {
      try { return JSON.parse(localStorage.getItem(this.k.settings) || '{}'); } catch (e) { return {}; }
    }
    buildState() {
      const rows = {}; TABLES.forEach(t => { rows[t.name] = new Map(this.server[t.name]); });
      for (const op of this.outbox.values()) { if (op.op === 'upsert') rows[op.t].set(op.id, op.row); else rows[op.t].delete(op.id); }
      return stateFromRows(rows, this.localSettings(), this.appSettings, { ageStatus: this.ageStatus, under16: this.under16 });
    }
    rebuild(why) {
      const st = this.buildState();
      this.Store.replaceState(st, why);
      this.shadow = computeRows(this.Store.raw());
      if (this.role === 'staff') this.refreshLeaderboardSoon();
    }
    rebuildSoon() { clearTimeout(this.rebuildTimer); this.rebuildTimer = setTimeout(() => this.rebuild('realtime'), 120); }

    /* ---------- realtime ---------- */
    subscribe() {
      try {
        const ch = this.client.channel('wct-sync');
        TABLES.forEach(t => ch.on('postgres_changes', { event: '*', schema: 'public', table: t.name }, p => this.onRemote(t, p)));
        ch.subscribe(status => {
          if (status === 'SUBSCRIBED') {
            if (this.subscribedOnce) this.refetch('reconnect');   // catch anything missed while disconnected
            this.subscribedOnce = true; this.setStatus({ realtime: 'on' });
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') this.setStatus({ realtime: 'off' });
        });
        this.channel = ch;
      } catch (e) { console.warn('Realtime unavailable; using refresh on focus', e); }
    }
    onRemote(t, p) {
      const pk = pkOf(t), m = this.server[t.name];
      const type = p.eventType || p.type;
      if (type === 'DELETE') {
        const id = p.old && p.old[pk];
        if (id === undefined || id === null) { this.refetch('delete-event'); return; }
        m.delete(String(id));
      } else if (p.new && p.new[pk] !== undefined) {
        if (live(t, p.new)) m.set(String(p.new[pk]), p.new); else m.delete(String(p.new[pk]));   // soft-deleted elsewhere
      }
      this.lastRemoteAt = Date.now();
      this.rebuildSoon();
    }

    /* ---------- writing ---------- */
    save(state /*, change */) {
      try { localStorage.setItem(this.k.settings, JSON.stringify(state.settings || {})); } catch (e) { /* ignore */ }
      if (this.readOnly) return;
      let now = computeRows(state);
      let changed = 0, refused = 0;
      if (this.scoreOnly) {
        // Keep the server's version of everything except score entries and checklist check-offs (done /
        // done date / sub-boxes of an existing item, Oct 2026); anything else changed on this device is
        // dropped (never sent; the database would refuse it) and the screen is rebuilt.
        const keep = new Map();
        for (const [k, v] of this.shadow) if (v.t !== 'score_entries') keep.set(k, v);
        for (const [k, v] of now) {
          if (v.t === 'score_entries') keep.set(k, v);
          else {
            const old = this.shadow.get(k);
            if (old && old.json !== v.json && v.t === 'checklist_items' && checkOffOnly(old.row, v.row)) keep.set(k, v);
            else if (!old || old.json !== v.json) refused++;
          }
        }
        for (const [k, v] of this.shadow) if (v.t !== 'score_entries' && !now.has(k)) refused++;
        now = keep;
      }
      for (const [k, v] of now) {
        const old = this.shadow.get(k);
        if (!old || old.json !== v.json) { this.outbox.set(k, { op: 'upsert', t: v.t, id: v.id, row: v.row, seq: ++this.seq }); changed++; }
      }
      for (const [k, v] of this.shadow) if (!now.has(k)) { this.outbox.set(k, { op: 'delete', t: v.t, id: v.id, seq: ++this.seq }); changed++; }
      this.shadow = now;
      if (refused) {
        this.failures.push({ at: new Date().toISOString(), table: 'local', message: 'Administrators can mark attendance, points and checklist check-offs only (' + refused + ' other change' + (refused === 1 ? '' : 's') + ' not saved)' });
        if (global.UI && global.UI.toast) global.UI.toast('Administrators can mark attendance, points and checklist check-offs only. That change was not saved.', { type: 'error' });
        this.rebuildSoon();
      }
      if (!changed) return;
      this.persistOutbox();
      this.setStatus({ state: 'saving' });
      this.scheduleFlush(30);
    }
    /** Load this tab's queue, plus queues left behind by closed tabs of the same person (no heartbeat for 20 s). */
    adoptOutboxes(includeOwn) {
      let adopted = 0;
      try {
        Object.keys(localStorage).filter(k => k.startsWith(this.k.outboxPrefix)).forEach(k => {
          const own = k === this.k.outbox; if (own && !includeOwn) return;
          let v = null; try { v = JSON.parse(localStorage.getItem(k)); } catch (e) { v = null; }
          if (!v) { localStorage.removeItem(k); return; }
          const ops = Array.isArray(v) ? v : v.ops || [];
          if (!own && v.at && Date.now() - v.at < 20000) return;      // that tab is still open
          ops.forEach(o => { const key = keyOf(o.t, o.id); if (!this.outbox.has(key)) { o.seq = ++this.seq; this.outbox.set(key, o); adopted++; } });
          if (!own) localStorage.removeItem(k);
        });
      } catch (e) { /* ignore */ }
      if (adopted && !includeOwn) { this.persistOutbox(); this.rebuild('adopted'); this.scheduleFlush(50); }
      return adopted;
    }
    persistOutbox() {
      try {
        if (!this.outbox.size) { localStorage.removeItem(this.k.outbox); return; }
        localStorage.setItem(this.k.outbox, JSON.stringify({ at: Date.now(), ops: Array.from(this.outbox.values()).map(o => ({ op: o.op, t: o.t, id: o.id, row: o.row })) }));
      }
      catch (e) { console.error('Could not persist the outbox', e); this.setStatus({ error: 'This device is out of storage space; keep this tab open until changes upload.' }); }
    }
    scheduleFlush(ms) { if (this.mfaStopped) return; clearTimeout(this.flushTimer); this.flushTimer = setTimeout(() => this.flush(), ms || 0); }
    scheduleRetry(fn) {
      if (this.mfaStopped) return;
      clearTimeout(this.retryTimer);
      const ms = BACKOFF[Math.min(this.retryIdx, BACKOFF.length - 1)]; this.retryIdx++;
      this.status.retryAt = Date.now() + ms;
      this.retryTimer = setTimeout(fn || (() => this.flush()), ms);
    }
    retryNow() { this.retryIdx = 0; clearTimeout(this.retryTimer); this.flush(); if (this.status.fromCache) this.refetch('retry'); }

    async flush() {
      if (this.flushing) { this.flushAgain = true; return; }
      if (!this.outbox.size) { if (this.status.state !== 'error' && !this.status.fromCache) this.setStatus({ state: 'synced', lastSync: new Date().toISOString() }); return; }
      if (global.navigator && global.navigator.onLine === false) { this.setStatus({ state: 'offline' }); return; }
      if (this.mfaStopped) return;
      this.flushing = true; this.setStatus({ state: 'saving' });
      let hadPermanent = false;
      try {
        if (await this.mfaBlocked(false)) throw this.mfaError();
        const ops = Array.from(this.outbox.values()).sort((a, b) => a.seq - b.seq);
        for (const t of TABLES) {
          const ups = ops.filter(o => o.t === t.name && o.op === 'upsert');
          for (let i = 0; i < ups.length; i += CHUNK) hadPermanent = (await this.sendUpsert(t, ups.slice(i, i + CHUNK))) || hadPermanent;
        }
        for (const t of TABLES.slice().reverse()) {
          const dels = ops.filter(o => o.t === t.name && o.op === 'delete');
          for (let i = 0; i < dels.length; i += CHUNK) hadPermanent = (await this.sendDelete(t, dels.slice(i, i + CHUNK))) || hadPermanent;
        }
        this.retryIdx = 0;
        this.persistOutbox();
        if (!this.outbox.size) this.setStatus({ state: hadPermanent ? 'error' : 'synced', lastSync: new Date().toISOString(), error: hadPermanent ? this.status.error : null });
        if (hadPermanent) this.refetch('after-error');
      } catch (e) {
        this.persistOutbox();
        if (e.kind === 'mfa') { this.mfaNeeded(); return; }
        if (e.kind === 'auth') { try { await this.client.auth.refreshSession(); } catch (x) { /* ignore */ } }
        this.setStatus({ state: 'offline' });
        this.scheduleRetry();
      } finally {
        this.flushing = false;
        this.emitStatus();
        if (this.flushAgain) { this.flushAgain = false; this.scheduleFlush(0); }
        else if (this.outbox.size && this.status.state === 'saving') this.scheduleFlush(0);
      }
    }
    /** Returns true if something was rejected permanently. Throws on network/auth trouble. */
    async sendUpsert(t, chunk) {
      if (this.scoreOnly && t.name === 'checklist_items') return this.sendCheckOffs(t, chunk);
      const { error, status } = await this.client.from(t.name).upsert(chunk.map(o => o.row), { onConflict: pkOf(t) });
      if (error) {
        const kind = classify(error, status);
        if (kind !== 'permanent') { const e = new Error(error.message); e.kind = kind; throw e; }
        if (error.code === '42501' && await this.mfaBlocked(true)) throw this.mfaError();   // keep it queued
        if (chunk.length > 1) { let bad = false; for (const o of chunk) bad = (await this.sendUpsert(t, [o])) || bad; return bad; }
        this.drop(chunk[0], error); return true;
      }
      const at = Date.now();
      chunk.forEach(o => {
        const k = keyOf(t.name, o.id);
        this.server[t.name].set(o.id, o.row); this.recent.set(k, { at, row: o.row });
        if (this.outbox.get(k) === o) this.outbox.delete(k);
      });
      this.emitStatus();
      return false;
    }
    /** Administrator check-offs: a plain UPDATE of done / done_date / sub_done (an upsert would need insert
     *  rights, which administrators don't have). The database refuses any other column (wct_checklist_guard). */
    async sendCheckOffs(t, chunk) {
      let bad = false;
      for (const o of chunk) {
        const { data, error, status } = await this.client.from(t.name).update({ done: o.row.done, done_date: o.row.done_date, sub_done: o.row.sub_done }).eq('id', o.id).select('id');
        if (error) {
          const kind = classify(error, status);
          if (kind !== 'permanent') { const e = new Error(error.message); e.kind = kind; throw e; }
          this.drop(o, error); bad = true; continue;
        }
        if (!data || !data.length) { this.drop(o, { code: '42501', message: 'check-off not allowed' }); bad = true; continue; }
        const k = keyOf(t.name, o.id);
        this.server[t.name].set(o.id, Object.assign({}, this.server[t.name].get(o.id) || {}, o.row)); this.recent.set(k, { at: Date.now(), row: this.server[t.name].get(o.id) });
        if (this.outbox.get(k) === o) this.outbox.delete(k);
      }
      this.emitStatus();
      return bad;
    }
    async sendDelete(t, chunk) {
      const pk = pkOf(t);
      const ids = chunk.map(o => (pk === 'level' ? Number(o.id) : o.id));
      // Soft-delete tables: "delete" is an update (only the owner may really delete; nothing is lost).
      const q = this.client.from(t.name);
      const { data, error, status } = await (t.soft ? q.update({ deleted_at: new Date().toISOString() }) : q.delete()).in(pk, ids).select(pk);
      if (error) {
        const kind = classify(error, status);
        if (kind !== 'permanent') { const e = new Error(error.message); e.kind = kind; throw e; }
        if (error.code === '42501' && await this.mfaBlocked(true)) throw this.mfaError();
        chunk.forEach(o => this.drop(o, error)); return true;
      }
      const gone = new Set((data || []).map(r => String(r[pk])));
      if (chunk.some(o => !gone.has(o.id) && this.server[t.name].has(o.id)) && await this.mfaBlocked(true)) throw this.mfaError();
      const at = Date.now(); let bad = false;
      chunk.forEach(o => {
        const k = keyOf(t.name, o.id);
        // RLS makes a forbidden delete silently match 0 rows: if the row still exists, say so.
        if (!gone.has(o.id) && this.server[t.name].has(o.id)) { bad = true; this.drop(o, { code: '42501', message: 'delete not allowed' }); return; }
        this.server[t.name].delete(o.id); this.recent.set(k, { at, row: null });
        if (this.outbox.get(k) === o) this.outbox.delete(k);
      });
      this.emitStatus();
      return bad;
    }
    drop(op, error) {
      const k = keyOf(op.t, op.id);
      if (this.outbox.get(k) === op) this.outbox.delete(k);
      const msg = friendly(error);
      this.failures.push({ at: new Date().toISOString(), table: op.t, id: op.id, op: op.op, code: error && error.code, message: msg });
      console.warn('Change rejected by the server', op.t, op.id, error);
      this.setStatus({ error: 'A change was not saved: ' + msg + ' The screen now shows what is on the server.' });
      this.listeners.forEach(fn => { try { fn(this.status, { rejected: op, message: msg }); } catch (e) { /* ignore */ } });
    }

    /* ---------- staff leaderboard (RPC; staff can't read other people's scores) ---------- */
    async fetchLeaderboard(month) {
      const { data, error } = await this.client.rpc('wct_leaderboard', { p_month: month });
      if (error) throw error;
      this.leaderboard[month] = data || [];
      return this.leaderboard[month];
    }
    refreshLeaderboardSoon() {
      clearTimeout(this.lbTimer);
      this.lbTimer = setTimeout(() => Object.keys(this.leaderboard).forEach(m => this.fetchLeaderboard(m).then(() => this.Store.replaceState(this.Store.raw(), 'leaderboard')).catch(() => {})), 400);
    }

    /* ---------- offline cache ---------- */
    writeCache() {
      try {
        const rows = {}; TABLES.forEach(t => { rows[t.name] = Array.from(this.server[t.name].values()); });
        localStorage.setItem(this.k.cache, JSON.stringify({ at: new Date().toISOString(), rows, appSettings: this.appSettings }));
      } catch (e) { try { localStorage.removeItem(this.k.cache); } catch (x) { /* ignore */ } }
    }
    readCache() { try { return JSON.parse(localStorage.getItem(this.k.cache) || 'null'); } catch (e) { return null; } }
    clearCache() { try { localStorage.removeItem(this.k.cache); } catch (e) { /* ignore */ } }
    /** Sign-out / idle sign-out: forget everything this browser cached (cached dataset, per-device
     *  settings, entered-by history). Unsent changes are kept only if keepOutbox (the user chose to). */
    wipeLocal(keepOutbox) { CloudAdapter.wipeLocal(this.user && this.user.id, keepOutbox); }
    static wipeLocal(userId, keepOutbox) {
      try {
        Object.keys(localStorage).forEach(k => {
          const mine = !userId || k.endsWith(':' + userId) || k.includes(':' + userId + ':');
          if (k === 'wct-cloud-settings') localStorage.removeItem(k);
          else if (/^wct-cloud-(cache|profile):/.test(k) && mine) localStorage.removeItem(k);
          else if (/^wct-cloud-outbox:/.test(k) && mine && !keepOutbox) localStorage.removeItem(k);
        });
      } catch (e) { /* ignore */ }
    }
  }

  global.WCTCloud = { CloudAdapter, TABLES, TABLE, SOFT, stateFromRows, computeRows, rowsByTable, classify, friendly, keyOf, checkOffOnly };
})(window);
