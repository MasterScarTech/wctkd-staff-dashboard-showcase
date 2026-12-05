#!/usr/bin/env python3
"""LIVE test of the 6-month login deletion, COMMITTED (not rolled back), then cleaned up by exact id (audit rows stay: the log is append-only).
Sends nothing (no email, no invite: temp accounts are inserted with SQL, @test.invalid).

  temp staff tmp_ret1 (last day 7 months ago, archived) + login ...f1 (staff)      -> login deleted
  temp staff tmp_ret2 (last day 5 months ago, archived) + login ...f2 (staff)      -> kept
  temp OWNER login ...f3 linked to tmp_ret1                                         -> kept (hard guard)
History for tmp_ret1 (points, attendance, schedule, checklist, feedback, level, audit rows incl. ones whose
actor is ...f1) must be byte-identical afterwards. The daily job is run with the EXACT command pg_cron runs
(cron.job 'wct-contact-retention'), as the same database role (postgres).
Refuses to run if any real staff member is already due (so the job can't touch real data during the test).
Needs PGCONN + PGPASSWORD (session pooler)."""
import os, subprocess, sys

CONN = os.environ['PGCONN']
F1, F2, F3 = ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000f3')
EMAILS = ('ret-f1@test.invalid', 'ret-f2@test.invalid', 'ret-f3@test.invalid')
STAFF = ('tmp_ret1', 'tmp_ret2')
ROWS = ('tmp_ret_sc1', 'tmp_ret_sc2', 'tmp_ret_sh', 'tmp_ret_ck', 'tmp_ret_nt', 'tmp_ret_lh')
res = []

def sql(q, ok_err=False):
    p = subprocess.run(['psql', CONN, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], capture_output=True, text=True)
    if p.returncode and not ok_err: raise SystemExit('SQL error: ' + p.stderr.strip())
    return (p.stdout.strip(), p.stderr.strip()) if ok_err else p.stdout.strip()

def check(c, msg): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + msg)

ids = lambda xs: ','.join("'" + x + "'" for x in xs)
HIST = f"""select md5(coalesce(string_agg(t, '|' order by t), '')) from (
  select 'sc' || row(x.*)::text t from public.score_entries x where x.staff_id = 'tmp_ret1'
  union all select 'sh' || row(x.*)::text from public.shifts x where x.staff_id = 'tmp_ret1'
  union all select 'ck' || row(x.*)::text from public.checklist_items x where x.staff_id = 'tmp_ret1'
  union all select 'nt' || row(x.*)::text from public.notes x where x.staff_id = 'tmp_ret1'
  union all select 'lh' || row(x.*)::text from public.level_history x where x.staff_id = 'tmp_ret1'
  union all select 'st' || row(x.*)::text from public.staff x where x.id = 'tmp_ret1') z"""

def cleanup():
    sql(f"""begin; set local wct.skip_audit = 'on';
update public.profiles set role = 'disabled' where id = '{F3}' and role = 'owner';   -- owners can't be deleted: demote the TEMP owner first
delete from auth.users where id in ({ids((F1, F2, F3))});
delete from public.user_invites where email in ({ids(EMAILS)});
delete from public.staff where id in ({ids(STAFF)});
commit;""")   # audit rows are never deleted (append-only log, enforced by a database trigger)
    left = sql(f"""select (select count(*) from auth.users where id in ({ids((F1, F2, F3))})) + (select count(*) from public.profiles where id in ({ids((F1, F2, F3))}))
      + (select count(*) from public.user_invites where email in ({ids(EMAILS)})) + (select count(*) from public.staff where id in ({ids(STAFF)}))
      + (select count(*) from public.score_entries where id in ({ids(ROWS)}))""")
    check(left == '0', f'cleanup by exact id: nothing left ({left})')

