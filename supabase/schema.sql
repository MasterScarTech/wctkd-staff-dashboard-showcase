-- =====================================================================================
-- World Class Staff Dashboard: database schema for Supabase (Postgres 15+).
--
-- Run in the Supabase SQL editor (or psql) BEFORE seed.sql. Safe to run again: every
-- statement is idempotent (create if not exists / create or replace / drop-then-create
-- for policies and triggers). It never drops tables or data. (Hardening release: private profile
-- notes move from public.staff.notes to the admin-only staff_private table; on existing databases
-- the old column stays but is kept blank by a trigger.)
--
-- Roles (public.profiles.role):
--   owner            everything, including users, templates, milestones, deleting staff
--   head_instructor  score, notes, reviews, checklists, schedule for everyone;
--                    cannot delete staff, edit templates/milestones/settings, or manage users
--   administrator    full-time, NOT tracked (login only, no staff row, never scored): marks
--                    attendance and adds/voids points (score_entries) for tracked staff; reads the
--                    roster/schedule; no notes, reviews, private notes, staff/schedule edits,
--                    templates, users or audit log. Only the owner assigns/revokes it.
--   staff            read-only: their own staff row, checklist, scores, reviews, feedback
--                    notes, shifts and perks; leaderboard through wct_leaderboard()
--   disabled         signed in but sees nothing (default for anyone not invited)
--   (mfa_required)   effective role of an owner/head instructor/administrator who hasn't entered their 2-step
--                    code while public.wct_security.mfa_enforced is on: sees nothing
-- Row Level Security enforces all of this in the database, not just in the UI.
-- =====================================================================================

set check_function_bodies = off;
set client_min_messages = warning;

-- ---------- tables ------------------------------------------------------------------

create table if not exists public.staff (
  id            text primary key,
  name          text not null check (length(trim(name)) > 0),
  schools       text[] not null default '{}',
  level         smallint check (level between 0 and 4),          -- null = Unassigned
  level_since   date,
  birth_date    date,
  under16       boolean,                                         -- RETIRED Oct 7 2026: always null (see wct_under16_status)
  phone         text not null default '',
  email         text not null default '',
  archived      boolean not null default false,
  archived_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Private profile notes (admin-only). Kept OUT of public.staff so a staff login can never read
-- them through its own staff row (security item #7). One row per staff member with notes.
create table if not exists public.staff_private (
  staff_id      text primary key references public.staff(id) on delete cascade,
  notes         text not null default '',
  updated_at    timestamptz not null default now()
);

-- Migration for databases created before the hardening release (fresh installs never have the
-- column): move any notes from public.staff.notes into staff_private and keep the old column
-- permanently BLANK. A browser still running the previous app version may keep sending `notes`
-- with a staff row; the trigger below redirects it into staff_private instead of failing the save.
-- (Optional later cleanup, once every browser has reloaded: alter table public.staff drop column notes;)
create or replace function public.wct_staff_notes_private() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.notes, '') <> '' then update public.staff set notes = notes where id = new.id; end if;  -- runs the UPDATE branch
    return null;
  end if;
  if coalesce(new.notes, '') <> '' then
    insert into public.staff_private (staff_id, notes) values (new.id, new.notes)
      on conflict (staff_id) do update set notes = excluded.notes;
    new.notes := '';
  end if;
  return new;
end $$;
revoke all on function public.wct_staff_notes_private() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'staff' and column_name = 'notes') then
    insert into public.staff_private (staff_id, notes)
      select id, notes from public.staff where coalesce(notes, '') <> ''
      on conflict (staff_id) do update set notes = excluded.notes;
    update public.staff set notes = '' where coalesce(notes, '') <> '';
    drop trigger if exists wct_staff_notes_private_upd on public.staff;
    drop trigger if exists wct_staff_notes_private_ins on public.staff;
    create trigger wct_staff_notes_private_upd before update on public.staff for each row execute function public.wct_staff_notes_private();
    create trigger wct_staff_notes_private_ins after insert on public.staff for each row execute function public.wct_staff_notes_private();
  end if;
end $$;

create table if not exists public.level_history (
  id          text primary key,
  staff_id    text not null references public.staff(id) on delete cascade,
  level       smallint check (level between 0 and 4),
  from_level  smallint check (from_level between 0 and 4),
  date        date not null,
  by          text not null default '',
  ts          timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);
create index if not exists level_history_staff_idx on public.level_history(staff_id);

create table if not exists public.shifts (
  id          text primary key,
  staff_id    text not null references public.staff(id) on delete cascade,
  school      text not null check (school in ('Inverness', 'Hoover')),
  dow         smallint not null check (dow between 0 and 6),
  start_time  text not null default '',
  end_time    text not null default '',
  role        text not null default '',
  valid_from  date,
  valid_to    date,
  updated_at  timestamptz not null default now()
);
create index if not exists shifts_staff_idx on public.shifts(staff_id);

create table if not exists public.schedule_overrides (
  id          text primary key,
  date        date not null,
  staff_id    text not null references public.staff(id) on delete cascade,
  school      text not null check (school in ('Inverness', 'Hoover')),
  type        text not null check (type in ('add', 'off')),
  start_time  text not null default '',
  end_time    text not null default '',
  role        text not null default '',
  updated_at  timestamptz not null default now()
);
create index if not exists schedule_overrides_staff_idx on public.schedule_overrides(staff_id);
create index if not exists schedule_overrides_date_idx on public.schedule_overrides(date);

-- Every point change. Nothing is ever hard-deleted by the app: "delete" and "undo" set
-- deleted = true (the undo flag) and keep who/when/why, so the audit trail is complete.
create table if not exists public.score_entries (
  id               text primary key,
  date             date not null,
  staff_id         text not null references public.staff(id) on delete cascade,
  school           text not null default '',
  type             text not null check (type in ('showed','late','noshow_cover','noshow','missed_meeting','made_meeting','special_event','covered','adjust')),
  points           numeric(7,2) not null default 0,
  reason           text not null default '',
  note             text not null default '',
  entered_by       text not null default '',          -- display name shown in the app
  entered_by_user  uuid default auth.uid(),           -- the signed-in account (set by trigger)
  ts               timestamptz not null default now(),
  linked_id        text,                              -- no-show <-> cover partner entry
  cover_staff_id   text references public.staff(id) on delete set null,
  covered_for_id   text references public.staff(id) on delete set null,
  deleted          boolean not null default false,    -- undo / void flag
  deleted_by       text,
  deleted_at       timestamptz,
  delete_reason    text,
  updated_at       timestamptz not null default now()
);
create index if not exists score_entries_staff_idx on public.score_entries(staff_id);
create index if not exists score_entries_date_idx on public.score_entries(date);
create index if not exists score_entries_cover_staff_idx on public.score_entries(cover_staff_id);   -- FK covering indexes (advisor, Oct 2026)
create index if not exists score_entries_covered_for_idx on public.score_entries(covered_for_id);

create table if not exists public.notes (
  id          text primary key,
  date        date not null,
  staff_id    text not null references public.staff(id) on delete cascade,
  school      text not null default '',
  shift       text not null default '',
  kind        text not null default 'shift' check (kind in ('shift', 'feedback')),
  author      text not null default '',
  text        text not null check (length(trim(text)) > 0),
  ts          timestamptz not null default now(),
  edited_at   timestamptz,
  created_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);
create index if not exists notes_staff_idx on public.notes(staff_id);

create table if not exists public.reviews (
  id          text primary key,
  staff_id    text not null references public.staff(id) on delete cascade,
  month       text not null check (month ~ '^\d{4}-\d{2}$'),
  teaching    smallint not null check (teaching between 1 and 5),
  energy      smallint not null check (energy between 1 and 5),
  leadership  smallint not null check (leadership between 1 and 5),
  comment     text not null default '',
  reviewer    text not null default '',
  ts          timestamptz not null default now(),
  edited_at   timestamptz,
  created_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);
create index if not exists reviews_staff_idx on public.reviews(staff_id);

-- One row per checklist sheet (0 = Assistant Instructor in Development ... 3 = Senior).
-- items = [{ "id": "dev-white", "title": "...", "details": ["line", ...] }, ...]
create table if not exists public.checklist_templates (
  level       smallint primary key check (level between 0 and 3),
  overview    text not null default '',
  note        text not null default '',
  items       jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  updated_at  timestamptz not null default now()
);

