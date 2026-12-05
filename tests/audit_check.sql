-- Behaviour check for the audit log + soft deletes + head-instructor score guard (supabase/schema.sql).
-- Runs in one transaction and rolls back. Safe on a scratch DB; on the live project it only adds
-- temporary rows inside the rolled-back transaction.
--   psql "<db>" -v ON_ERROR_STOP=1 -f tests/audit_check.sql
\set QUIET on
begin;
-- Production runs with 2-step enforcement ON; checks here run at aal1, so switch it off inside this rolled-back transaction.
update public.wct_security set mfa_enforced = false;
insert into public.user_invites (email, role, staff_id) values ('d-owner@test.invalid','owner',null),('d-head@test.invalid','head_instructor',null),('d-staff@test.invalid','staff','st_seed01'),('d-admin@test.invalid','administrator',null);
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000d1','d-owner@test.invalid'),('00000000-0000-4000-8000-0000000000d2','d-head@test.invalid'),('00000000-0000-4000-8000-0000000000d3','d-staff@test.invalid'),('00000000-0000-4000-8000-0000000000d4','d-admin@test.invalid');
-- Data policy (Oct 2026): head instructors see notes/reviews only for their assigned school(s). st_seed01 works at Inverness.
update public.profiles set schools = '{Inverness}' where id = '00000000-0000-4000-8000-0000000000d2';
insert into public.score_entries (id, date, staff_id, school, type, points, reason, entered_by) values ('d_sc1','2026-10-05','st_seed01','Inverness','late',-1,'Late','x');
insert into public.notes (id, date, staff_id, kind, author, text) values ('d_nt1','2026-10-05','st_seed01','feedback','x','hello');
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000d2';
set local role authenticated;
do $$ declare n int; begin
  begin update public.score_entries set points = 5 where id = 'd_sc1'; raise exception 'FAIL head edited points';
  exception when insufficient_privilege then raise notice 'PASS head cannot edit points'; end;
  update public.score_entries set deleted = true, deleted_by = 'Head', deleted_at = now() where id = 'd_sc1'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL head void'; end if; raise notice 'PASS head can void';
  update public.score_entries set deleted = false, deleted_by = null, deleted_at = null where id = 'd_sc1'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL head undo within 15 min'; end if; raise notice 'PASS head can undo a void within 15 minutes';
  delete from public.notes where id = 'd_nt1'; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL head hard-deleted a note'; end if; raise notice 'PASS head cannot hard-delete notes';
  update public.notes set deleted_at = now() where id = 'd_nt1'; get diagnostics n = row_count;
  if n <> 1 or (select deleted_by from public.notes where id = 'd_nt1') <> auth.uid() then raise exception 'FAIL head soft delete'; end if; raise notice 'PASS head soft-deletes (stamped)';
  begin perform 1 from public.audit_log limit 1; if exists (select 1 from public.audit_log) then raise exception 'FAIL head reads audit log'; end if; raise notice 'PASS head sees no audit rows';
  exception when insufficient_privilege then raise notice 'PASS head cannot read audit log'; end;
  begin insert into public.audit_log (table_name, action) values ('x','INSERT'); raise exception 'FAIL insert audit';
  exception when insufficient_privilege then raise notice 'PASS nobody can write the audit log directly'; end;
end $$;
reset role;
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000d3';
set local role authenticated;
do $$ begin
  if exists (select 1 from public.notes where id = 'd_nt1') then raise exception 'FAIL staff sees soft-deleted note'; end if; raise notice 'PASS staff never see soft-deleted rows';
end $$;
reset role;
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000d1';
set local role authenticated;
do $$ declare n int; begin
  if (select count(*) from public.audit_log where table_name in ('score_entries','notes') and row_pk in ('d_sc1','d_nt1')) < 4 then raise exception 'FAIL audit rows missing'; end if;
  if not exists (select 1 from public.audit_log where row_pk = 'd_sc1' and action = 'UPDATE' and actor_role = 'head_instructor' and actor_email = 'd-head@test.invalid' and (old_row->>'deleted') = 'false' and (new_row->>'deleted') = 'true') then raise exception 'FAIL audit before/after'; end if;
  raise notice 'PASS owner reads the audit log with who (account, role, email)/before/after';
  begin update public.audit_log set table_name = 'x'; raise exception 'FAIL owner edited audit';
  exception when insufficient_privilege then raise notice 'PASS even the owner cannot edit the audit log'; end;
  update public.score_entries set points = -2 where id = 'd_sc1'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL owner edit'; end if; raise notice 'PASS owner keeps full control';
  if (select count(*) from public.audit_log where row_pk = 'd_sc1' and action = 'UPDATE' and new_row ? 'points' and not (new_row ? 'reason') and not (new_row ? 'updated_at')) <> 1 then raise exception 'FAIL update audit should hold only changed columns'; end if;
  raise notice 'PASS update audit rows hold only the changed columns';
  delete from public.notes where id = 'd_nt1'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL owner hard delete'; end if;
  if not exists (select 1 from public.audit_log where row_pk = 'd_nt1' and action = 'DELETE' and old_row ->> 'text' = 'hello') then raise exception 'FAIL delete not audited'; end if;
  raise notice 'PASS owner can hard-delete (and the deleted row is kept in the audit log)';
