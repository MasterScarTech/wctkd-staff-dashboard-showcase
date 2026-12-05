-- =====================================================================================
-- Oct 7, 2026 (approved by the owner via Right Hand, 6:42 PM CT): under 16 is LIVE, computed from
-- staff_birth.birth_date against wct_today() (America/Chicago) or an explicit test date. Replaces the static
-- staff.under16 boolean, which is retired (kept for older app versions, always null).
--
-- HISTORY ONLY. Its contents are folded into supabase/schema.sql (the source of truth); schema.sql was
-- applied to the live project in one transaction (psql -1 -v ON_ERROR_STOP=1). Running this file on its
-- own is also safe (idempotent).
-- Checks: tests/rls_test.sql ("under 16" section), tests/audit_check.sql, tests/under16_test.sql.
-- Data: staff_birth, staff.level/level_since and level_history are untouched. The only data change is
-- staff.under16 -> null on the 15 rows (audited, 15 staff UPDATE rows in audit_log).
-- =====================================================================================
begin;
set local lock_timeout = '5s';

-- ---------- under 16: live from staff_birth (Oct 7 2026, approved by the owner 6:42 PM CT) ----------
-- Replaces the static staff.under16 boolean. Computed from staff_birth.birth_date against wct_today()
-- (America/Chicago), or an explicit date for tests. Missing birth date = null ("Not set"), never false.
-- The birth date itself never leaves the database: callers only get staff_id + true/false/null.
--   owner ........................ every staff row, exact (turns false on the 16th birthday)
--   head instructor / administrator every staff row they can read, MONTH precision: stays true until the 1st
--                                  of the month after the 16th birthday, so watching it day by day can't reveal
--                                  the day of birth (same rule as wct_age_status, the owner Oct 6 2026)
--   staff ........................ their own row only (they can already read their own birth date), exact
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
           public.wct_under16_at(b.birth_date, v_on,
             not (v_direct or v_role = 'owner' or (v_me is not null and s.id = v_me)))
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

-- wct_staff_policy(): legacy columns stay blank and under16 stays null on every insert/update.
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
revoke all on function public.wct_staff_policy() from public, anon, authenticated;

-- One-time: clear the stale static values (audited like any other change).
update public.staff set under16 = null where under16 is not null;

commit;
