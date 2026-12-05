-- =====================================================================================
-- Oct 7, 2026, follow-up to 2026-10-07_under16_live.sql (the owner via Right Hand, about 6:56 PM CT): the
-- under-16 flag uses the EXACT birthday for every role (heads and administrators too); the month rounding is
-- dropped from wct_under16_status ONLY. wct_age_status (month-only age eligibility, Oct 6) is not touched.
-- Everything else stays: p_on only for the owner / a direct DB session, staff see their own row, only
-- staff_id + true/false/null is returned, missing birth date = null. CREATE OR REPLACE keeps the grants.
--
-- HISTORY ONLY. Folded into supabase/schema.sql (the source of truth), which was applied live in one
-- transaction. Running this file on its own is also safe (idempotent). No data changes.
-- =====================================================================================
begin;
set local lock_timeout = '5s';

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

revoke all on function public.wct_under16_status(date) from public, anon;
grant execute on function public.wct_under16_status(date) to authenticated;

commit;