end $$;
reset role;
-- a void older than 15 minutes: head instructors can't restore it
insert into public.score_entries (id, date, staff_id, school, type, points, reason, entered_by, deleted, deleted_by, deleted_at, delete_reason)
  values ('d_sc2','2026-10-05','st_seed01','Inverness','late',-1,'Late','x', true, 'x', now() - interval '20 minutes', 'Deleted');
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000d2';
set local role authenticated;
do $$ begin
  begin update public.score_entries set deleted = false, deleted_by = null, deleted_at = null, delete_reason = null where id = 'd_sc2'; raise exception 'FAIL head restored an old void';
  exception when insufficient_privilege then raise notice 'PASS head cannot restore a void after 15 minutes'; end;
end $$;
reset role;

-- ===== checklist check-offs (Oct 2026): administrators check items off; staff are refused by the database; every
-- check and un-check is in the audit log with who did it =====
insert into public.checklist_items (id, staff_id, text, details, sub_done, done) values
  ('d_cl1', 'st_seed01', 'D group', '["one","two"]', '[false,false]', false),
  ('d_cl2', 'st_seed01', 'D single', '[]', '[]', false);
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000d3';   -- staff, own checklist
set local role authenticated;
do $$ declare n int; begin
  update public.checklist_items set done = true, done_date = '2026-10-06' where id = 'd_cl2'; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL staff checked off an own checklist item'; end if;
  begin
    insert into public.checklist_items (id, staff_id, text, done) values ('d_cl2', 'st_seed01', 'D single', true)
      on conflict (id) do update set done = excluded.done;
    raise exception 'FAIL staff upsert marked an own checklist item';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS staff rejected at the database level when marking their own checklist (update matches 0 rows, upsert raises 42501)';
end $$;
reset role;
do $$ begin
  if (select done from public.checklist_items where id = 'd_cl2') then raise exception 'FAIL staff mark stuck'; end if;
  if exists (select 1 from public.audit_log where row_pk = 'd_cl2' and actor = '00000000-0000-4000-8000-0000000000d3') then raise exception 'FAIL staff attempt left an audit row'; end if;
end $$;
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000d4';   -- administrator
set local role authenticated;
do $$ declare n int; begin
  update public.checklist_items set done = true, done_date = '2026-10-06' where id = 'd_cl2'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL administrator check-off'; end if;
  update public.checklist_items set sub_done = '[true,false]' where id = 'd_cl1'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL administrator sub-item check-off'; end if;
  update public.checklist_items set done = false, done_date = null where id = 'd_cl2'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL administrator un-check'; end if;
  begin update public.checklist_items set text = 'Renamed' where id = 'd_cl1'; raise exception 'FAIL administrator renamed a checklist item';
  exception when insufficient_privilege then null; end;
  begin update public.checklist_items set deleted_at = now() where id = 'd_cl1'; raise exception 'FAIL administrator removed a checklist item';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS administrator checks and un-checks items (boxes and sub-items) but cannot rename or remove them';
end $$;
reset role;
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000d1';
set local role authenticated;
do $$ begin
  if not exists (select 1 from public.audit_log where table_name = 'checklist_items' and row_pk = 'd_cl2' and action = 'UPDATE'
                  and actor = '00000000-0000-4000-8000-0000000000d4' and actor_role = 'administrator' and actor_email = 'd-admin@test.invalid'
                  and old_row ->> 'done' = 'false' and new_row ->> 'done' = 'true') then raise exception 'FAIL check-off not audited'; end if;
  if not exists (select 1 from public.audit_log where table_name = 'checklist_items' and row_pk = 'd_cl2' and action = 'UPDATE'
                  and actor_role = 'administrator' and old_row ->> 'done' = 'true' and new_row ->> 'done' = 'false') then raise exception 'FAIL un-check not audited'; end if;
  if not exists (select 1 from public.audit_log where table_name = 'checklist_items' and row_pk = 'd_cl1' and actor_role = 'administrator'
                  and new_row -> 'sub_done' = '[true,false]'::jsonb) then raise exception 'FAIL sub-item check-off not audited'; end if;
  raise notice 'PASS audit: every check-off and un-check recorded (who, role, email, before -> after)';
