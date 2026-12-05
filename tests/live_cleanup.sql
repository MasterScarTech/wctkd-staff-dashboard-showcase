-- After the live tests: remove the temporary wct-livetest-* users and ALL activity data, then re-run supabase/seed.sql.
-- DANGER: wipes every score/note/review. Only for a project that holds test data (i.e. before go-live).
begin;
delete from auth.users where email like 'wct-livetest-%@example.com';
delete from public.profiles where id not in (select id from auth.users);
delete from public.user_invites where email like 'wct-livetest-%@example.com';
delete from public.score_entries; delete from public.notes; delete from public.reviews; delete from public.level_history;
delete from public.checklist_items; delete from public.milestone_awards; delete from public.schedule_overrides;
delete from public.shifts; delete from public.milestones; delete from public.checklist_templates; delete from public.app_settings;
delete from public.staff;
commit;