-- Each person's own copy of checklist groups, with their check marks.
create table if not exists public.checklist_items (
  id                text primary key,
  staff_id          text not null references public.staff(id) on delete cascade,
  text              text not null,
  details           jsonb not null default '[]'::jsonb check (jsonb_typeof(details) = 'array'),
  sub_done          jsonb not null default '[]'::jsonb check (jsonb_typeof(sub_done) = 'array'),
  done              boolean not null default false,
  done_date         date,
  sort_order        integer not null default 0,
  archived_at       timestamptz,
  archived_level    smallint,
  source            text not null default 'custom' check (source in ('template', 'custom')),
  sheet             smallint,
  template_item_id  text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists checklist_items_staff_idx on public.checklist_items(staff_id);

create table if not exists public.milestones (
  id          text primary key,
  points      numeric(7,2) not null default 0,
  perk        text not null default '',
  updated_at  timestamptz not null default now()
);

create table if not exists public.milestone_awards (
  id            text primary key,
  staff_id      text not null references public.staff(id) on delete cascade,
  milestone_id  text not null references public.milestones(id) on delete cascade,
  date          date not null,
  by            text not null default '',
  ts            timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists milestone_awards_staff_idx on public.milestone_awards(staff_id);
create index if not exists milestone_awards_milestone_idx on public.milestone_awards(milestone_id);

-- Shared settings (key/value). Per-device settings (school filter etc.) stay in the browser.
create table if not exists public.app_settings (
  key         text primary key,
  value       jsonb not null default 'null'::jsonb,
  updated_at  timestamptz not null default now()
);

-- Signed-in accounts -> role and (for staff) which staff member they are.
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null default '',
  display_name  text not null default '',
  role          text not null default 'disabled' check (role in ('owner', 'head_instructor', 'administrator', 'staff', 'disabled')),
  staff_id      text references public.staff(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Who the owner has invited. When that email signs up / accepts the invite, the
-- handle_new_user trigger creates their profile with this role and staff link.
create table if not exists public.user_invites (
  email         text primary key check (email = lower(trim(email)) and position('@' in email) > 1),
  role          text not null check (role in ('owner', 'head_instructor', 'administrator', 'staff')),
  staff_id      text references public.staff(id) on delete set null,
  display_name  text not null default '',
  invited_by    uuid default auth.uid(),
  invited_at    timestamptz not null default now(),
  accepted_at   timestamptz
);
create index if not exists profiles_staff_idx on public.profiles(staff_id);          -- FK covering indexes (advisor, Oct 2026)
create index if not exists user_invites_staff_idx on public.user_invites(staff_id);

-- Roles (administrator release, Oct 6 2026). 'administrator' = full-time office/admin login that
-- marks attendance and adds/removes points for tracked (part-time) staff. Administrators are NOT
-- tracked: a login-only profile with no staff row (staff_id must stay null), so they can never be
-- scored and never appear in rosters or leaderboards. Only the owner can assign or revoke the role
-- (wct_profile_guard + owner-only user_invites). Re-runnable: constraints are dropped and re-added.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('owner', 'head_instructor', 'administrator', 'staff', 'disabled'));
alter table public.profiles drop constraint if exists profiles_administrator_untracked;
alter table public.profiles add constraint profiles_administrator_untracked
  check (role <> 'administrator' or staff_id is null);
alter table public.user_invites drop constraint if exists user_invites_role_check;
alter table public.user_invites add constraint user_invites_role_check
  check (role in ('owner', 'head_instructor', 'administrator', 'staff'));
alter table public.user_invites drop constraint if exists user_invites_administrator_untracked;
alter table public.user_invites add constraint user_invites_administrator_untracked
  check (role <> 'administrator' or staff_id is null);

-- Security switches, readable only through security-definer functions (no client access at all).
-- mfa_enforced: when true, owner/head_instructor/administrator accounts must have completed their 2-step code
-- (JWT aal = 'aal2') or the database treats them as having no access (see wct_role()).
-- Turn ON (after the owner has enrolled an authenticator in the app), in the SQL editor:
--   update public.wct_security set mfa_enforced = true;
create table if not exists public.wct_security (
  id            boolean primary key default true check (id),
  mfa_enforced  boolean not null default false,
  updated_at    timestamptz not null default now()
);
insert into public.wct_security (id) values (true) on conflict (id) do nothing;

-- ===== Staff data policy release (Oct 6 2026, Staff-Data-and-Device-Policy.md) =====================
-- Contact details and birth dates move OUT of public.staff into their own tables so the database can
-- give each role exactly what the policy table allows (RLS is per row, so per-column rules need
-- separate tables):
--   staff_contact (phone, email): owner; head instructors for staff at THEIR school(s); the staff
--                                 member themself. Administrators: none.
--   staff_birth   (birth_date):   owner (full date) and the staff member themself. Head instructors and
--                                 administrators get only an eligibility status (wct_age_status()).
-- The old public.staff phone/email/birth_date columns stay (older browsers may still send them) but are
-- kept permanently BLANK by wct_staff_policy(); values that existed were copied here first.
create table if not exists public.staff_contact (
  staff_id    text primary key references public.staff(id) on delete cascade,
  phone       text not null default '',
  email       text not null default '',
  updated_at  timestamptz not null default now()
);
create table if not exists public.staff_birth (
  staff_id    text primary key references public.staff(id) on delete cascade,
  birth_date  date,
  updated_at  timestamptz not null default now()
);
-- Last day (departure). Set when someone is archived or their login is set to No access (defaults to
-- today when not given). Contact details AND the person's login are deleted automatically 6 months after
-- it (wct_purge_departed_contacts, daily pg_cron job). Points/attendance/checklist/audit history stays.
alter table public.staff add column if not exists last_day date;
-- Head instructor school assignment (owner-only; enforced by wct_profile_guard). Empty = unassigned:
-- an unassigned head instructor sees NO notes, reviews, private notes or contact details.
alter table public.profiles add column if not exists schools text[] not null default '{}';
alter table public.profiles drop constraint if exists profiles_schools_check;
alter table public.profiles add constraint profiles_schools_check check (schools <@ array['Inverness', 'Hoover']::text[]);
-- Email reminders (U4): strictly opt-in. OFF for everyone by default; only the person themself can
-- turn it on (wct_profile_guard). Backfill: everyone existing is OFF.
alter table public.profiles add column if not exists email_reminders boolean not null default false;
alter table public.profiles alter column email_reminders set default false;
alter table public.profiles add column if not exists email_reminders_at timestamptz;
-- (Adding the column with default false backfilled every existing profile to false at release, Oct 6 2026.)

-- Email sender settings. sending_enabled is the MASTER KILL SWITCH: while false nothing is ever sent
-- (the cron tick doesn't even call the sender). Shipped OFF. Turn on (SQL editor) only when the owner says so:
--   update public.wct_email_settings set sending_enabled = true;
-- hourly_cap: hard cap on reminder emails per rolling hour (queue holds the rest); never above 25, so
-- reminders stay under the 30/hour budget of the Gmail sender.
create table if not exists public.wct_email_settings (
  id               boolean primary key default true check (id),
  sending_enabled  boolean not null default false,
  hourly_cap       integer not null default 25 check (hourly_cap between 0 and 25),
  updated_at       timestamptz not null default now()
);
insert into public.wct_email_settings (id) values (true) on conflict (id) do nothing;

-- Outgoing reminder emails (queue + log). Filled by triggers / the shift-reminder job for OPTED-IN staff
-- only; drained by the send-email-reminders edge function (hard cap per hour). Rows older than 30 days
-- are removed by the daily retention job. Feedback emails never contain note text.
create table if not exists public.email_outbox (
  id          bigserial primary key,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('shift_day_before', 'shift_2h', 'marked_late', 'new_feedback')),
  dedupe_key  text not null unique,
  ref_table   text,
  ref_id      text,
  subject     text not null,
  body        text not null,
  not_before  timestamptz not null default now(),
  expires_at  timestamptz not null,
  status      text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'dry_run', 'skipped', 'expired', 'failed')),
  attempts    integer not null default 0,
  last_error  text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index if not exists email_outbox_status_idx on public.email_outbox(status, not_before);
create index if not exists email_outbox_profile_idx on public.email_outbox(profile_id);

-- One-time move of any legacy contact/birth values (none existed at release; kept for other copies).
insert into public.staff_contact (staff_id, phone, email)
  select id, coalesce(phone, ''), coalesce(email, '') from public.staff where coalesce(phone, '') <> '' or coalesce(email, '') <> ''
  on conflict (staff_id) do nothing;
insert into public.staff_birth (staff_id, birth_date)
  select id, birth_date from public.staff where birth_date is not null
  on conflict (staff_id) do nothing;

-- Soft delete (audit release): these rows are never really removed by the app. "Delete" sets
-- deleted_at (deleted_by is stamped by a trigger); staff never see such rows; only the owner can
-- hard-delete (SQL editor or the owner's backup restore). Restoring = set deleted_at back to null.
do $$
declare t text;
begin
  foreach t in array array['notes','reviews','checklist_items','level_history','shifts','schedule_overrides','milestone_awards']
  loop
    execute format('alter table public.%I add column if not exists deleted_at timestamptz', t);
    execute format('alter table public.%I add column if not exists deleted_by uuid', t);
  end loop;
end $$;

-- Audit log: append-only history of every change (who, role, table, row, before/after; for updates
-- only the changed columns). Written by a SECURITY DEFINER trigger; the owner can read it; nobody
-- can insert, edit or delete rows through the API, and the wct_audit_append_only trigger (below the
-- audit trigger) refuses UPDATE / DELETE / TRUNCATE for EVERY role, postgres and service_role included.
-- The only way around it is the owner-run SQL in DEPLOY.md § 11 that disables that trigger.
create table if not exists public.audit_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  actor       uuid default auth.uid(),
  actor_role  text,
  table_name  text not null,
  row_pk      text,
  action      text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_row     jsonb,
  new_row     jsonb
);
-- actor_email (administrator release): who did it, kept even if that account is later removed.
alter table public.audit_log add column if not exists actor_email text;
create index if not exists audit_log_at_idx on public.audit_log(at desc);
create index if not exists audit_log_table_pk_idx on public.audit_log(table_name, row_pk);

-- ---------- helper functions (security definer: read profiles without RLS recursion) --

-- Effective role. Admins without a completed 2-step code get 'mfa_required' (no data access)
-- while public.wct_security.mfa_enforced is on.
create or replace function public.wct_role() returns text
  language sql stable security definer set search_path = public as $$
  select case
           when r.role in ('owner', 'head_instructor', 'administrator')
            and coalesce((select w.mfa_enforced from public.wct_security w where w.id), false)
            and coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2'
           then 'mfa_required'
           else r.role
         end
    from (select coalesce((select p.role from public.profiles p where p.id = auth.uid()), 'none') as role) r;
$$;

-- What the app needs to decide whether to ask for / require the 2-step code.
create or replace function public.wct_security_status() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'mfa_enforced', coalesce((select w.mfa_enforced from public.wct_security w where w.id), false),
    'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'),
    'role', coalesce((select p.role from public.profiles p where p.id = auth.uid()), 'none'),
    'effective_role', public.wct_role());
