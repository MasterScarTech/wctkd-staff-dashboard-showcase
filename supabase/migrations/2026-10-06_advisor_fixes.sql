-- =====================================================================================
-- Supabase advisor fixes, Oct 6, 2026 (after the Pro upgrade). Performance only; no behaviour change.
-- Also folded into supabase/schema.sql (the source of truth). Safe to re-run.
--   * auth_rls_initplan: profiles policies call auth.uid() once per query, not once per row
--     ((select auth.uid()) is evaluated as an init plan; the result is identical).
--   * unindexed_foreign_keys: covering indexes for the 5 foreign keys the advisor listed.
-- Checks: tests/rls_test.sql + tests/audit_check.sql (rolled back) on the live project.
-- =====================================================================================
begin;
set local lock_timeout = '5s';
alter policy wct_profiles_select on public.profiles
  using (id = (select auth.uid()) or public.wct_is_owner());
alter policy wct_profiles_update on public.profiles
  using (id = (select auth.uid()) or public.wct_is_owner())
  with check (id = (select auth.uid()) or public.wct_is_owner());
create index if not exists milestone_awards_milestone_idx on public.milestone_awards(milestone_id);
create index if not exists profiles_staff_idx on public.profiles(staff_id);
create index if not exists score_entries_cover_staff_idx on public.score_entries(cover_staff_id);
create index if not exists score_entries_covered_for_idx on public.score_entries(covered_for_id);
create index if not exists user_invites_staff_idx on public.user_invites(staff_id);
commit;