end $$;
reset role;
set local "request.jwt.claim.sub" = '';
-- ===== append-only for EVERY role (database owner / postgres and service_role included) =====
do $$ declare n bigint := (select count(*) from public.audit_log); begin
  if (select string_agg(tgname || ':' || tgenabled::text, ',' order by tgname) from pg_trigger where tgrelid = 'public.audit_log'::regclass and not tgisinternal)
     <> 'wct_audit_append_only:A,wct_audit_no_truncate:A' then raise exception 'FAIL append-only triggers missing or not ENABLE ALWAYS'; end if;
  begin update public.audit_log set table_name = 'x' where id = (select max(id) from public.audit_log); raise exception 'FAIL postgres edited an audit row';
  exception when insufficient_privilege then null; end;
  begin delete from public.audit_log where id = (select max(id) from public.audit_log); raise exception 'FAIL postgres deleted an audit row';
  exception when insufficient_privilege then null; end;
  begin truncate public.audit_log; raise exception 'FAIL postgres truncated the audit log';
  exception when insufficient_privilege then null; end;
  begin set local session_replication_role = replica; delete from public.audit_log where id = (select max(id) from public.audit_log); raise exception 'FAIL replica mode bypassed the guard';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.audit_log) <> n then raise exception 'FAIL audit row count changed'; end if;
  raise notice 'PASS audit log append-only for the database owner (postgres): UPDATE, DELETE, TRUNCATE refused, also in replica mode';
end $$;
set local role service_role;
do $$ begin
  begin update public.audit_log set table_name = 'x'; raise exception 'FAIL service_role edited the audit log';
  exception when insufficient_privilege then null; end;
  begin delete from public.audit_log; raise exception 'FAIL service_role deleted audit rows';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS audit log append-only for service_role';
end $$;
reset role;
do $$ begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname <> 'wct_audit_append_only'
              and prosrc ~* '(update|delete\s+from|truncate)\s+(table\s+)?public\.audit_log') then raise exception 'FAIL a function edits or deletes audit rows'; end if;
  raise notice 'PASS no database function (retention job included) updates or deletes audit rows';
end $$;
-- Under 16, live (Oct 7 2026): the new objects never bypass auditing. Real changes to staff / staff_birth are still
-- audited; an old app version writing the retired staff.under16 stores nothing (so nothing to audit); the new
-- functions are read-only. (Rolled back like everything here.)
do $$ declare m bigint := (select coalesce(max(id), 0) from public.audit_log); begin
  update public.staff set under16 = true where id = 'st_seed01';
  update public.staff set name = name || ' (audit check)' where id = 'st_seed01';
  insert into public.staff_birth (staff_id, birth_date) values ('st_seed01', '2011-05-05') on conflict (staff_id) do update set birth_date = excluded.birth_date;
  if not exists (select 1 from public.audit_log where id > m and table_name = 'staff' and row_pk = 'st_seed01' and new_row ? 'name') then raise exception 'FAIL staff edit not audited'; end if;
  if not exists (select 1 from public.audit_log where id > m and table_name = 'staff_birth' and row_pk = 'st_seed01') then raise exception 'FAIL birth date change not audited'; end if;
  if exists (select 1 from public.audit_log where id > m and table_name = 'staff' and (coalesce(new_row, '{}') ? 'under16') and new_row ->> 'under16' is not null) then raise exception 'FAIL retired under16 stored a value'; end if;
  if (select under16 from public.staff where id = 'st_seed01') is not null then raise exception 'FAIL retired under16 accepted a write'; end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('wct_under16_status', 'wct_under16_at') and (provolatile = 'v' or prosrc ~* '\m(insert|update|delete|truncate)\M'))
    then raise exception 'FAIL under16 functions can write'; end if;
  raise notice 'PASS under16: staff and birth-date changes still audited; retired staff.under16 stores nothing; the new functions are read-only';
end $$;
rollback;
\echo 'AUDIT CHECK COMPLETE (rolled back)'
