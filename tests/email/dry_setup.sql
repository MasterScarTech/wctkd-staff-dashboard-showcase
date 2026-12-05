\set ON_ERROR_STOP 1
set wct.skip_audit = 'on';
begin;
insert into public.staff (id, name, schools) values ('tmp_dry1', 'Dry Run Temp', '{Hoover}');
insert into public.user_invites (email, role, staff_id) values ('dryrun-staff@test.invalid', 'staff', 'tmp_dry1');
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000e1', 'dryrun-staff@test.invalid');
commit;
begin;
alter table public.profiles disable trigger wct_audit;
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-0000000000e1';
update public.profiles set email_reminders = true where id = '00000000-0000-4000-8000-0000000000e1';
alter table public.profiles enable trigger wct_audit;
commit;
insert into public.score_entries (id, date, staff_id, school, type, points, reason, entered_by) values ('tmp_dry_l1', public.wct_today(), 'tmp_dry1', 'Hoover', 'late', -1, 'Late', 'Dry run');
insert into public.notes (id, date, staff_id, kind, author, text) values ('tmp_dry_f1', public.wct_today(), 'tmp_dry1', 'feedback', 'Dry run', 'SECRET-FEEDBACK-TEXT');
insert into public.schedule_overrides (id, date, staff_id, school, type, start_time, end_time)
 select 'tmp_dry_o1', (now() at time zone 'America/Chicago' + interval '90 minutes')::date, 'tmp_dry1', 'Hoover', 'add', to_char(now() at time zone 'America/Chicago' + interval '90 minutes', 'HH24:MI'), '';
select public.wct_enqueue_shift_reminders() as queued_by_enqueue \gset
update public.email_outbox set not_before = now() - interval '1 minute' where profile_id = '00000000-0000-4000-8000-0000000000e1';
\pset tuples_only on
\pset format unaligned
\o /tmp/wcs_dry_ids.txt
select string_agg(id::text, ',' order by id) from public.email_outbox where profile_id = '00000000-0000-4000-8000-0000000000e1';
\o