def main():
    due = sql("select count(*) from public.staff where id not like 'tmp_%' and last_day is not null and last_day <= (public.wct_today() - interval '6 months')::date")
    if due != '0': raise SystemExit(f'{due} real staff already due for deletion - refusing to run the live job in a test')
    audit0 = sql('select count(*) from public.audit_log')
    try:
        sql(f"""begin; set local wct.skip_audit = 'on';
insert into public.staff (id, name, schools, level, archived, archived_at, last_day) values
  ('tmp_ret1', 'Retention Temp 7mo', '{{Hoover}}', 1, true, now(), (public.wct_today() - interval '7 months')::date),
  ('tmp_ret2', 'Retention Temp 5mo', '{{Hoover}}', 1, true, now(), (public.wct_today() - interval '5 months')::date);
insert into public.user_invites (email, role, staff_id) values ('{EMAILS[0]}', 'staff', 'tmp_ret1'), ('{EMAILS[1]}', 'staff', 'tmp_ret2'), ('{EMAILS[2]}', 'owner', null);
insert into auth.users (id, email) values ('{F1}', '{EMAILS[0]}'), ('{F2}', '{EMAILS[1]}'), ('{F3}', '{EMAILS[2]}');
update public.profiles set staff_id = 'tmp_ret1' where id = '{F3}';
commit;""")
        # history, audited normally; one entry written "by" the leaver's login (actor + entered_by_user = f1)
        sql(f"""begin; set local "request.jwt.claim.sub" = '{F1}';
insert into public.score_entries (id, date, staff_id, school, type, points, reason, entered_by) values ('tmp_ret_sc1', '2026-03-02', 'tmp_ret1', 'Hoover', 'showed', 0, 'Showed', 'Temp');
commit;""")
        sql(f"""insert into public.score_entries (id, date, staff_id, school, type, points, reason, entered_by) values ('tmp_ret_sc2', '2026-03-03', 'tmp_ret1', 'Hoover', 'late', -0.5, 'Late', 'Temp');
insert into public.shifts (id, staff_id, school, dow, start_time, end_time) values ('tmp_ret_sh', 'tmp_ret1', 'Hoover', 2, '16:00', '18:00');
insert into public.checklist_items (id, staff_id, text, done, done_date) values ('tmp_ret_ck', 'tmp_ret1', 'Temp item', true, '2026-03-01');
insert into public.notes (id, date, staff_id, kind, author, text) values ('tmp_ret_nt', '2026-03-02', 'tmp_ret1', 'feedback', 'Temp', 'kept');
insert into public.level_history (id, staff_id, level, date) values ('tmp_ret_lh', 'tmp_ret1', 1, '2026-01-01');""")
        hist0, amax = sql(HIST), sql('select max(id) from public.audit_log')
        aud0 = sql(f'select md5(string_agg(row(a.*)::text, \',\' order by a.id)) from public.audit_log a where a.id <= {amax}')
        check(sql(f"select count(*) from public.audit_log where actor = '{F1}'") != '0' and sql("select entered_by_user from public.score_entries where id = 'tmp_ret_sc1'") == F1,
              'fixture: history rows and audit rows written by the leaver\'s login exist')
        # owner guard on the temp owner (never on a real account)
        _, err = sql(f"delete from auth.users where id = '{F3}'", ok_err=True)
        check('Owner accounts can never be deleted' in err and sql(f"select count(*) from auth.users where id = '{F3}'") == '1', 'owner guard: deleting an owner\'s auth user is refused')
        _, err = sql(f"delete from public.profiles where id = '{F3}'", ok_err=True)
        check('Owner accounts can never be deleted' in err, 'owner guard: deleting an owner profile is refused')
        cmd = sql("select command from cron.job where jobname = 'wct-contact-retention'")
        check(cmd == 'select public.wct_purge_departed_contacts()' and sql("select username || ' ' || schedule || ' ' || active from cron.job where jobname = 'wct-contact-retention'") == 'postgres 15 8 * * * true',
              'daily job scheduled (08:15 UTC = 3:15 AM CT) as postgres')
        n = sql(cmd)
        check(n == '1', f'the job (exact cron command) deleted exactly 1 login ({n})')
        check(sql(f"select count(*) from auth.users where id = '{F1}'") == '0' and sql(f"select count(*) from public.profiles where id = '{F1}'") == '0'
              and sql(f"select count(*) from public.user_invites where email = '{EMAILS[0]}'") == '0', '7-month leaver: login, profile and invite deleted')
        check(sql(f"select count(*) from auth.users where id in ('{F2}', '{F3}')") == '2' and sql(f"select role from public.profiles where id = '{F3}'") == 'owner',
              '5-month leaver login kept; owner linked to the leaver kept')
        check(sql(HIST) == hist0, 'points, attendance, schedule, checklist, feedback, level history and the staff record are byte-identical')
        check(sql(f'select md5(string_agg(row(a.*)::text, \',\' order by a.id)) from public.audit_log a where a.id <= {amax}') == aud0, 'every existing audit row is unchanged (incl. rows whose actor was the deleted login)')
        new = sql(f"select count(*) || ' ' || string_agg(table_name || ':' || action || ':' || actor_role || ':' || row_pk, ',') from public.audit_log where id > {amax}")
        check(new == f'1 auth.users:DELETE:system:{F1}', f'one audit entry for the deletion ({new})')
        check(sql(cmd) == '0', 'running the job again deletes nothing more')
    finally:
        cleanup()
    a1 = sql('select count(*) from public.audit_log')
    check(int(a1) >= int(audit0), f'audit log never shrinks ({audit0} -> {a1}; the test\'s own rows stay, append-only)')
    print(f'\n{sum(res)}/{len(res)} checks passed'); sys.exit(0 if all(res) else 1)

main()
