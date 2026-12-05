\set ON_ERROR_STOP 1
set wct.skip_audit = 'on';
begin;
delete from public.email_outbox where profile_id = '00000000-0000-4000-8000-0000000000e1';
delete from public.score_entries where id = 'tmp_dry_l1';
delete from public.notes where id = 'tmp_dry_f1';
delete from public.schedule_overrides where id = 'tmp_dry_o1';
delete from auth.users where id = '00000000-0000-4000-8000-0000000000e1';
delete from public.profiles where id = '00000000-0000-4000-8000-0000000000e1';
delete from public.user_invites where email = 'dryrun-staff@test.invalid';
delete from public.staff where id = 'tmp_dry1';
-- (audit rows are never deleted: the audit log is append-only, enforced by a database trigger)
commit;
select (select count(*) from auth.users where email like '%test.invalid') users, (select count(*) from public.staff where id like 'tmp_%' or id like 'rls_%') staff,
 (select count(*) from public.email_outbox) outbox, (select count(*) from public.user_invites where email like '%test.invalid') invites, (select count(*) from public.audit_log) audit;