$$;

create or replace function public.wct_staff_id() returns text
  language sql stable security definer set search_path = public as $$
  select p.staff_id from public.profiles p where p.id = auth.uid() and p.role = 'staff';
$$;

create or replace function public.wct_is_admin() returns boolean
  language sql stable security definer set search_path = public as $$
  select public.wct_role() in ('owner', 'head_instructor');
$$;

create or replace function public.wct_is_owner() returns boolean
  language sql stable security definer set search_path = public as $$
  select public.wct_role() = 'owner';
$$;

create or replace function public.wct_is_member() returns boolean
  language sql stable security definer set search_path = public as $$
  select public.wct_role() in ('owner', 'head_instructor', 'administrator', 'staff');
$$;

-- Administrator release: who may mark attendance / add, void and undo points (score_entries),
-- and who may read the roster those screens need (staff, schedule, levels, checklists, awards).
-- Owner + head instructors + administrators. Administrators get nothing else (see DEPLOY.md).
create or replace function public.wct_can_score() returns boolean
  language sql stable security definer set search_path = public as $$
  select public.wct_role() in ('owner', 'head_instructor', 'administrator');
$$;

create or replace function public.wct_can_read_roster() returns boolean
  language sql stable security definer set search_path = public as $$
  select public.wct_role() in ('owner', 'head_instructor', 'administrator');
$$;

-- Staff data policy (Oct 6 2026). Today's date at the schools (America/Chicago).
create or replace function public.wct_today() returns date
  language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Chicago')::date;
$$;

-- Schools the caller may see notes/reviews/contacts for: owner = both; head instructor = the schools
-- the owner assigned to their account (none until assigned); everyone else = none.
create or replace function public.wct_my_schools() returns text[]
  language sql stable security definer set search_path = public as $$
  select case public.wct_role()
           when 'owner' then array['Inverness', 'Hoover']::text[]
           when 'head_instructor' then coalesce((select p.schools from public.profiles p where p.id = auth.uid()), '{}'::text[])
           else '{}'::text[]
         end;
$$;

-- May the caller see/edit notes, reviews, private notes and contact details of this staff member?
-- Owner: everyone. Head instructor: staff who work at one of the head instructor's assigned schools.
create or replace function public.wct_school_ok(p_staff_id text) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.wct_is_owner()
      or (public.wct_role() = 'head_instructor'
          and exists (select 1 from public.staff s where s.id = p_staff_id and s.schools && public.wct_my_schools()));
$$;

-- Who may check items off staff checklists: owner, head instructors and administrators (administrators:
-- check marks only, wct_checklist_guard). Staff can never mark items, not even their own.
create or replace function public.wct_can_check() returns boolean
  language sql stable security definer set search_path = public as $$
  select public.wct_role() in ('owner', 'head_instructor', 'administrator');
$$;

-- ---------- triggers ------------------------------------------------------------------

create or replace function public.wct_touch() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['staff','staff_private','level_history','shifts','schedule_overrides','score_entries','notes','reviews',
                           'checklist_templates','checklist_items','milestones','milestone_awards','app_settings','profiles','wct_security',
                           'staff_contact','staff_birth','wct_email_settings']
  loop
    execute format('drop trigger if exists wct_touch on public.%I', t);
    execute format('create trigger wct_touch before update on public.%I for each row execute function public.wct_touch()', t);
  end loop;
end $$;

-- Stamp the signed-in account on new score entries; never let it be changed afterwards.
create or replace function public.wct_score_stamp() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.entered_by_user := auth.uid(); end if;
  else
    new.entered_by_user := old.entered_by_user;
  end if;
  return new;
end $$;
drop trigger if exists wct_score_stamp on public.score_entries;
create trigger wct_score_stamp before insert or update on public.score_entries
  for each row execute function public.wct_score_stamp();

