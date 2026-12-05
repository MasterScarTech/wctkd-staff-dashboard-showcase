-- Oct 13 2026: stale browser tabs kept saving the pre-Oct-12 point values. On INSERT only, set points from the
-- current point table for every fixed-value type (custom 'adjust' keeps the points it was given). Existing rows are
-- never touched (no recalculation). Keep in sync with SCORE_TYPES in site/js/store.js.
create or replace function public.wct_score_points() returns trigger language plpgsql set search_path = '' as $$
begin
  new.points := case new.type
    when 'showed' then 0 when 'late' then -0.5 when 'noshow_cover' then -1 when 'noshow' then -2
    when 'missed_meeting' then -1 when 'made_meeting' then 0.5 when 'special_event' then 1 when 'covered' then 1
    else new.points end;
  return new;
end $$;
revoke all on function public.wct_score_points() from public, anon, authenticated;
drop trigger if exists wct_score_points on public.score_entries;
create trigger wct_score_points before insert on public.score_entries for each row execute function public.wct_score_points();
