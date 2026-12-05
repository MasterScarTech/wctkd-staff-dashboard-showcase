#!/usr/bin/env bash
# LIVE dry run of the reminder-email pipeline. NOTHING is emailed:
#   - a temp staff + login (dryrun-staff@test.invalid, fixed id ...e1) is created with the audit log paused
#     (wct.skip_audit), opts in, gets a "late" mark, a feedback note and a shift 90 min from now;
#   - send-email-reminders is called (1) without the secret -> 401, (2) in normal mode while the master
#     kill switch is OFF -> nothing claimed, (3) with dry_run + ids -> messages rendered by nodemailer's
#     stream (stub) transport, no SMTP connection;
#   - email-unsubscribe is called with a bad token (400) and the real one (200, reminders off);
#   - everything is deleted again by exact id. Audit rows are kept (append-only log): the one-click
#     unsubscribe adds one "system" row about the temp account per run.
# Needs: PGCONN + PGPASSWORD (session pooler) and /path/to/secrets/wct-email.env (CRON_SECRET).
set -euo pipefail
cd "$(dirname "$0")/.."
REF=YOUR_PROJECT_REF; FN=https://$REF.supabase.co/functions/v1
cleanup() { psql "$PGCONN" -X -q -f tests/email/dry_cleanup.sql >/dev/null; }
trap cleanup EXIT
[ "$(psql "$PGCONN" -X -At -c 'select sending_enabled from public.wct_email_settings')" = "f" ] || { echo "kill switch is ON - refusing to run"; exit 1; }
psql "$PGCONN" -X -q -f tests/email/dry_setup.sql >/dev/null
IDS=$(tr -d ' \n' < /tmp/wcs_dry_ids.txt); rm -f /tmp/wcs_dry_ids.txt
H=$(mktemp); chmod 600 $H; ( . /path/to/secrets/wct-email.env; printf 'x-wct-cron: %s\nContent-Type: application/json\n' "$CRON_SECRET" > $H )
fail=0; ok() { echo "PASS $1"; }; bad() { echo "FAIL $1"; fail=1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST $FN/send-email-reminders -d '{}')" = 401 ] && ok "sender refuses calls without the cron secret" || bad "no-secret call"
R=$(curl -s -X POST $FN/send-email-reminders -H @$H -d '{}'); echo "$R" | grep -q '"sent":0' && ok "normal mode with the kill switch OFF sends nothing" || bad "kill switch: $R"
D=$(curl -s -X POST $FN/send-email-reminders -H @$H -d "{\"dry_run\":true,\"ids\":[$IDS]}"); rm -f $H
echo "$D" | python3 -c "
import json,sys; d=json.load(sys.stdin); m=d['messages']
assert d['dry_run'] and d['smtp_used'] is False and d['count']==3, d
assert sorted(x['kind'] for x in m)==['marked_late','new_feedback','shift_2h']
assert all(x['has_list_unsubscribe'] and x['has_one_click'] and x['from']=='World Class Staff <owner@example.com>' for x in m)
assert not any('SECRET-FEEDBACK-TEXT' in x['text'] for x in m)
print('PASS dry run: 3 messages rendered (late, feedback, 2-hour shift), List-Unsubscribe + one-click headers, no feedback text, no SMTP')
f=[x for x in m if x['kind']=='new_feedback'][0]
body=f['text'].split('\n\n--\n')[0]
assert f['subject']=='You have new feedback', f['subject']
assert body=='Hi Dry Run Temp,\n\nYou have new feedback.\n\nRead it on the staff dashboard: https://staff.example.com', repr(body)
assert 'SECRET' not in f['text'] and 'Dry run' not in f['text'] and 'head instructor' not in f['text']
print('PASS feedback email is exactly: You have new feedback + the site link (no text, author or date)')
" || fail=1
T=$(echo "$D" | python3 -c "import json,sys,re; print(re.search(r't=([A-Za-z0-9_-]+)', json.load(sys.stdin)['messages'][0]['text']).group(1))")
U=00000000-0000-4000-8000-0000000000e1
[ "$(curl -s -o /dev/null -w '%{http_code}' "$FN/email-unsubscribe?u=$U&t=x$T")" = 400 ] && ok "unsubscribe rejects a forged token" || bad "forged token"
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$FN/email-unsubscribe?u=$U&t=$T" -d 'List-Unsubscribe=One-Click')" = 200 ] && ok "one-click unsubscribe accepted" || bad "unsubscribe"
[ "$(psql "$PGCONN" -X -At -c "select email_reminders from public.profiles where id = '$U'")" = f ] && ok "reminders are off after unsubscribing" || bad "still opted in"
[ "$(psql "$PGCONN" -X -At -c "select count(*) from public.email_outbox where profile_id = '$U' and status = 'sent'")" = 0 ] && ok "no outbox row ever reached 'sent'" || bad "something was sent"
exit $fail