-- Score entries are never edited by head instructors or administrators: they void (deleted = true) and enter a new
-- one. Un-voiding (the app's Undo) is allowed for 15 minutes. The owner (and the SQL editor) keep
-- full control.
create or replace function public.wct_score_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.wct_is_owner() then return new; end if;
  if (new.date, new.staff_id, coalesce(new.school, ''), new.type, new.points, coalesce(new.reason, ''), coalesce(new.note, ''),
      new.linked_id, new.cover_staff_id, new.covered_for_id, date_trunc('milliseconds', new.ts))
     is distinct from
     (old.date, old.staff_id, coalesce(old.school, ''), old.type, old.points, coalesce(old.reason, ''), coalesce(old.note, ''),
      old.linked_id, old.cover_staff_id, old.covered_for_id, date_trunc('milliseconds', old.ts)) then
    raise exception 'Only the owner can edit a saved score entry. Void it and enter a new one.' using errcode = '42501';
  end if;
  if old.deleted and not new.deleted and (old.deleted_at is null or old.deleted_at < now() - interval '15 minutes') then
    raise exception 'Only the owner can restore a voided entry after 15 minutes.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists wct_score_guard on public.score_entries;
create trigger wct_score_guard before update on public.score_entries
  for each row execute function public.wct_score_guard();

-- Who soft-deleted a row (set by the server, can't be forged by the client).
create or replace function public.wct_soft_delete_stamp() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then new.deleted_by := auth.uid(); end if;
  if new.deleted_at is not null and old.deleted_at is not null then new.deleted_by := old.deleted_by; end if;
  if new.deleted_at is null then new.deleted_by := null; end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['notes','reviews','checklist_items','level_history','shifts','schedule_overrides','milestone_awards']
  loop
    execute format('drop trigger if exists wct_soft_delete_stamp on public.%I', t);
    execute format('create trigger wct_soft_delete_stamp before update on public.%I for each row execute function public.wct_soft_delete_stamp()', t);
  end loop;
end $$;

-- Audit trigger (AFTER, so it records what was actually stored).
create or replace function public.wct_audit() returns trigger
  language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; pk text; oc jsonb; nc jsonb;
begin
  -- The retention job (no signed-in user) writes its own redacted audit entry instead of the raw values.
  if auth.uid() is null and current_setting('wct.skip_audit', true) = 'on' then return null; end if;
  o := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  pk := coalesce(n, o) ->> coalesce(tg_argv[0], 'id');
  if tg_op = 'UPDATE' then   -- keep only the columns that changed (updated_at ignored)
    select coalesce(jsonb_object_agg(k, o -> k), '{}'::jsonb), coalesce(jsonb_object_agg(k, n -> k), '{}'::jsonb) into oc, nc
      from jsonb_object_keys(n) k where k <> 'updated_at' and (o -> k) is distinct from (n -> k);
    if nc = '{}'::jsonb then return null; end if;
    o := oc; n := nc;
  end if;
  -- Staff phone/email values are never written to the (append-only) log: it records THAT they were set or
  -- changed ("[hidden]"; blank stays blank). The values live only in staff_contact, so the 6-month deletion
  -- removes them completely without ever editing an audit row.
  if tg_table_name = 'staff_contact' then
    o := case when o is null then null else o
           || case when coalesce(o ->> 'phone', '') <> '' then '{"phone": "[hidden]"}'::jsonb else '{}'::jsonb end
           || case when coalesce(o ->> 'email', '') <> '' then '{"email": "[hidden]"}'::jsonb else '{}'::jsonb end end;
    n := case when n is null then null else n
           || case when coalesce(n ->> 'phone', '') <> '' then '{"phone": "[hidden]"}'::jsonb else '{}'::jsonb end
           || case when coalesce(n ->> 'email', '') <> '' then '{"email": "[hidden]"}'::jsonb else '{}'::jsonb end end;
  end if;
  insert into public.audit_log (actor_role, actor_email, table_name, row_pk, action, old_row, new_row)
  select p.role, coalesce(nullif(p.email, ''), auth.jwt() ->> 'email'), tg_table_name, pk, tg_op, o, n
    from (select (select x.role from public.profiles x where x.id = auth.uid()) as role,
                 (select x.email from public.profiles x where x.id = auth.uid()) as email) p;
  return null;
end $$;
do $$
declare r record;
begin
  for r in select * from (values
      ('staff', 'id'), ('staff_private', 'staff_id'), ('level_history', 'id'), ('shifts', 'id'),
      ('schedule_overrides', 'id'), ('score_entries', 'id'), ('notes', 'id'), ('reviews', 'id'),
      ('checklist_templates', 'level'), ('checklist_items', 'id'), ('milestones', 'id'),
      ('milestone_awards', 'id'), ('app_settings', 'key'), ('profiles', 'id'), ('user_invites', 'email'),
      ('wct_security', 'id'), ('staff_contact', 'staff_id'), ('staff_birth', 'staff_id'), ('wct_email_settings', 'id')) as t(tbl, pk)
  loop
    execute format('drop trigger if exists wct_audit on public.%I', r.tbl);
    execute format('create trigger wct_audit after insert or update or delete on public.%I for each row execute function public.wct_audit(%L)', r.tbl, r.pk);
  end loop;
end $$;

-- APPEND-ONLY audit log (Oct 6 2026): refuses UPDATE, DELETE and TRUNCATE for every role, including
-- postgres and service_role. ENABLE ALWAYS so it also fires with session_replication_role = replica.
-- No bypass setting; the only way around it is the owner-run SQL in DEPLOY.md § 11 (disable trigger,
-- one deliberate change, re-enable, all in one transaction). Nothing in the app, the retention job or
-- the tests updates or deletes audit rows.
create or replace function public.wct_audit_append_only() returns trigger
  language plpgsql set search_path = '' as $$
begin
  raise exception 'The audit log is append-only: % refused (see DEPLOY.md section 11)', tg_op using errcode = '42501';
end $$;
drop trigger if exists wct_audit_append_only on public.audit_log;
create trigger wct_audit_append_only before update or delete on public.audit_log
  for each row execute function public.wct_audit_append_only();
drop trigger if exists wct_audit_no_truncate on public.audit_log;
create trigger wct_audit_no_truncate before truncate on public.audit_log
  for each statement execute function public.wct_audit_append_only();
alter table public.audit_log enable always trigger wct_audit_append_only;
alter table public.audit_log enable always trigger wct_audit_no_truncate;

-- Profiles guard: only the owner (or the SQL editor / service role, where auth.uid() is
-- null) may change role, staff link or email. There must always be at least one owner.
create or replace function public.wct_profile_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.email_reminders := false; new.email_reminders_at := null;   -- strictly opt-in: never on at creation
    if new.role <> 'head_instructor' then new.schools := '{}'; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if auth.uid() is not null and not public.wct_is_owner()
       and (new.role is distinct from old.role or new.staff_id is distinct from old.staff_id
            or new.email is distinct from old.email or new.id is distinct from old.id) then
      raise exception 'Only the owner can change roles or staff links' using errcode = '42501';
    end if;
    -- Head instructor school assignment: owner only (the SQL editor too).
    if auth.uid() is not null and not public.wct_is_owner() and new.schools is distinct from old.schools then
      raise exception 'Only the owner can assign schools' using errcode = '42501';
    end if;
    if new.role <> 'head_instructor' then new.schools := '{}'; end if;
    -- Email reminders are strictly opt-in: only the person themself can turn them ON (not the owner,
    -- not the SQL editor). Anyone allowed to edit the profile (or the one-click link) can turn them off.
    if new.email_reminders and not coalesce(old.email_reminders, false) and auth.uid() is distinct from new.id then
      raise exception 'Only the person themselves can turn on email reminders' using errcode = '42501';
    end if;
    if new.email_reminders is distinct from old.email_reminders then new.email_reminders_at := now(); end if;
    if new.role = 'administrator' then new.staff_id := null; end if;   -- administrators are never tracked staff
    if old.role = 'owner' and new.role <> 'owner'
       and not exists (select 1 from public.profiles where role = 'owner' and id <> old.id) then
      raise exception 'There must always be at least one owner' using errcode = '23514';
    end if;
    if new.role = 'staff' and new.staff_id is null then
      raise exception 'A staff login must be linked to a staff member' using errcode = '23514';
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    -- HARD GUARD (the owner, Oct 6 2026): an account with role owner is never deleted, by anyone or any job.
    -- Deleting the login (auth.users) cascades here, so this also stops auth user deletion of an owner.
    if old.role = 'owner' then
      raise exception 'Owner accounts can never be deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  return new;
end $$;
drop trigger if exists wct_profile_guard on public.profiles;
create trigger wct_profile_guard before insert or update or delete on public.profiles
  for each row execute function public.wct_profile_guard();

-- Departure: moving a staff login to No access records their last day (today unless the owner already
-- set one); giving them access again clears it so the 6-month contact deletion never hits a returning
-- staffer.
create or replace function public.wct_profile_departure() returns trigger
  language plpgsql security definer set search_path = public as $$
declare sid text := coalesce(new.staff_id, old.staff_id);
begin
  if sid is null then return null; end if;
  if new.role = 'disabled' and old.role <> 'disabled' then
    update public.staff set last_day = coalesce(last_day, public.wct_today()) where id = sid and last_day is null;
  elsif new.role = 'staff' and old.role = 'disabled' then
    update public.staff set last_day = null where id = sid and last_day is not null;
  end if;
  return null;
end $$;
drop trigger if exists wct_profile_departure on public.profiles;
create trigger wct_profile_departure after update of role on public.profiles
  for each row execute function public.wct_profile_departure();

-- ---------- under 16: live from staff_birth (Oct 7 2026, approved by the owner 6:42 PM CT) ----------
-- Replaces the static staff.under16 boolean. Computed from staff_birth.birth_date against wct_today()
-- (America/Chicago), or an explicit date for tests. Missing birth date = null ("Not set"), never false.
-- The birth date itself never leaves the database: callers only get staff_id + true/false/null.
--   owner ........................ every staff row
--   head instructor / administrator every staff row they can read
--   staff ........................ their own row only (they can already read their own birth date)
--   EXACT birthday for everyone (the owner, Oct 7 2026, 6:56 PM CT): false from the 16th birthday on. This flag only;
--   the month-only age-eligibility rule in wct_age_status (Oct 6) is separate and unchanged.
--   no access / anon ............. nothing
-- p_on (a test/what-if date) is only accepted from the owner or a direct database session (no JWT), so a
-- head/administrator can't probe dates to find a birthday.
create or replace function public.wct_under16_at(p_birth date, p_on date, p_month_only boolean default false)
returns boolean
  language sql immutable set search_path = '' as $$
  select case when p_birth is null or p_on is null then null
              when p_month_only then p_on < (date_trunc('month', p_birth + interval '16 years') + interval '1 month')::date
              else p_on < (p_birth + interval '16 years')::date end;
$$;

create or replace function public.wct_under16_status(p_on date default null)
returns table (staff_id text, under16 boolean)
  language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.wct_role();
  v_me text := public.wct_staff_id();
  v_direct boolean := auth.uid() is null;      -- database session / service role (no signed-in user)
  v_on date := public.wct_today();
begin
  if p_on is not null then
    if not v_direct and v_role is distinct from 'owner' then
      raise exception 'Only the owner can check under 16 on another date.' using errcode = '42501';
    end if;
    v_on := p_on;
  end if;
  return query
    select s.id,
           public.wct_under16_at(b.birth_date, v_on, false)   -- exact for every role (Oct 7 2026, 6:56 PM CT)
      from public.staff s
      left join public.staff_birth b on b.staff_id = s.id
     where v_direct or public.wct_can_read_roster() or (v_me is not null and s.id = v_me)
     order by s.id;
end $$;

-- Retire the static column without breaking older app versions (they still send under16 on every staff
-- save): the column stays, but it is nullable, has no default and wct_staff_policy() forces it to null on
-- every insert/update, so nobody can store a value in it. Same compatibility approach as staff.notes.
alter table public.staff alter column under16 drop not null;
alter table public.staff alter column under16 drop default;
comment on column public.staff.under16 is
  'RETIRED Oct 7 2026: always null (forced by wct_staff_policy). Under 16 is live: public.wct_under16_status().';

revoke all on function public.wct_under16_at(date, date, boolean) from public, anon, authenticated;
revoke all on function public.wct_under16_status(date) from public, anon;
grant execute on function public.wct_under16_status(date) to authenticated;

-- public.staff policy trigger: legacy phone/email/birth_date columns stay blank and the retired under16
-- column stays null (the data lives in
-- staff_contact / staff_birth with their own access rules); archiving records the last day (today unless
-- given); un-archiving clears it unless a new one is given in the same change.
create or replace function public.wct_staff_policy() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.phone := ''; new.email := ''; new.birth_date := null; new.under16 := null;
  if tg_op = 'UPDATE' then
    if new.archived and not old.archived and new.last_day is null then new.last_day := public.wct_today(); end if;
    if not new.archived and old.archived and new.last_day is not distinct from old.last_day then new.last_day := null; end if;
  elsif new.archived and new.last_day is null then
    new.last_day := public.wct_today();
  end if;
  return new;
end $$;
drop trigger if exists wct_staff_policy on public.staff;
create trigger wct_staff_policy before insert or update on public.staff
  for each row execute function public.wct_staff_policy();
-- One-time (and idempotent): clear the stale static under-16 values (audited like any other change).
update public.staff set under16 = null where under16 is not null;

-- Checklists (Oct 6 2026): owner and head instructors keep full control; administrators may only
-- check/uncheck (done, done_date, sub_done); staff can never mark items (RLS already refuses them;
-- this is the second lock). Every change is in the audit log (wct_audit on checklist_items).
create or replace function public.wct_checklist_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.wct_is_admin() then return new; end if;
  if public.wct_role() = 'administrator' then
    new.created_at := old.created_at;
    if (new.id, new.staff_id, new.text, new.details, new.sort_order, new.archived_level, new.source, new.sheet,
        new.template_item_id, date_trunc('milliseconds', new.archived_at), date_trunc('milliseconds', new.deleted_at))
       is distinct from
       (old.id, old.staff_id, old.text, old.details, old.sort_order, old.archived_level, old.source, old.sheet,
        old.template_item_id, date_trunc('milliseconds', old.archived_at), date_trunc('milliseconds', old.deleted_at)) then
      raise exception 'Administrators can only check items off (not edit, move or remove them).' using errcode = '42501';
    end if;
    return new;
  end if;
  raise exception 'Only the owner, head instructors and administrators can check off checklist items.' using errcode = '42501';
end $$;
drop trigger if exists wct_checklist_guard on public.checklist_items;
create trigger wct_checklist_guard before update on public.checklist_items
  for each row execute function public.wct_checklist_guard();

-- New auth user (invite accepted, or created in the dashboard) -> profile.
-- Invited emails get the invited role; anyone else gets 'disabled' (sees nothing).
create or replace function public.wct_handle_new_user() returns trigger
  language plpgsql security definer set search_path = public as $$
declare inv public.user_invites;
begin
  select * into inv from public.user_invites where email = lower(trim(new.email));
  insert into public.profiles (id, email, display_name, role, staff_id)
  values (new.id, lower(coalesce(new.email, '')),
          coalesce(nullif(inv.display_name, ''), split_part(coalesce(new.email, ''), '@', 1)),
          coalesce(inv.role, 'disabled'), inv.staff_id)
  on conflict (id) do nothing;
  if inv.email is not null then
    update public.user_invites set accepted_at = coalesce(accepted_at, now()) where email = inv.email;
  end if;
  return new;
end $$;
-- Second lock on the same rule, directly on the login table: deleting an owner's auth user fails.
create or replace function public.wct_auth_user_delete_guard() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.profiles where id = old.id and role = 'owner') then
    raise exception 'Owner accounts can never be deleted' using errcode = '42501';
  end if;
  return old;
end $$;
drop trigger if exists wct_auth_user_delete_guard on auth.users;
create trigger wct_auth_user_delete_guard before delete on auth.users
  for each row execute function public.wct_auth_user_delete_guard();

drop trigger if exists wct_on_auth_user_created on auth.users;
create trigger wct_on_auth_user_created after insert on auth.users
  for each row execute function public.wct_handle_new_user();

-- Owner saves/edits an invite for an email that already has an account -> apply it now.
create or replace function public.wct_apply_invite() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  update public.profiles p
     set role = new.role, staff_id = new.staff_id,
         display_name = coalesce(nullif(new.display_name, ''), p.display_name)
   where lower(p.email) = new.email;
  return new;
end $$;
drop trigger if exists wct_apply_invite on public.user_invites;
create trigger wct_apply_invite after insert or update on public.user_invites
  for each row execute function public.wct_apply_invite();

-- ---------- RPCs ------------------------------------------------------------------------

-- Top 3 per school for a month (ties included). Lets staff see the leaderboard without
-- being able to read other people's score rows. Only POSITIVE totals are listed and no entry
-- counts are returned (security item #7), so nobody learns a colleague's deductions.
-- (Return type changed in the hardening release: drop the old signature first.)
drop function if exists public.wct_leaderboard(text);
create function public.wct_leaderboard(p_month text)
returns table (school text, staff_id text, name text, points numeric, rank bigint)
  language sql stable security definer set search_path = public as $$
  with tot as (
    select sc.school_name as school, s.id as staff_id, s.name, round(sum(e.points), 2) as points
      from public.staff s
      cross join lateral unnest(s.schools) as sc(school_name)
      join public.score_entries e on e.staff_id = s.id and not e.deleted and to_char(e.date, 'YYYY-MM') = p_month
     where not s.archived and public.wct_is_member()
     group by sc.school_name, s.id, s.name
    having round(sum(e.points), 2) > 0
  ), ranked as (
    select tot.*, rank() over (partition by tot.school order by tot.points desc) as rank from tot
  )
  select ranked.school, ranked.staff_id, ranked.name, ranked.points, ranked.rank
    from ranked where ranked.rank <= 3 order by ranked.school, ranked.rank, ranked.name;
$$;

-- Owner's Users screen: accounts with last sign-in (+ head instructor schools, Oct 6 2026).
drop function if exists public.wct_list_users();
create function public.wct_list_users()
returns table (id uuid, email text, display_name text, role text, staff_id text,
               created_at timestamptz, last_sign_in_at timestamptz, confirmed boolean, schools text[])
  language plpgsql stable security definer set search_path = public as $$
begin
  if not public.wct_is_owner() then
    raise exception 'Only the owner can list users' using errcode = '42501';
  end if;
  return query
    select p.id, p.email, p.display_name, p.role, p.staff_id, p.created_at, u.last_sign_in_at,
           (u.email_confirmed_at is not null) as confirmed, p.schools
      from public.profiles p join auth.users u on u.id = p.id
     order by p.role, p.display_name;
end $$;

-- Age eligibility WITHOUT the birth date (staff data policy): for head instructors and administrators.
-- One row per staff member with a level below the top: the next level, its minimum age, whether the age
-- rule is met, and (only while NOT yet met) the MONTH it will be met. No birth date, no day of month.
-- age_ok is null when no birth date is on file (shown as "not set").
-- MONTH PRECISION ONLY (the owner, Oct 6 2026): age_ok turns true on the 1st of the month AFTER the month the
-- person reaches the minimum age, never on the birthday itself, so watching this flag day by day can't
-- reveal the day of birth. During that month it stays false with eligible_month = this month (the app
-- shows "eligible <Mon YYYY> (this month)"). The owner sees the exact age from the birth date in the app.
create or replace function public.wct_age_status()
returns table (staff_id text, next_level smallint, min_age integer, age_ok boolean, eligible_month text)
  language sql stable security definer set search_path = public as $$
  select s.id, (s.level + 1)::smallint, m.min_age,
         case when b.birth_date is null then null
              else (date_trunc('month', b.birth_date + make_interval(years => m.min_age)) + interval '1 month')::date <= public.wct_today() end,
         case when b.birth_date is null
                or (date_trunc('month', b.birth_date + make_interval(years => m.min_age)) + interval '1 month')::date <= public.wct_today() then null
              else to_char(b.birth_date + make_interval(years => m.min_age), 'YYYY-MM') end
    from public.staff s
    left join public.staff_birth b on b.staff_id = s.id
    cross join lateral (select case s.level + 1 when 1 then 14 when 2 then 15 when 3 then 16 when 4 then 17 end as min_age) m
   where public.wct_can_read_roster() and s.level is not null and s.level < 4;
$$;

-- ---------- email reminders (U4) -------------------------------------------------------------
-- Opted-in staff logins for one staff member (role staff, reminders on, has an email).
create or replace function public.wct_email_recipients(p_staff_id text)
returns table (profile_id uuid, name text)
  language sql stable security definer set search_path = public as $$
  select p.id, coalesce(nullif(s.name, ''), p.display_name)
    from public.profiles p join public.staff s on s.id = p.staff_id
   where p.staff_id = p_staff_id and p.role = 'staff' and p.email_reminders and coalesce(p.email, '') <> '' and not s.archived;
$$;

create or replace function public.wct_fmt_time(t text) returns text
  language sql immutable set search_path = '' as $$
  select case when t ~ '^\d{1,2}:\d{2}$' then to_char(t::time, 'FMHH12:MI AM') else coalesce(nullif(t, ''), '?') end;
$$;

-- "Marked late" (score entry type late, entered today/yesterday, not voided). Sent 15 minutes later at
-- the earliest (the undo window); skipped if the entry was voided by then. Never blocks the score entry.
create or replace function public.wct_email_on_late() returns trigger
  language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.type <> 'late' or new.deleted or new.date < public.wct_today() - 1 then return null; end if;
  begin
    for r in select * from public.wct_email_recipients(new.staff_id) loop
      insert into public.email_outbox (profile_id, kind, dedupe_key, ref_table, ref_id, subject, body, not_before, expires_at)
      values (r.profile_id, 'marked_late', 'late:' || new.id || ':' || r.profile_id, 'score_entries', new.id,
              'You were marked late (' || to_char(new.date, 'FMMon FMDD') || ')',
              'Hi ' || r.name || E',\n\nYou were marked late' || case when coalesce(new.school, '') <> '' then ' at ' || new.school else '' end ||
              ' on ' || to_char(new.date, 'FMDay, FMMonth FMDD') || ' (' || case when new.points > 0 then '+' else '' end || trim(trailing '.' from trim(trailing '0' from new.points::text)) ||
              case when abs(new.points) = 1 then ' point' else ' points' end || E').\n\n' ||
              'If that looks wrong, talk to your head instructor. Your points are in the staff dashboard: https://staff.example.com',
              now() + interval '15 minutes', now() + interval '24 hours')
      on conflict (dedupe_key) do nothing;
    end loop;
  exception when others then raise warning 'wct_email_on_late: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists wct_email_on_late on public.score_entries;
create trigger wct_email_on_late after insert on public.score_entries
  for each row execute function public.wct_email_on_late();

-- "New feedback" (notes of kind feedback, the only notes staff can see). The email NEVER contains the
-- note text (and shift notes / private notes never trigger anything): it only says feedback was added.
create or replace function public.wct_email_on_feedback() returns trigger
  language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.kind <> 'feedback' or new.deleted_at is not null or new.date < public.wct_today() - 2 then return null; end if;
  begin
    for r in select * from public.wct_email_recipients(new.staff_id) loop
      insert into public.email_outbox (profile_id, kind, dedupe_key, ref_table, ref_id, subject, body, not_before, expires_at)
      values (r.profile_id, 'new_feedback', 'feedback:' || new.id || ':' || r.profile_id, 'notes', new.id,
              'You have new feedback',
              -- the owner, Oct 6 2026: only "you have new feedback" + the link. Never the note text, author or date.
              'Hi ' || r.name || E',\n\nYou have new feedback.\n\nRead it on the staff dashboard: https://staff.example.com',
              now() + interval '15 minutes', now() + interval '48 hours')
      on conflict (dedupe_key) do nothing;
    end loop;
  exception when others then raise warning 'wct_email_on_feedback: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists wct_email_on_feedback on public.notes;
create trigger wct_email_on_feedback after insert on public.notes
  for each row execute function public.wct_email_on_feedback();

-- Shift reminders from the schedule (weekly shifts + dated changes, same rules as the app's Schedule:
-- an "off" row hides that day's weekly shift; an "add" row adds one). Run every 10 minutes by pg_cron.
--   day before: queued 24 h before the start (window 24 h .. 6 h before; later opt-ins skip it)
--   2 hours:    queued 2 h before the start (window 2 h .. start)
-- Only shifts with a clock time (HH:MM) and only opted-in staff logins. Returns rows queued.
create or replace function public.wct_enqueue_shift_reminders() returns integer
  language plpgsql security definer set search_path = public as $$
declare d date; sh record; r record; st timestamptz; n integer := 0; k integer;
begin
  foreach d in array array[public.wct_today(), public.wct_today() + 1, public.wct_today() + 2] loop
    for sh in
      select x.staff_id, x.school, x.start_time, x.end_time from public.shifts x
       where x.deleted_at is null and x.dow = extract(dow from d) and (x.valid_from is null or x.valid_from <= d) and (x.valid_to is null or x.valid_to >= d)
         and not exists (select 1 from public.schedule_overrides o where o.deleted_at is null and o.date = d and o.staff_id = x.staff_id and o.school = x.school)
      union all
      select o.staff_id, o.school, o.start_time, o.end_time from public.schedule_overrides o
       where o.deleted_at is null and o.date = d and o.type = 'add'
    loop
      continue when sh.start_time !~ '^\d{1,2}:\d{2}$';
      st := (d + sh.start_time::time) at time zone 'America/Chicago';
      for r in select * from public.wct_email_recipients(sh.staff_id) loop
        if now() >= st - interval '24 hours' and now() < st - interval '6 hours' then
          insert into public.email_outbox (profile_id, kind, dedupe_key, ref_table, ref_id, subject, body, not_before, expires_at)
          values (r.profile_id, 'shift_day_before', 'shift24:' || r.profile_id || ':' || d || ':' || sh.school || ':' || sh.start_time, 'shifts', sh.staff_id,
                  'Shift reminder: ' || to_char(d, 'FMDy FMMon FMDD') || ', ' || public.wct_fmt_time(sh.start_time) || ' at ' || sh.school,
                  'Hi ' || r.name || E',\n\nReminder: you work ' || to_char(d, 'FMDay, FMMonth FMDD') || ', ' || public.wct_fmt_time(sh.start_time) ||
                  case when coalesce(sh.end_time, '') <> '' then ' to ' || public.wct_fmt_time(sh.end_time) else '' end || ' at ' || sh.school || E'.\n\n' ||
                  'Can''t make it? Find a cover and tell your head instructor. Your schedule: https://staff.example.com',
                  now(), st - interval '2 hours')
          on conflict (dedupe_key) do nothing;
          get diagnostics k = row_count; n := n + k;
        elsif now() >= st - interval '2 hours' and now() < st then
          insert into public.email_outbox (profile_id, kind, dedupe_key, ref_table, ref_id, subject, body, not_before, expires_at)
          values (r.profile_id, 'shift_2h', 'shift2:' || r.profile_id || ':' || d || ':' || sh.school || ':' || sh.start_time, 'shifts', sh.staff_id,
                  'Your shift starts at ' || public.wct_fmt_time(sh.start_time) || ' at ' || sh.school,
                  'Hi ' || r.name || E',\n\nYour shift at ' || sh.school || ' starts at ' || public.wct_fmt_time(sh.start_time) || ' today' ||
                  case when coalesce(sh.end_time, '') <> '' then ' (until ' || public.wct_fmt_time(sh.end_time) || ')' else '' end || E'.\n\n' ||
                  'See you there! https://staff.example.com',
                  now(), st)
          on conflict (dedupe_key) do nothing;
          get diagnostics k = row_count; n := n + k;
        end if;
      end loop;
    end loop;
  end loop;
  return n;
end $$;

-- Sender side (called ONLY by the send-email-reminders edge function with the service role).
-- Expires stale rows, skips rows whose person is no longer opted in / no longer staff or whose source
-- was voided, then claims at most (hourly cap - sent in the last hour) rows, never more than 25/hour.
-- Dry run (p_dry): only the given ids, marked dry_run, nothing is sent and the kill switch is not needed.
create or replace function public.wct_email_claim(p_max integer, p_dry boolean default false, p_ids bigint[] default null)
returns table (id bigint, profile_id uuid, email text, kind text, subject text, body text)
  language plpgsql security definer set search_path = public as $$
declare cfg public.wct_email_settings; used integer; n integer;
begin
  if p_dry and p_ids is null then raise exception 'dry run needs explicit ids'; end if;
  update public.email_outbox o set status = 'expired' where o.status = 'queued' and o.expires_at < now();
  update public.email_outbox o set status = 'skipped', last_error = 'not opted in, no longer staff, or the entry/feedback was removed'
   where o.status = 'queued' and o.not_before <= now() and (p_ids is null or o.id = any(p_ids))
     and (not exists (select 1 from public.profiles p where p.id = o.profile_id and p.role = 'staff' and p.email_reminders and coalesce(p.email, '') <> '')
          or (o.ref_table = 'score_entries' and not exists (select 1 from public.score_entries e where e.id = o.ref_id and not e.deleted))
          or (o.ref_table = 'notes' and not exists (select 1 from public.notes x where x.id = o.ref_id and x.deleted_at is null)));
  if p_dry then
    return query
      update public.email_outbox o set status = 'dry_run', sent_at = now()
        from public.profiles p
       where o.id = any(p_ids) and o.status = 'queued' and o.not_before <= now() and p.id = o.profile_id
      returning o.id, o.profile_id, p.email, o.kind, o.subject, o.body;
    return;
  end if;
  select * into cfg from public.wct_email_settings where wct_email_settings.id;
  if cfg is null or not cfg.sending_enabled then return; end if;     -- MASTER KILL SWITCH
  select count(*) into used from public.email_outbox o where o.status in ('sent', 'sending') and o.sent_at > now() - interval '1 hour';
  n := least(coalesce(p_max, 0), least(cfg.hourly_cap, 25) - used);   -- hard ceiling: 25 per rolling hour
  if n <= 0 then return; end if;
  return query
    with c as (select o.id from public.email_outbox o where o.status = 'queued' and o.not_before <= now()
                order by o.not_before, o.id limit n for update skip locked)
    update public.email_outbox o set status = 'sending', attempts = o.attempts + 1, sent_at = now()
      from c, public.profiles p
     where o.id = c.id and p.id = o.profile_id
    returning o.id, o.profile_id, p.email, o.kind, o.subject, o.body;
end $$;

create or replace function public.wct_email_mark(p_id bigint, p_ok boolean, p_error text default null) returns void
  language sql security definer set search_path = public as $$
  update public.email_outbox o
     set status = case when p_ok then 'sent' when o.attempts >= 3 then 'failed' else 'queued' end,
         last_error = case when p_ok then null else left(p_error, 500) end
   where o.id = p_id and o.status = 'sending';
$$;

-- pg_cron tick (every 5 min): with the kill switch OFF it returns immediately and calls nothing.
-- With it ON and something due, it asks the edge function to send (secret header from Vault).
create or replace function public.wct_email_tick() returns text
  language plpgsql security definer set search_path = public as $$
declare sec text;
begin
  if not coalesce((select sending_enabled from public.wct_email_settings where id), false) then return 'kill switch off'; end if;
  if not exists (select 1 from public.email_outbox where status = 'queued' and not_before <= now()) then return 'nothing due'; end if;
  select decrypted_secret into sec from vault.decrypted_secrets where name = 'wct_email_cron_secret';
  if sec is null then return 'no cron secret'; end if;
  perform net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/send-email-reminders',
                        headers := jsonb_build_object('Content-Type', 'application/json', 'x-wct-cron', sec),
                        body := '{}'::jsonb, timeout_milliseconds := 30000);
  return 'called sender';
end $$;

-- Owner's More screen: reminder status (no addresses, no message text).
create or replace function public.wct_email_status() returns jsonb
  language plpgsql stable security definer set search_path = public as $$
begin
  if not public.wct_is_owner() then raise exception 'Only the owner can see the email status' using errcode = '42501'; end if;
  return jsonb_build_object(
    'sending_enabled', (select sending_enabled from public.wct_email_settings where id),
    'hourly_cap', (select hourly_cap from public.wct_email_settings where id),
    'opted_in', (select count(*) from public.profiles where role = 'staff' and email_reminders),
    'queued', (select count(*) from public.email_outbox where status = 'queued'),
    'sent_last_hour', (select count(*) from public.email_outbox where status = 'sent' and sent_at > now() - interval '1 hour'),
    'sent_last_7_days', (select count(*) from public.email_outbox where status = 'sent' and sent_at > now() - interval '7 days'));
end $$;

-- ---------- retention (staff data policy §3) --------------------------------------------------
-- Daily (pg_cron): blank phone + email of anyone whose last day was 6+ months ago and write ONE audit
-- entry per person. The audit log never holds phone/email values (wct_audit writes "[hidden]"), so
-- nothing in it has to be edited; it is append-only. Points, attendance, checklists, notes and reviews are not
-- touched. Also drops reminder-email rows older than 30 days.
-- Logins (the owner, Oct 6 2026): the same job deletes the person's login (auth user) once their last day
-- is 6+ months ago, for staff logins and No-access logins linked to that staff member. Never owners
-- (hard guard in wct_profile_guard + wct_auth_user_delete_guard), never head instructors or
-- administrators (still in a working role). History survives because nothing that holds history
-- references a login: points, attendance, schedule, checklists, notes, reviews and levels hang off
-- public.staff (which is kept), and created_by / entered_by_user / deleted_by / audit_log.actor are plain
-- uuids without a foreign key. Only the profile, the person's queued reminder emails and Supabase's own
-- sessions / 2-step factors / identities go with the login (ON DELETE CASCADE), plus the person's invite
-- row. One audit entry per deleted login (actor "retention job"). Returns contacts cleaned + logins deleted.
create or replace function public.wct_purge_departed_contacts() returns integer
  language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  perform set_config('wct.skip_audit', 'on', true);
  for r in
    select c.staff_id, s.last_day from public.staff_contact c join public.staff s on s.id = c.staff_id
     where s.last_day is not null and s.last_day <= (public.wct_today() - interval '6 months')::date
       and (c.phone <> '' or c.email <> '')
  loop
    update public.staff_contact set phone = '', email = '' where staff_id = r.staff_id;
    insert into public.audit_log (actor, actor_role, actor_email, table_name, row_pk, action, old_row, new_row)
    values (null, 'system', 'retention job', 'staff_contact', r.staff_id, 'UPDATE',
            jsonb_build_object('phone', '[deleted]', 'email', '[deleted]'),
            jsonb_build_object('phone', '', 'email', '', 'reason', 'Contact details deleted 6 months after last day (' || r.last_day || ')'));
    n := n + 1;
  end loop;
  for r in
    select p.id, p.role, p.staff_id, p.email, s.last_day from public.profiles p join public.staff s on s.id = p.staff_id
     where s.last_day is not null and s.last_day <= (public.wct_today() - interval '6 months')::date
       and p.role in ('staff', 'disabled')
  loop
    begin
      delete from auth.users where id = r.id;   -- cascades: profile, queued emails, sessions, 2-step factors
      delete from public.user_invites where coalesce(r.email, '') <> '' and lower(email) = lower(r.email);
      insert into public.audit_log (actor, actor_role, actor_email, table_name, row_pk, action, old_row, new_row)
      values (null, 'system', 'retention job', 'auth.users', r.id::text, 'DELETE',
              jsonb_build_object('role', r.role, 'staff_id', r.staff_id, 'login', '[deleted]'),
              jsonb_build_object('reason', 'Login deleted 6 months after last day (' || r.last_day || '); points, attendance, checklists and history kept'));
      n := n + 1;
    exception when others then   -- one bad row never stops the job; it is logged and retried tomorrow
      raise warning 'wct_purge_departed_contacts: login % not deleted: %', r.id, sqlerrm;
    end;
  end loop;
  perform set_config('wct.skip_audit', 'off', true);
  delete from public.email_outbox where created_at < now() - interval '30 days';
  return n;
end $$;

-- ---------- Row Level Security --------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['staff','staff_private','level_history','shifts','schedule_overrides','score_entries','notes','reviews',
                           'checklist_templates','checklist_items','milestones','milestone_awards','app_settings',
                           'profiles','user_invites','staff_contact','staff_birth']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    -- drop every existing policy on the table so re-runs replace them cleanly
    perform 1;
  end loop;
end $$;

do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies
            where schemaname = 'public' and policyname like 'wct_%'
  loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- staff: owner/head (and administrators, read-only) read all; staff read their own row.
-- Owner/head add/edit; only owner deletes.
create policy wct_staff_select on public.staff for select to authenticated
  using (public.wct_can_read_roster() or id = public.wct_staff_id());
create policy wct_staff_insert on public.staff for insert to authenticated with check (public.wct_is_admin());
create policy wct_staff_update on public.staff for update to authenticated using (public.wct_is_admin()) with check (public.wct_is_admin());
create policy wct_staff_delete on public.staff for delete to authenticated using (public.wct_is_owner());

-- staff_private (private profile notes): owner, and head instructors for staff at their own school(s)
-- (data policy, Oct 6 2026). Staff logins and administrators can't read it at all.
create policy wct_staff_private_select on public.staff_private for select to authenticated using (public.wct_school_ok(staff_id));
create policy wct_staff_private_insert on public.staff_private for insert to authenticated with check (public.wct_school_ok(staff_id));
create policy wct_staff_private_update on public.staff_private for update to authenticated using (public.wct_school_ok(staff_id)) with check (public.wct_school_ok(staff_id));
create policy wct_staff_private_delete on public.staff_private for delete to authenticated using (public.wct_school_ok(staff_id));

-- staff_contact (phone, email): owner; head instructors for staff at their own school(s); the staff
-- member reads their own. Administrators: none. (Data policy, Oct 6 2026.)
create policy wct_staff_contact_select on public.staff_contact for select to authenticated
  using (public.wct_school_ok(staff_id) or staff_id = public.wct_staff_id());
create policy wct_staff_contact_insert on public.staff_contact for insert to authenticated with check (public.wct_school_ok(staff_id));
create policy wct_staff_contact_update on public.staff_contact for update to authenticated using (public.wct_school_ok(staff_id)) with check (public.wct_school_ok(staff_id));
create policy wct_staff_contact_delete on public.staff_contact for delete to authenticated using (public.wct_school_ok(staff_id));

-- staff_birth (birth date): owner only, plus the staff member's own. Head instructors and
-- administrators use wct_age_status() (eligibility only, never the date).
create policy wct_staff_birth_select on public.staff_birth for select to authenticated
  using (public.wct_is_owner() or staff_id = public.wct_staff_id());
create policy wct_staff_birth_insert on public.staff_birth for insert to authenticated with check (public.wct_is_owner());
create policy wct_staff_birth_update on public.staff_birth for update to authenticated using (public.wct_is_owner()) with check (public.wct_is_owner());
create policy wct_staff_birth_delete on public.staff_birth for delete to authenticated using (public.wct_is_owner());

-- Email settings: no client access (SQL editor only). Outbox: the owner may read it; nobody writes.
alter table public.wct_email_settings enable row level security;
revoke all on public.wct_email_settings from public, anon, authenticated;
alter table public.email_outbox enable row level security;
revoke all on public.email_outbox from public, anon, authenticated;
grant select on public.email_outbox to authenticated;
create policy wct_email_outbox_select on public.email_outbox for select to authenticated using (public.wct_is_owner());
revoke all on sequence public.email_outbox_id_seq from public, anon, authenticated;

-- wct_security: no client access (RLS on, no policies, no grants). Change it in the SQL editor.
alter table public.wct_security enable row level security;
revoke all on public.wct_security from public, anon, authenticated;

-- Per-person tables: admins read (incl. soft-deleted rows), insert and update (soft delete = update);
-- staff read their own live rows; only the owner hard-deletes. Administrators may READ these
-- (except reviews) for the roster/schedule screens, never write them.
do $$
declare t text;
begin
  foreach t in array array['level_history','shifts','schedule_overrides','checklist_items','milestone_awards']
  loop
    execute format('create policy wct_%s_select on public.%I for select to authenticated using (public.wct_can_read_roster() or (staff_id = public.wct_staff_id() and deleted_at is null))', t, t);
    execute format('create policy wct_%s_insert on public.%I for insert to authenticated with check (public.wct_is_admin())', t, t);
    if t = 'checklist_items' then
      -- Check-offs (Oct 6 2026): owner, head instructors AND administrators (administrators: check marks
      -- only, wct_checklist_guard). Staff can't update checklist rows at all, so they can't mark their own.
      execute format('create policy wct_%s_update on public.%I for update to authenticated using (public.wct_can_check()) with check (public.wct_can_check())', t, t);
    else
      execute format('create policy wct_%s_update on public.%I for update to authenticated using (public.wct_is_admin()) with check (public.wct_is_admin())', t, t);
    end if;
    execute format('create policy wct_%s_delete on public.%I for delete to authenticated using (public.wct_is_owner())', t, t);
  end loop;
end $$;

-- reviews: owner; head instructors only for staff at their own school(s) (data policy, Oct 6 2026);
-- staff read their own live reviews. Only the owner hard-deletes.
create policy wct_reviews_select on public.reviews for select to authenticated
  using (public.wct_school_ok(staff_id) or (staff_id = public.wct_staff_id() and deleted_at is null));
create policy wct_reviews_insert on public.reviews for insert to authenticated with check (public.wct_school_ok(staff_id));
create policy wct_reviews_update on public.reviews for update to authenticated using (public.wct_school_ok(staff_id)) with check (public.wct_school_ok(staff_id));
create policy wct_reviews_delete on public.reviews for delete to authenticated using (public.wct_is_owner());

-- score_entries: owner, head instructors and administrators read/add/void (attendance + points;
-- wct_score_guard stops non-owners editing saved entries); staff see only their own live (not
-- voided) entries. Hard delete is owner-only (the app voids instead; owner needs it for "replace
-- with backup").
create policy wct_score_entries_select on public.score_entries for select to authenticated
  using (public.wct_can_score() or (staff_id = public.wct_staff_id() and not deleted));
create policy wct_score_entries_insert on public.score_entries for insert to authenticated with check (public.wct_can_score());
create policy wct_score_entries_update on public.score_entries for update to authenticated using (public.wct_can_score()) with check (public.wct_can_score());
create policy wct_score_entries_delete on public.score_entries for delete to authenticated using (public.wct_is_owner());

-- notes: owner; head instructors only for staff at their own school(s) (data policy, Oct 6 2026);
-- staff see only feedback about themselves, never shift notes.
create policy wct_notes_select on public.notes for select to authenticated
  using (public.wct_school_ok(staff_id) or (staff_id = public.wct_staff_id() and kind = 'feedback' and deleted_at is null));
create policy wct_notes_insert on public.notes for insert to authenticated with check (public.wct_school_ok(staff_id));
create policy wct_notes_update on public.notes for update to authenticated using (public.wct_school_ok(staff_id)) with check (public.wct_school_ok(staff_id));
create policy wct_notes_delete on public.notes for delete to authenticated using (public.wct_is_owner());

-- audit_log: the owner reads it; no insert/update/delete policies or grants (append-only).
alter table public.audit_log enable row level security;
revoke all on public.audit_log from public, anon, authenticated;
grant select on public.audit_log to authenticated;
create policy wct_audit_log_select on public.audit_log for select to authenticated using (public.wct_is_owner());

-- Templates, milestones, shared settings: every member reads; only the owner writes.
do $$
declare t text;
begin
  foreach t in array array['checklist_templates','milestones','app_settings']
  loop
    execute format('create policy wct_%s_select on public.%I for select to authenticated using (public.wct_is_member())', t, t);
    execute format('create policy wct_%s_insert on public.%I for insert to authenticated with check (public.wct_is_owner())', t, t);
    execute format('create policy wct_%s_update on public.%I for update to authenticated using (public.wct_is_owner()) with check (public.wct_is_owner())', t, t);
    execute format('create policy wct_%s_delete on public.%I for delete to authenticated using (public.wct_is_owner())', t, t);
  end loop;
end $$;

-- profiles: you read yourself; the owner reads and manages everyone. Self-updates are
-- limited to display_name by wct_profile_guard. Profiles are created by the trigger.
create policy wct_profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.wct_is_owner());
create policy wct_profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid()) or public.wct_is_owner()) with check (id = (select auth.uid()) or public.wct_is_owner());
create policy wct_profiles_insert on public.profiles for insert to authenticated with check (public.wct_is_owner());
create policy wct_profiles_delete on public.profiles for delete to authenticated using (public.wct_is_owner());

