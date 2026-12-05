/*
 * Owner-only Users screen (#/settings/users) and audit log viewer (#/settings/audit).
 * Inviting: the browser calls the `invite-user` Edge Function (it holds the service key on the
 * server, checks the caller is the owner, sends the Supabase invite email and records the role).
 * If that function isn't deployed, the invite is still saved (user_invites) and the screen tells the
 * owner to send the email from the Supabase dashboard; the role/staff link applies automatically
 * when the person accepts (database trigger). Role changes are enforced by RLS + a trigger.
 */
(function (global) {
  'use strict';
  const U = global.U, UI = global.UI, S = global.Store, App = global.App;
  const A = App.actions, icon = UI.icon, esc = U.esc;
  const ROLE_OPTS = [{ value: 'staff', label: 'Staff (own page only)' }, { value: 'head_instructor', label: 'Head instructor' },
    { value: 'administrator', label: 'Administrator (attendance & points)' }, { value: 'owner', label: 'Owner' }, { value: 'disabled', label: 'No access (disabled)' }];
  // Head instructor school assignment (staff data policy): owner only, enforced by wct_profile_guard.
  const SCHOOL_OPTS = [{ value: '', label: 'Not assigned' }, { value: 'Inverness', label: 'Inverness' }, { value: 'Hoover', label: 'Hoover' }, { value: 'Inverness,Hoover', label: 'Both schools' }];
  const schoolsKey = list => ['Inverness', 'Hoover'].filter(x => (list || []).includes(x)).join(',');
  const NOT_TRACKED = 'Administrators are full-time and not tracked: they have no staff profile, points or attendance of their own.';
  const US = App.usersState = { loaded: false, loading: false, users: [], invites: [], error: '' };
  const client = () => App.ctx.client;

  App.loadUsers = async function () {
    if (US.loading) return; US.loading = true;
    try {
      const [u, i] = await Promise.all([client().rpc('wct_list_users'), client().from('user_invites').select('*').order('invited_at', { ascending: false })]);
      if (u.error) throw u.error; if (i.error) throw i.error;
      US.users = u.data || []; US.invites = i.data || []; US.error = ''; US.loaded = true;
    } catch (e) { US.error = WCTCloud.classify(e, e.status) === 'transient' ? 'Can\'t reach the server. Users can only be managed online.' : (e.message || String(e)); }
    US.loading = false;
    if (App.route.name === 'settings' && App.route.id === 'users') App.render();
  };

  const staffOpts = sel => '<option value="">— not linked —</option>' + UI.options(S.listStaff().map(s => ({ value: s.id, label: s.name })), sel || '');
  const fmtWhen = t => t ? esc(U.fmtDateTime(t)) : '<span class="muted">never</span>';

  App.usersView = function () {
    let h = '<a class="back-link" href="#/settings">' + icon('chevL') + 'More</a>';
    if (!App.can('users')) return h + UI.empty('users', 'Owner only', 'Only the owner can manage users.');
    if (!US.loaded && !US.loading && !US.error) App.loadUsers();
    h += '<div class="page-head"><div><h1>Users &amp; invites</h1><p class="muted">Who can sign in, and what they can do. There is no public sign-up: people get in only by invite.</p></div>' +
      '<button class="btn ghost" data-action="users-refresh">' + icon('restore') + 'Refresh</button></div>';
    h += '<section class="card" id="invite-card"><header class="card-head"><h3>' + icon('plus') + 'Invite someone</h3></header>' +
      '<div class="form-row"><label class="field"><span>Email</span><input id="inv-email" type="email" autocomplete="off" placeholder="name@example.com"></label>' +
      '<label class="field"><span>Name shown on entries</span><input id="inv-name" maxlength="60" placeholder="e.g. Mr. Smith"></label></div>' +
      '<div class="form-row"><label class="field"><span>Role</span><select id="inv-role">' + UI.options(ROLE_OPTS.slice(0, 4), 'staff') + '</select></label>' +
      '<label class="field" id="inv-staff-field"><span>Staff profile <em>(required for staff)</em></span><select id="inv-staff">' + staffOpts('') + '</select></label></div>' +
      '<p class="muted small"><b>Staff</b> see only their own profile, checklist, points, streak and the leaderboard. <b>Head instructors</b> score and manage checklists for everyone; notes, reviews and staff phone/email only for the school(s) you assign them below. They can\'t see birth dates, delete staff, edit templates or milestones, or manage users. <b>Administrators</b> (full-time, not tracked, no staff profile) mark attendance, add or void points and check off checklist items; they can\'t write notes or reviews, see phone, email or birth dates, change schedules, staff, checklist items, templates or roles, or see the audit log. Everyone except staff must set up 2-step login.</p>' +
      '<div class="btn-row end"><button class="btn primary" data-action="user-invite" id="inv-send">' + icon('msg') + 'Send invite</button></div></section>';
    if (US.error) return h + '<div class="callout warn">' + icon('alert') + '<div>' + esc(US.error) + '</div></div>';
    if (!US.loaded) return h + '<p class="muted">Loading users…</p>';
    h += '<section class="card" id="users-list"><header class="card-head"><h3>' + icon('users') + 'Accounts</h3><span class="muted small">' + US.users.length + '</span></header>' +
      '<div class="table-wrap"><table class="users-table"><thead><tr><th>Name</th><th>Role</th><th>Staff profile</th><th>Last sign-in</th></tr></thead><tbody>' +
      US.users.map(u => {
        const self = u.id === App.me.id;
        return '<tr data-user="' + esc(u.id) + '"><td><b>' + esc(u.display_name || '') + '</b>' + (self ? ' <span class="tiny-tag">you</span>' : '') + '<br><span class="muted small">' + esc(u.email) + (u.confirmed ? '' : ' · invite not accepted yet') + '</span>' +
          '<br><button class="link-btn" data-action="user-rename" data-id="' + esc(u.id) + '">Rename</button></td>' +
          '<td><select id="ur-' + esc(u.id) + '" data-change="user-role" data-id="' + esc(u.id) + '" aria-label="Role for ' + esc(u.email) + '">' + UI.options(ROLE_OPTS, u.role) + '</select>' +
            (u.role === 'head_instructor' ? '<label class="field inline small"><span>School</span><select id="usc-' + esc(u.id) + '" data-change="user-schools" data-id="' + esc(u.id) + '" aria-label="School for ' + esc(u.email) + '">' + UI.options(SCHOOL_OPTS, schoolsKey(u.schools)) + '</select></label>' +
              (schoolsKey(u.schools) ? '' : '<br><span class="muted small">Not assigned: sees no notes, reviews or contacts</span>') : '') + '</td>' +
          '<td>' + (u.role === 'administrator' ? '<span class="muted small" title="' + esc(NOT_TRACKED) + '">Not tracked (no staff profile)</span>'
            : '<select id="usf-' + esc(u.id) + '" data-change="user-staff" data-id="' + esc(u.id) + '" aria-label="Staff profile for ' + esc(u.email) + '">' + staffOpts(u.staff_id) + '</select>') + '</td>' +
          '<td class="small">' + fmtWhen(u.last_sign_in_at) + '</td></tr>';
      }).join('') + '</tbody></table></div></section>';
    const pending = US.invites.filter(i => !US.users.some(u => u.email.toLowerCase() === i.email));
    h += '<section class="card" id="invites-list"><header class="card-head"><h3>' + icon('msg') + 'Invites waiting for an account</h3><span class="muted small">' + pending.length + '</span></header>' +
      (pending.length ? '<ul class="plain-list">' + pending.map(i => '<li class="ov-item"><span class="grow"><b>' + esc(i.email) + '</b> · ' + esc((ROLE_OPTS.find(r => r.value === i.role) || {}).label || i.role) + (i.staff_id ? ' · ' + esc(App.staffName(i.staff_id)) : '') + '<br><span class="muted small">Saved ' + esc(U.fmtDateTime(i.invited_at)) + '. Send the email from Supabase › Authentication › Users › Invite user if it wasn\'t sent automatically.</span></span>' +
        '<button class="icon-btn sm" data-action="invite-delete" data-email="' + esc(i.email) + '" aria-label="Remove invite for ' + esc(i.email) + '">' + icon('trash') + '</button></li>').join('') + '</ul>' : '<p class="muted empty-inline">None.</p>') + '</section>';
    h += '<p class="muted small center foot-note">To remove someone completely, set them to “No access”, or delete the user in Supabase › Authentication › Users.</p>';
    return h;
  };

  A['users-refresh'] = () => { US.loaded = false; US.error = ''; App.loadUsers(); App.render(); };

  A['user-invite'] = async () => {
    const v = id => document.getElementById(id);
    const email = v('inv-email').value.trim().toLowerCase(), name = v('inv-name').value.trim(), role = v('inv-role').value;
    const staff_id = role === 'administrator' ? null : (v('inv-staff').value || null);   // administrators are never linked to a staff row
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { v('inv-email').classList.add('invalid'); v('inv-email').focus(); return; }
    if (role === 'staff' && !staff_id) { v('inv-staff').classList.add('invalid'); v('inv-staff').focus(); UI.toast('Pick which staff profile this login belongs to.', { type: 'error' }); return; }
    const btn = v('inv-send'); btn.disabled = true; btn.textContent = 'Sending…';
    const display_name = name || (staff_id ? App.staffName(staff_id) : email.split('@')[0]);
    const body = { email, role, staff_id, display_name, redirect_to: global.Auth.redirectUrl() };
    let sent = false, why = '', existing = false;
    try {
      const r = await client().functions.invoke('invite-user', { body });
      if (!r.error && r.data && r.data.ok) { sent = true; existing = !!r.data.existing; }
      else why = (r.data && r.data.error) || (r.error && r.error.message) || '';
    } catch (e) { why = e.message; }
    if (!sent) {
      // Fallback: record the invite so the role applies when they accept a dashboard invite.
      const { error } = await client().from('user_invites').upsert({ email, role, staff_id, display_name }, { onConflict: 'email' });
      if (error) { btn.disabled = false; btn.textContent = 'Send invite'; UI.toast(esc(WCTCloud.friendly(error)), { type: 'error', ms: 8000 }); return; }
    }
    US.loaded = false; App.loadUsers();
    if (sent) UI.toast(existing ? '<b>' + esc(email) + '</b> already has an account; their role is updated.' : 'Invite emailed to <b>' + esc(email) + '</b>');
    else UI.openModal({ title: 'Invite saved. One more step', size: 'small',
      body: '<p>The automatic invite email isn\'t set up' + (why ? ' (' + esc(why) + ')' : '') + ', so send it from Supabase:</p><ol class="steps-ol"><li>Open <b>supabase.com › your project › Authentication › Users</b>.</li><li>Click <b>Add user › Send invitation</b>.</li><li>Enter <b>' + esc(email) + '</b> and send.</li></ol>' +
        '<p class="muted small">When they accept, they\'re automatically set up as <b>' + esc((ROLE_OPTS.find(r => r.value === role) || {}).label) + '</b>' + (staff_id ? ' linked to <b>' + esc(App.staffName(staff_id)) + '</b>' : '') + '.</p>',
      footer: '<button class="btn primary" data-close>OK</button>' });
  };

  async function updateProfile(id, patch, okMsg) {
    const { error } = await client().from('profiles').update(patch).eq('id', id);
    if (error) UI.toast(esc(WCTCloud.friendly(error)) + (error.message && /owner/i.test(error.message) ? ' (' + esc(error.message) + ')' : ''), { type: 'error', ms: 8000 });
    else UI.toast(okMsg);
    US.loaded = false; App.loadUsers();
  }
  A['user-role'] = async el => {
    const u = US.users.find(x => x.id === el.dataset.id); if (!u) return;
    const role = el.value;
    if (role === 'staff' && !u.staff_id) { UI.toast('Link a staff profile first, then set the role to Staff.', { type: 'error' }); el.value = u.role; return; }
    if (u.id === App.me.id && role !== 'owner' && !await UI.confirmDlg({ title: 'Change your own role?', danger: true, ok: 'Change', message: 'You will lose owner access as soon as you reload.' })) { el.value = u.role; return; }
    if (role === 'administrator' && u.staff_id && !await UI.confirmDlg({ title: 'Make ' + esc(u.display_name || u.email) + ' an administrator?', ok: 'Make administrator',
      message: NOT_TRACKED + ' Their link to the staff profile <b>' + esc(App.staffName(u.staff_id)) + '</b> is removed (the staff profile and its history stay).' })) { el.value = u.role; return; }
    if (role === 'disabled' && u.role !== 'disabled' && u.staff_id) {
      // Departure: record the last day (phone + email and the login are deleted automatically 6 months later).
      const st = S.getStaff(u.staff_id);
      const day = await UI.confirmDlg({ title: 'Remove access for ' + esc(u.display_name || u.email) + '?', ok: 'Remove access',
        message: 'They can no longer sign in. Their points, attendance and history stay.<br><br>Their phone and email on <b>' + esc(App.staffName(u.staff_id)) + '</b> and this login are deleted automatically 6 months after their last day.',
        date: { label: 'Last day', value: (st && st.lastDay) || U.todayYmd(), max: U.todayYmd() } });
      if (!day) { el.value = u.role; return; }
      if (st) S.updateStaff(u.staff_id, { lastDay: day });
    }
    updateProfile(u.id, role === 'administrator' ? { role, staff_id: null } : { role }, 'Role updated for <b>' + esc(u.email) + '</b>');
  };
  A['user-schools'] = el => {
    const u = US.users.find(x => x.id === el.dataset.id); if (!u) return;
    const schools = el.value ? el.value.split(',') : [];
    updateProfile(u.id, { schools }, 'School updated for <b>' + esc(u.email) + '</b>' + (schools.length ? '' : ' (not assigned: no notes, reviews or contacts)'));
  };
  A['user-staff'] = el => {
    const u = US.users.find(x => x.id === el.dataset.id); if (!u) return;
    if (!el.value && u.role === 'staff') { UI.toast('A staff login must stay linked. Change the role first.', { type: 'error' }); el.value = u.staff_id || ''; return; }
    if (el.value && u.role === 'administrator') { UI.toast(NOT_TRACKED, { type: 'error' }); el.value = ''; return; }
    updateProfile(u.id, { staff_id: el.value || null }, 'Staff link updated for <b>' + esc(u.email) + '</b>');
  };
  A['user-rename'] = el => {
    const u = US.users.find(x => x.id === el.dataset.id); if (!u) return;
    UI.openModal({ title: 'Rename', subtitle: esc(u.email), size: 'small',
      body: '<label class="field"><span>Name shown on entries</span><input id="ren-name" maxlength="60" value="' + esc(u.display_name || '') + '" autofocus></label>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="ren-save">Save</button>',
      onMount: m => m.querySelector('#ren-save').addEventListener('click', () => { const n = m.querySelector('#ren-name').value.trim(); if (!n) return; UI.closeModal(); updateProfile(u.id, { display_name: n }, 'Saved. Takes effect on their next sign-in.'); }) });
  };
  A['invite-delete'] = async el => {
    const email = el.dataset.email;
    if (!await UI.confirmDlg({ title: 'Remove this invite?', message: esc(email) + ' won\'t get access if they accept an old invite email (they\'d sign in with no access).', ok: 'Remove', danger: true })) return;
    const { error } = await client().from('user_invites').delete().eq('email', email);
    if (error) UI.toast(esc(WCTCloud.friendly(error)), { type: 'error' }); else UI.toast('Invite removed');
    US.loaded = false; App.loadUsers();
  };
  document.addEventListener('change', e => {
    if (e.target && e.target.id === 'inv-role') {
      const f = document.getElementById('inv-staff-field'); if (!f) return;
      const adm = e.target.value === 'administrator', sel = f.querySelector('select');
      f.querySelector('em').textContent = e.target.value === 'staff' ? '(required for staff)' : adm ? '(not tracked: administrators have no staff profile)' : '(optional)';
      sel.disabled = adm; if (adm) sel.value = '';
    }
  });

  /* ==================================================================== */
  /* AUDIT LOG (owner only, read-only)                                     */
  /* ==================================================================== */
  // Every write to the database is recorded by a trigger (public.audit_log): who (account, role,
  // email), when, which table/row, and before/after (only the changed fields for edits).
  const AUDIT_TYPES = [
    { value: 'points', label: 'Points & attendance', tables: ['score_entries'] },
    { value: 'schedule', label: 'Schedule', tables: ['shifts', 'schedule_overrides'] },
    { value: 'staff', label: 'Staff profiles, levels & checklists', tables: ['staff', 'staff_private', 'level_history', 'checklist_items', 'milestone_awards'] },
    { value: 'notes', label: 'Notes & reviews', tables: ['notes', 'reviews'] },
    { value: 'users', label: 'Users & roles', tables: ['profiles', 'user_invites'] },
    { value: 'settings', label: 'Templates, milestones & settings', tables: ['checklist_templates', 'milestones', 'app_settings', 'wct_security'] },
  ];
  const TABLE_LABEL = { score_entries: 'Points', shifts: 'Weekly shift', schedule_overrides: 'Date change', staff: 'Staff profile', staff_private: 'Private notes',
    level_history: 'Level history', checklist_items: 'Checklist item', milestone_awards: 'Milestone perk', notes: 'Note', reviews: 'Review', profiles: 'User account',
    user_invites: 'Invite', checklist_templates: 'Checklist template', milestones: 'Milestone', app_settings: 'Setting', wct_security: 'Security switch' };
  const AUDIT_PAGE = 200;
  const AL = App.auditState = { rows: [], loading: false, loaded: false, done: false, error: '', people: null, f: { from: '', to: '', who: '', type: '', staff: '' } };

  async function loadAudit(more) {
    if (AL.loading) return; AL.loading = true;
    if (!more) { AL.rows = []; AL.done = false; }
    try {
      if (!AL.people) { const u = await client().rpc('wct_list_users'); AL.people = u.error ? [] : (u.data || []); }
      let q = client().from('audit_log').select('*');
      const f = AL.f;
      if (f.from) q = q.gte('at', new Date(f.from + 'T00:00:00').toISOString());
      if (f.to) q = q.lt('at', new Date(U.addDays(f.to, 1) + 'T00:00:00').toISOString());
      if (f.who === '_system') q = q.is('actor', null); else if (f.who) q = q.eq('actor', f.who);
      const ty = AUDIT_TYPES.find(t => t.value === f.type); if (ty) q = q.in('table_name', ty.tables);
      const r = await q.order('id', { ascending: false }).range(AL.rows.length, AL.rows.length + AUDIT_PAGE - 1);
      if (r.error) throw r.error;
      AL.rows = AL.rows.concat(r.data || []); AL.done = (r.data || []).length < AUDIT_PAGE; AL.error = ''; AL.loaded = true;
    } catch (e) { AL.error = WCTCloud.classify(e, e.status) === 'transient' ? 'Can\'t reach the server. The audit log is only available online.' : (e.message || String(e)); }
    AL.loading = false;
    if (App.route.name === 'settings' && App.route.id === 'audit') App.render();
  }
  App.loadAudit = loadAudit;

  const rowOf = r => r.new_row || r.old_row || {};
  /** Which staff member a change is about (for the "About" filter and the description). */
  function staffOf(r) {
    const x = rowOf(r);
    if (r.table_name === 'staff') return r.row_pk;
    if (x.staff_id) return x.staff_id;
    if (r.table_name === 'score_entries') { const sc = (S.raw().scores || []).find(e => e.id === r.row_pk); return sc ? sc.staffId : ''; }
    return '';
  }
  function whoOf(r) {
    if (!r.actor) return { name: 'System / SQL editor', sub: '' };
    const p = (AL.people || []).find(u => u.id === r.actor);
    return { name: p ? (p.display_name || p.email) : (r.actor_email || 'Removed account'), sub: (p ? p.email : r.actor_email || '') };
  }
  function verbOf(r) {
    if (r.action === 'INSERT') return 'added';
    if (r.action === 'DELETE') return 'permanently deleted';
    const n = r.new_row || {}, o = r.old_row || {};
    if (r.table_name === 'score_entries' && 'deleted' in n) return n.deleted ? 'voided' : 'restored';
    if ('deleted_at' in n) return n.deleted_at ? 'deleted' : 'restored';
    if ('archived' in n) return n.archived ? 'archived' : 'unarchived';
    if (r.table_name === 'profiles' && 'role' in n) return 'changed role ' + (o.role || '?') + ' → ' + n.role + ' for';
    return 'changed';
  }
  function subjectOf(r) {
    const x = rowOf(r); const sid = staffOf(r);
    const name = sid ? App.staffName(sid) : '';
    if (r.table_name === 'score_entries') {
      const sc = (S.raw().scores || []).find(e => e.id === r.row_pk) || {};
      const reason = x.reason || sc.reason || '', pts = x.points !== undefined ? x.points : sc.points, date = x.date || sc.date || '';
      return [name, reason, pts !== undefined && pts !== null ? U.fmtPts(Number(pts)) : '', date ? U.fmtDateShort(date) : ''].filter(Boolean).join(' · ');
    }
    if (r.table_name === 'profiles') { const p = (AL.people || []).find(u => u.id === r.row_pk); return p ? (p.display_name || p.email) + ' (' + p.email + ')' : (x.email || r.row_pk); }
    if (r.table_name === 'user_invites') return r.row_pk;
    if (r.table_name === 'app_settings') return r.row_pk;
    if (r.table_name === 'checklist_templates') return S.LEVELS[Number(r.row_pk)] || r.row_pk;
    if (r.table_name === 'milestones') return (x.perk || '') + (x.points !== undefined ? ' · ' + x.points + ' pts' : '');
    return name || r.row_pk;
  }
  const SKIP = ['updated_at', 'created_at'];
  const fmtVal = v => { if (v === null || v === undefined || v === '') return '—'; const t = typeof v === 'object' ? JSON.stringify(v) : String(v); return esc(t); };   // full value; .audit-changes wraps long text (no ellipsis)
  function changesOf(r) {
    const o = r.old_row || {}, n = r.new_row || {};
    if (r.action === 'UPDATE') return Object.keys(n).filter(k => !SKIP.includes(k)).map(k => '<li><span class="muted">' + esc(k.replace(/_/g, ' ')) + ':</span> ' + fmtVal(o[k]) + ' → <b>' + fmtVal(n[k]) + '</b></li>').join('');
    const src = r.action === 'INSERT' ? n : o;
    return Object.keys(src).filter(k => !SKIP.includes(k) && src[k] !== null && src[k] !== '' && !(Array.isArray(src[k]) && !src[k].length))
      .map(k => '<li><span class="muted">' + esc(k.replace(/_/g, ' ')) + ':</span> ' + (r.action === 'INSERT' ? '<b>' + fmtVal(src[k]) + '</b>' : '<s>' + fmtVal(src[k]) + '</s>') + '</li>').join('');
  }

  App.auditView = function () {
    let h = '<a class="back-link" href="#/settings">' + icon('chevL') + 'More</a>';
    if (!App.can('auditLog')) return h + UI.empty('list', 'Owner only', 'Only the owner can see the audit log.');
    if (!AL.loaded && !AL.loading && !AL.error) loadAudit(false);
    const f = AL.f;
    h += '<div class="page-head"><div><h1>Audit log</h1><p class="muted">Every change anyone makes: who, when, what, and before → after. Read-only; nobody can edit or delete it from the app.</p></div>' +
      '<button class="btn ghost" data-action="audit-refresh">' + icon('restore') + 'Refresh</button></div>';
    const people = (AL.people || []).slice().sort((a, b) => String(a.display_name || a.email).localeCompare(String(b.display_name || b.email)));
    h += '<div class="toolbar card audit-filters">' +
      '<label class="field inline"><span>Done by</span><select id="au-who" data-change="audit-filter" data-key="who">' + UI.options([{ value: '', label: 'Anyone' }].concat(people.map(p => ({ value: p.id, label: (p.display_name || p.email) + ' · ' + ((global.Auth && global.Auth.ROLE_LABEL[p.role]) || p.role) }))).concat([{ value: '_system', label: 'System / SQL editor' }]), f.who) + '</select></label>' +
      '<label class="field inline"><span>About</span><select id="au-staff" data-change="audit-filter" data-key="staff">' + UI.options([{ value: '', label: 'Any staff member' }].concat(S.listStaff({ includeArchived: true }).map(s => ({ value: s.id, label: s.name + (s.archived ? ' (archived)' : '') }))), f.staff) + '</select></label>' +
      '<label class="field inline"><span>Type</span><select id="au-type" data-change="audit-filter" data-key="type">' + UI.options([{ value: '', label: 'All changes' }].concat(AUDIT_TYPES), f.type) + '</select></label>' +
      '<label class="field inline"><span>From</span><input type="date" id="au-from" value="' + esc(f.from) + '" data-change="audit-filter" data-key="from"></label>' +
      '<label class="field inline"><span>To</span><input type="date" id="au-to" value="' + esc(f.to) + '" data-change="audit-filter" data-key="to"></label>' +
      ((f.who || f.staff || f.type || f.from || f.to) ? '<button class="btn ghost sm" data-action="audit-clear">Clear filters</button>' : '') +
    '</div>';
    if (AL.error) return h + '<div class="callout warn">' + icon('alert') + '<div>' + esc(AL.error) + '</div></div>';
    if (!AL.loaded) return h + '<p class="muted">Loading the audit log…</p>';
    const rows = f.staff ? AL.rows.filter(r => staffOf(r) === f.staff) : AL.rows;
    h += '<section class="card" id="audit-list"><header class="card-head"><h3>' + icon('list') + 'Changes</h3><span class="muted small">' + rows.length + (f.staff ? ' about ' + esc(App.staffName(f.staff)) + ' in the latest ' + AL.rows.length : '') + (AL.done ? '' : ' · more available') + '</span></header>';
    h += rows.length ? '<ul class="audit-list">' + rows.map(r => {
      const w = whoOf(r);
      const cat = TABLE_LABEL[r.table_name] || r.table_name;
      return '<li class="audit-item" data-audit="' + esc(String(r.id)) + '"><div class="audit-top"><span class="audit-when">' + esc(U.fmtDateTime(r.at)) + '</span>' +
        '<span class="audit-who"><b>' + esc(w.name) + '</b>' + (r.actor_role ? ' <span class="tiny-tag">' + esc((global.Auth && global.Auth.ROLE_LABEL[r.actor_role]) || r.actor_role) + '</span>' : '') + '</span></div>' +
        '<div class="audit-what">' + esc(verbOf(r)) + ' <span class="tiny-tag">' + esc(cat) + '</span> ' + esc(subjectOf(r)) + '</div>' +
        '<details class="audit-details"><summary>' + (r.action === 'UPDATE' ? 'Before → after' : r.action === 'INSERT' ? 'What was added' : 'What was deleted') + '</summary><ul class="audit-changes">' + changesOf(r) + '</ul>' +
        '<p class="muted small">Row ' + esc(r.table_name) + ' / ' + esc(r.row_pk || '') + (w.sub ? ' · ' + esc(w.sub) : '') + '</p></details></li>';
    }).join('') + '</ul>' : '<p class="muted empty-inline">No changes match these filters' + (AL.done ? '' : ' in the entries loaded so far') + '.</p>';
    if (!AL.done) h += '<div class="btn-row center"><button class="btn ghost" data-action="audit-more"' + (AL.loading ? ' disabled' : '') + '>' + (AL.loading ? 'Loading…' : 'Load ' + AUDIT_PAGE + ' more') + '</button></div>';
    h += '</section>';
    h += '<p class="muted small center foot-note">Sign-ins and 2-step login events are kept by Supabase (Authentication › Logs), not here.</p>';
    return h;
  };
  A['audit-filter'] = el => { AL.f[el.dataset.key] = el.value; if (el.dataset.key !== 'staff') { AL.loaded = false; AL.error = ''; loadAudit(false); } App.render(); };
  A['audit-clear'] = () => { AL.f = { from: '', to: '', who: '', type: '', staff: '' }; AL.loaded = false; AL.error = ''; loadAudit(false); App.render(); };
  A['audit-refresh'] = () => { AL.loaded = false; AL.error = ''; AL.people = null; loadAudit(false); App.render(); };
  A['audit-more'] = () => { loadAudit(true); App.render(); };
})(window);
