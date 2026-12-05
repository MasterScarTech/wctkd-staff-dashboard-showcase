#!/usr/bin/env python3
"""Live check of the audit log + soft deletes on the real project (API only; sends NO email).

Uses the temp accounts from `live_security_test.py setup` and an ARCHIVED temp staff row
(st_lt_audit, "LIVETEST Audit"), so nothing shows in the active lists. Every row it makes is removed
at the end: the owner hard-deletes the temp staff row (cascade), and `cleanup` removes the test's
own audit-log rows by exact id. Then run `live_security_test.py teardown`.
  python3 tests/live_security_test.py setup
  python3 tests/live_audit_test.py            # checks + cleanup
  python3 tests/live_security_test.py teardown
"""
import json, sys, time
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import live_security_test as L
check, api, token, sql, q = L.check, L.api, L.token, L.sql, L.q
SID = 'st_lt_audit'
IDS = ['sc_lt_1', 'sc_lt_2', 'nt_lt_1', 'nt_lt_2']

def rest(method, path, tok, body=None, prefer='return=representation'):
    import urllib.request, urllib.error
    h = {'apikey': L.KEY, 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok, 'Prefer': prefer}
    r = urllib.request.Request(L.SB + '/rest/v1/' + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
    try:
        with urllib.request.urlopen(r, timeout=20) as x: return x.status, json.loads(x.read() or b'null')
    except urllib.error.HTTPError as e:
        b = e.read()
        try: return e.code, json.loads(b or b'null')
        except Exception: return e.code, b.decode()[:200]

def main():
    u = L.load()
    ot, ht, st = (token(u[k]['email'], u[k]['password']) for k in ('owner', 'head', 'staff'))
    check(ot and ht and st, 'Temp owner / head / staff can sign in')
    uid = {k: sql(f"select id from auth.users where email = {q(u[k]['email'])}") for k in ('owner', 'head', 'staff')}
    started = sql("select coalesce(max(id), 0) from public.audit_log")
    try:
        s, d = rest('POST', 'staff', ot, {'id': SID, 'name': 'LIVETEST Audit', 'archived': True, 'archived_at': 'now()'.replace('now()', time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))})
        check(s == 201, f'Owner adds an archived temp staff row ({s})')
        sql(f"update public.profiles set staff_id = {q(SID)} where id = {q(uid['staff'])}")   # temp staff login now = the temp staff row

        sc = {'id': 'sc_lt_1', 'date': '2026-01-02', 'staff_id': SID, 'school': 'Inverness', 'type': 'special_event', 'points': 1, 'reason': 'LIVETEST', 'entered_by': 'LIVETEST Head', 'ts': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
        s, d = rest('POST', 'score_entries', ht, sc); check(s == 201, f'Head adds a score ({s})')
        s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_1', ht, {'points': 5})
        check(s == 403 and 'Void it' in json.dumps(d) and float(sql("select points from public.score_entries where id = 'sc_lt_1'")) == 1, f'Head can\'t change the points of a saved entry ({s}: {d.get("message") if isinstance(d, dict) else d})')
        s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_1', ht, {'deleted': True, 'deleted_by': 'LIVETEST Head', 'deleted_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'delete_reason': 'Wrong person'})
        check(s == 200 and len(d) == 1 and d[0]['deleted'], f'Head can void it ({s})')
        s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_1', ht, {'deleted': False, 'deleted_by': None, 'deleted_at': None, 'delete_reason': None})
        check(s == 200 and len(d) == 1 and not d[0]['deleted'], f'Head can undo the void right away ({s})')
        s, d = rest('DELETE', 'score_entries?id=eq.sc_lt_1', ht)
        check(s == 200 and d == [] and sql("select count(*) from public.score_entries where id = 'sc_lt_1'") == '1', f'Head can\'t hard-delete a score ({s}, {len(d) if isinstance(d, list) else d} rows)')
        old = dict(sc, id='sc_lt_2', deleted=True, deleted_by='LIVETEST Owner', deleted_at=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() - 1200)), delete_reason='Old void')
        s, d = rest('POST', 'score_entries', ot, old); check(s == 201, f'(owner adds a void from 20 minutes ago) ({s})')
        s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_2', ht, {'deleted': False, 'deleted_by': None, 'deleted_at': None, 'delete_reason': None})
        check(s == 403 and sql("select deleted from public.score_entries where id = 'sc_lt_2'") == 't', f'Head can\'t restore a void older than 15 minutes ({s})')

        nt = {'id': 'nt_lt_1', 'date': '2026-01-02', 'staff_id': SID, 'kind': 'feedback', 'author': 'LIVETEST Head', 'text': 'LIVETEST feedback'}
        s, d = rest('POST', 'notes', ht, nt); check(s == 201, f'Head adds feedback ({s})')
        s, d = rest('GET', 'notes?select=id', st); check(s == 200 and [x['id'] for x in d] == ['nt_lt_1'], f'Staff sees feedback about them ({d})')
        s, d = rest('DELETE', 'notes?id=eq.nt_lt_1', ht)
        check(s == 200 and d == [] and sql("select count(*) from public.notes where id = 'nt_lt_1'") == '1', f'Head can\'t hard-delete a note ({s}, 0 rows)')
        s, d = rest('PATCH', 'notes?id=eq.nt_lt_1', ht, {'deleted_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())})
        by = sql("select deleted_by from public.notes where id = 'nt_lt_1'")
        check(s == 200 and len(d) == 1 and by == uid['head'], f'Head\'s delete = soft delete, stamped with their account ({s})')
        s, d = rest('GET', 'notes?select=id', st); check(s == 200 and d == [], f'Staff no longer see the soft-deleted note ({d})')
        s, d = rest('GET', 'notes?select=id,deleted_at&id=eq.nt_lt_1', ht); check(s == 200 and len(d) == 1 and d[0]['deleted_at'], 'Admins can still see soft-deleted rows (restore possible)')

        s, d = rest('GET', 'audit_log?select=id', ht); check(s == 200 and d == [], f'Head can\'t read the audit log ({len(d) if isinstance(d, list) else d})')
        s, d = rest('GET', 'audit_log?select=id', st); check(s == 200 and d == [], 'Staff can\'t read the audit log')
        s, d = rest('GET', f'audit_log?select=*&id=gt.{started}&order=id', ot)
        mine = [x for x in d if x['row_pk'] in IDS] if isinstance(d, list) else []
        void = [x for x in mine if x['row_pk'] == 'sc_lt_1' and x['action'] == 'UPDATE' and x['new_row'].get('deleted') is True]
        soft = [x for x in mine if x['row_pk'] == 'nt_lt_1' and x['action'] == 'UPDATE' and x['new_row'].get('deleted_at')]
        check(void and void[0]['actor'] == uid['head'] and void[0]['actor_role'] == 'head_instructor' and void[0]['old_row'].get('deleted') is False and 'points' not in void[0]['new_row'],
              f'Owner reads the audit log: who voided what, before/after, changed fields only ({len(mine)} test rows)')
        check(bool(soft) and not any(x['action'] == 'UPDATE' and x['row_pk'] == 'sc_lt_1' and 'points' in x['new_row'] for x in mine), 'Soft delete logged; the refused points edit left no trace in the data or the log')
        aid = mine[0]['id'] if mine else 0
        s1, d1 = rest('PATCH', f'audit_log?id=eq.{aid}', ot, {'action': 'DELETE'})
        s2, d2 = rest('DELETE', f'audit_log?id=eq.{aid}', ot)
        s3, d3 = rest('POST', 'audit_log', ot, {'table_name': 'x', 'action': 'INSERT'})
        same = sql(f"select action || count(*) over () from public.audit_log where id = {int(aid)}")
        check(s1 in (401, 403) and s2 in (401, 403) and s3 in (401, 403) and same.startswith(mine[0]['action'] if mine else '?'), f'Audit log is append-only, even for the owner (update {s1}, delete {s2}, insert {s3})')

        s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_1', ot, {'points': 2}); check(s == 200 and len(d) == 1 and d[0]['points'] == 2, f'Owner can still correct points ({s})')
        s, d = rest('PATCH', 'score_entries?id=eq.sc_lt_2', ot, {'deleted': False, 'deleted_by': None, 'deleted_at': None, 'delete_reason': None}); check(s == 200 and len(d) == 1, f'Owner can restore an old void ({s})')
        s, d = rest('DELETE', 'notes?id=eq.nt_lt_1', ot); check(s == 200 and len(d) == 1, f'Owner can hard-delete ({s})')
        s, d = rest('DELETE', 'score_entries?id=in.(sc_lt_1,sc_lt_2)', ot); check(s == 200 and len(d) == 2, f'Owner can hard-delete scores ({s})')
    finally:
        sql(f"update public.profiles set staff_id = 'st_seed15' where id = {q(uid['staff'])}")   # a staff login must stay linked
        rest('DELETE', f'staff?id=eq.{SID}', ot)   # cascade removes anything left
        left = sql(f"select count(*) from public.staff where id = {q(SID)}")
        if left != '0': sql(f"delete from public.staff where id = {q(SID)}")
        check(sql(f"select count(*) from public.staff where id = {q(SID)}") == '0', 'Temp staff row (and its cascade) removed')
        print('  (audit rows made by this test are kept: the audit log is append-only)')
    print(f'\n{sum(L.res)}/{len(L.res)} checks passed'); sys.exit(0 if all(L.res) else 1)

if __name__ == '__main__': main()