-- user_invites: owner only.
create policy wct_user_invites_all on public.user_invites for all to authenticated
  using (public.wct_is_owner()) with check (public.wct_is_owner());

-- ---------- function privileges ---------------------------------------------------------

revoke all on function public.wct_role(), public.wct_staff_id(), public.wct_is_admin(), public.wct_is_owner(),
  public.wct_is_member(), public.wct_can_score(), public.wct_can_read_roster(),
  public.wct_leaderboard(text), public.wct_list_users(), public.wct_security_status() from public, anon;
grant execute on function public.wct_role(), public.wct_staff_id(), public.wct_is_admin(), public.wct_is_owner(),
  public.wct_is_member(), public.wct_can_score(), public.wct_can_read_roster(),
  public.wct_leaderboard(text), public.wct_list_users(), public.wct_security_status() to authenticated;
revoke all on function public.wct_handle_new_user(), public.wct_apply_invite(), public.wct_profile_guard(),
  public.wct_score_stamp(), public.wct_touch(), public.wct_score_guard(), public.wct_soft_delete_stamp(),
  public.wct_audit() from public, anon, authenticated;
revoke all on sequence public.audit_log_id_seq from public, anon, authenticated;
-- Data policy + reminders release (Oct 6 2026)
revoke all on function public.wct_my_schools(), public.wct_school_ok(text), public.wct_can_check(), public.wct_age_status(),
  public.wct_email_status() from public, anon;
grant execute on function public.wct_my_schools(), public.wct_school_ok(text), public.wct_can_check(), public.wct_age_status(),
  public.wct_email_status() to authenticated;
revoke all on function public.wct_profile_departure(), public.wct_staff_policy(), public.wct_checklist_guard(),
  public.wct_email_on_late(), public.wct_email_on_feedback(), public.wct_email_recipients(text), public.wct_enqueue_shift_reminders(),
  public.wct_email_claim(integer, boolean, bigint[]), public.wct_email_mark(bigint, boolean, text), public.wct_email_tick(),
  public.wct_purge_departed_contacts(), public.wct_auth_user_delete_guard(), public.wct_audit_append_only() from public, anon, authenticated;
grant execute on function public.wct_email_claim(integer, boolean, bigint[]), public.wct_email_mark(bigint, boolean, text) to service_role;

-- ---------- realtime (so two devices stay in sync) --------------------------------------

do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['staff','staff_private','level_history','shifts','schedule_overrides','score_entries','notes','reviews',
                           'checklist_templates','checklist_items','milestones','milestone_awards','app_settings',
                           'staff_contact','staff_birth']
  loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Done. Next: run seed.sql, then bootstrap_owner.sql (see DEPLOY.md).
