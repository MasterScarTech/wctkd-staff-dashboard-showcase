-- =====================================================================================
-- APPLIED Oct 6, 2026, 10:19 AM CT (approved by the owner 10:10 AM CT). Security items #8 + #9: audit log +
-- "nothing is ever truly deleted" + head-instructor limits (void and re-enter instead of hard-deleting
-- or editing past points).
--
-- HISTORY ONLY. Do not run this file. Its contents were folded into supabase/schema.sql (the source of truth),
-- and schema.sql was applied to the live project in one transaction (psql --single-transaction).
-- The final version differs slightly from this draft: UPDATE audit rows keep only the changed columns,
-- and the policies live in schema.sql so re-running it keeps them.
-- Checks: tests/audit_check.sql (rolled back; 14 PASS locally and on the live project), tests/rls_test.sql,
-- tests/live_audit_test.py (25/25 live).
--
-- What it does
--   * public.audit_log: append-only history of every change to every data table (who, role, what,
--     before, after, when). Owner can read it; nobody (not even the owner) can edit or delete it
--     from the app. Written by a SECURITY DEFINER trigger, so clients never insert into it directly.
--   * Soft delete: deleted_at / deleted_by on notes, reviews, checklist_items, level_history,
--     shifts, schedule_overrides, milestone_awards. Staff never see soft-deleted rows.
--   * Hard DELETE becomes owner-only on those tables (head instructors "delete" = soft delete).
--   * score_entries: head instructors can't change points/date/person/type/school/reason of an
--     existing entry. They void it (deleted = true) and enter a new one. Un-voiding (the app's
--     "undo") is allowed for 15 minutes after the void. The owner keeps full control.
-- =====================================================================================
begin;

-- ---------- audit log ----------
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
create index if not exists audit_log_at_idx on public.audit_log(at desc);
create index if not exists audit_log_table_pk_idx on public.audit_log(table_name, row_pk);

alter table public.audit_log enable row level security;
revoke all on public.audit_log from public, anon, authenticated;
grant select on public.audit_log to authenticated;
drop policy if exists wct_audit_log_select on public.audit_log;
create policy wct_audit_log_select on public.audit_log for select to authenticated using (public.wct_is_owner());
-- (no insert/update/delete policies or grants: append-only, written by the trigger below)

create or replace function public.wct_audit() returns trigger
  language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; pk text;
begin
  o := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  if tg_op = 'UPDATE' and (o - 'updated_at') = (n - 'updated_at') then return null; end if;   -- no real change
  pk := coalesce(n, o) ->> coalesce(tg_argv[0], 'id');
  insert into public.audit_log (actor_role, table_name, row_pk, action, old_row, new_row)
  values ((select p.role from public.profiles p where p.id = auth.uid()), tg_table_name, pk, tg_op, o, n);
  return null;
end $$;
revoke all on function public.wct_audit() from public, anon, authenticated;

do $$
declare r record;
begin
  for r in select * from (values
      ('staff', 'id'), ('staff_private', 'staff_id'), ('level_history', 'id'), ('shifts', 'id'),
      ('schedule_overrides', 'id'), ('score_entries', 'id'), ('notes', 'id'), ('reviews', 'id'),
      ('checklist_templates', 'level'), ('checklist_items', 'id'), ('milestones', 'id'),
      ('milestone_awards', 'id'), ('app_settings', 'key'), ('profiles', 'id'), ('user_invites', 'email'),
      ('wct_security', 'id')) as t(tbl, pk)
  loop
    execute format('drop trigger if exists wct_audit on public.%I', r.tbl);
    execute format('create trigger wct_audit after insert or update or delete on public.%I for each row execute function public.wct_audit(%L)', r.tbl, r.pk);
  end loop;
end $$;

-- ---------- soft delete columns + policies ----------
do $$
declare t text;
begin
  foreach t in array array['notes','reviews','checklist_items','level_history','shifts','schedule_overrides','milestone_awards']
  loop
    execute format('alter table public.%I add column if not exists deleted_at timestamptz', t);
    execute format('alter table public.%I add column if not exists deleted_by uuid', t);
  end loop;
end $$;

-- Per-person tables: staff see only their own, non-deleted rows; admins read all (incl. deleted, for
-- restore); admins insert/update; ONLY THE OWNER hard-deletes.
do $$
declare t text;
begin
  foreach t in array array['level_history','shifts','schedule_overrides','checklist_items','reviews','milestone_awards']
  loop
    execute format('drop policy if exists wct_%s_select on public.%I', t, t);
    execute format('drop policy if exists wct_%s_delete on public.%I', t, t);
    execute format('create policy wct_%s_select on public.%I for select to authenticated using (public.wct_is_admin() or (staff_id = public.wct_staff_id() and deleted_at is null))', t, t);
    execute format('create policy wct_%s_delete on public.%I for delete to authenticated using (public.wct_is_owner())', t, t);
  end loop;
end $$;

drop policy if exists wct_notes_select on public.notes;
drop policy if exists wct_notes_delete on public.notes;
create policy wct_notes_select on public.notes for select to authenticated
  using (public.wct_is_admin() or (staff_id = public.wct_staff_id() and kind = 'feedback' and deleted_at is null));
create policy wct_notes_delete on public.notes for delete to authenticated using (public.wct_is_owner());

-- Stamp who soft-deleted (can't be forged by the client).
create or replace function public.wct_soft_delete_stamp() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then new.deleted_by := auth.uid(); end if;
  if new.deleted_at is null then new.deleted_by := null; end if;
  return new;
end $$;
revoke all on function public.wct_soft_delete_stamp() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['notes','reviews','checklist_items','level_history','shifts','schedule_overrides','milestone_awards']
  loop
    execute format('drop trigger if exists wct_soft_delete_stamp on public.%I', t);
    execute format('create trigger wct_soft_delete_stamp before update on public.%I for each row execute function public.wct_soft_delete_stamp()', t);
  end loop;
end $$;

-- ---------- score entries: head instructors void + re-enter, never edit ----------
create or replace function public.wct_score_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.wct_is_owner() then return new; end if;     -- SQL editor / owner
  if (new.date, new.staff_id, new.school, new.type, new.points, new.reason, new.note, new.linked_id,
      new.cover_staff_id, new.covered_for_id, new.ts)
     is distinct from
     (old.date, old.staff_id, old.school, old.type, old.points, old.reason, old.note, old.linked_id,
      old.cover_staff_id, old.covered_for_id, old.ts) then
    raise exception 'Head instructors can''t edit a saved score entry. Void it and enter a new one.' using errcode = '42501';
  end if;
  if old.deleted and not new.deleted and (old.deleted_at is null or old.deleted_at < now() - interval '15 minutes') then
    raise exception 'Only the owner can restore a voided entry after 15 minutes.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.wct_score_guard() from public, anon, authenticated;
drop trigger if exists wct_score_guard on public.score_entries;
create trigger wct_score_guard before update on public.score_entries
  for each row execute function public.wct_score_guard();

commit;

-- To undo this draft completely (before any real use):
--   drop trigger wct_score_guard on public.score_entries; drop function public.wct_score_guard();
--   (re-run schema.sql to restore the original policies), then drop the wct_audit triggers,
--   public.wct_audit(), public.wct_soft_delete_stamp() and public.audit_log.
