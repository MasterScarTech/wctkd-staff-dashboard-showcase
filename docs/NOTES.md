# World Class Staff Dashboard: cloud version

The v1 dashboard (`../wct-staff-dashboard`) kept everything in one browser. This version keeps the
data in **Supabase** (Postgres + Auth + Realtime), so every device sees the same roster, scores,
notes and checklists. Changes show up on other devices within a second or two.
The site itself is static HTML/JS (no build step) and is hosted on **Cloudflare Pages**.

## Who sees what
| Role | Gets |
|---|---|
| **Owner** (the owner) | Everything, plus: delete staff, edit checklist templates and milestones, Users & invites, the audit log (More › Audit log), import a v1 backup |
| **Head instructor** | Full dashboard: scoring, levels, checklists, schedule for everyone; **notes, reviews, private profile notes and staff phone/email only for the school(s) the owner assigns** (none until assigned). Never sees birth dates (eligibility status instead, to the month only). Can't delete staff, edit templates/milestones, or manage users |
| **Administrator** | Full-time, **not tracked** (login only, no staff row, never scored or listed). Marks attendance, adds/voids points and **checks checklist items off** for staff; reads the roster, schedule and log; age eligibility status only (month only). No phone/email/birth dates, notes, reviews, private notes, staff/schedule/checklist-item edits, templates, users or audit log. Only the owner assigns it. 2-step login required (see DEPLOY.md § 8) |
| **Staff** | Only their own page: points, level, checklist (can't check items off themselves), **My path to next level**, next-level requirements, their own phone/email/birth date, an opt-in **email reminders** switch, feedback written about them, their shifts, top-3 leaderboard (positive totals only). Read-only. Never sees private profile notes (`staff_private`) |
| **Disabled** | Signed in but sees nothing (the default for anyone who wasn't invited) |

Row Level Security in `supabase/schema.sql` enforces all of this **in the database**, not just in the UI.
The publishable key in `site/js/config.js` is public by design. Never put a `service_role` or secret key in `site/`.

Security (details and the owner's switches in DEPLOY.md § 7):
* no roster or shift times in the public files;
* not indexed by search engines; `*.pages.dev` redirects to www;
* self-hosted supabase-js (CSP: scripts only from this site plus Cloudflare Turnstile);
* owner/head/administrator sessions lock after 12 idle hours (password unlock, 2-step stays on); staff stay signed in on their device (30-day server limit); every full sign-out wipes the device cache;
* password changes need the current password;
* 10+ character passwords with letters and digits;
* 1-hour single-use PKCE invite/reset links;
* TOTP 2-step login, **required for owner/head** (database switch `wct_security.mfa_enforced`, on since Oct 6);
* Cloudflare Turnstile CAPTCHA on sign-in / forgot / change password, enforced by Supabase Auth;
* append-only, owner-only audit log of every change; soft deletes; head instructors void/undo instead of editing or deleting past points;
* staff data policy (DEPLOY.md § 9-10): owner-only birth dates, age eligibility shown to the month only, school-scoped head instructors, no guardian data, phone/email **and the login** auto-deleted 6 months after a last day (points/attendance/checklist/audit history kept);
* owner accounts can never be deleted (database guard on profiles and on auth.users);
* the audit log is append-only **in the database**: a trigger refuses UPDATE/DELETE/TRUNCATE for every role, postgres and service_role included (bypass only by the owner-run SQL in DEPLOY.md § 11); phone/email values are never logged;
* opt-in reminder emails behind a master kill switch (**OFF** until staff are invited and the owner OKs it), 25/hour cap, one-click signed unsubscribe; the feedback email only says "You have new feedback" + the link;
* installable app (PWA) whose service worker caches only the static shell, never Supabase or staff data.

## Folder layout
```
site/                     <- the whole website (deploy this folder)
  index.html, _headers    (security headers + CSP for Cloudflare Pages), robots.txt, _routes.json
  manifest.webmanifest, sw.js, icons/   installable app: manifest, static-shell service worker, icons
  js/config.js            <- the ONLY file to edit per Supabase project (also idle minutes, Turnstile key)
  js/cloud.js             sync engine: outbox, retries, offline cache, realtime
  js/auth.js              sign-in, 2-step login, idle sign-out, forgot/set/change password, invites, sign-out
  js/vendor/              self-hosted supabase-js (pinned version, SRI)
  js/seed.js              empty in public; the real roster is only in the database
  js/mock-supabase.js     TEST MODE only (localhost + ?mock=1); never deployed
  js/mock-seed.js         TEST MODE only: the real roster for tests; never deployed
  js/store.js, views-*.js, ui.js, ...  the v1 app, adapted
functions/_middleware.js  Pages Function: *.pages.dev -> https://staff.example.com (301)
supabase/
  schema.sql              tables, RLS policies, triggers, RPCs, realtime, 2-step switch (idempotent)
  migrations/             history only (already folded into schema.sql): audit log + soft deletes, applied Oct 6
  seed.sql                15 staff, 39 shifts, 4 checklist templates, 3 placeholder milestones
  bootstrap_owner.sql     makes the owner the owner (put his email in, run once)
  cron.sql                pg_cron jobs (reminder queue, sender tick, 6-month contact + login deletion) + Vault secret
  functions/invite-user/  edge function: "Invite" button emails the invite directly (needs SMTP)
  functions/send-email-reminders/  opt-in reminder sender (cron only; nothing while the kill switch is off; dry-run mode)
  functions/email-unsubscribe/     one-click unsubscribe (signed token; can only turn reminders off)
  functions/owner-link/   RETIRED stub (was the owner's no-email invite link)
  email-templates/        branded Invite + Reset password emails
  auth-config.toml        SMTP / link expiry / password rules / MFA / template settings for `supabase config push`
tests/                    automated tests (see below)
tools/                    deploy_pages.sh, make_icons.py, generators for seed.sql and the schedule templates
screenshots/              test-mode screenshots (desktop + phone)
DEPLOY.md                 status, step-by-step setup, deploy (tools/deploy_pages.sh) and custom domain
```

## How sync works
* Every change is written to the screen immediately and queued in an **outbox** (saved on the device).
  The outbox uploads to Supabase right away, or retries automatically (2 s → 60 s backoff) if the network or server is down.
* The top-bar pill shows `Saved` / `Saving…` / `Offline · N waiting` / `Sync problem`.
  A banner explains when you're working from the device copy.
* If the server rejects a change (for example a permission problem), the change is undone on screen and a message says why.
* Other devices get changes through Realtime. They also refetch when the tab regains focus, when the network comes back, and every 60 s if Realtime is unavailable.
* Two people editing the *same field* at the same moment: the last save wins.
  Scores are separate rows, so two people scoring different shifts never collide.
* Signing out clears this person's cached data from the device. Queued changes trigger a warning first.
  Owner/head sessions also sign out by themselves after 30 minutes without activity, and the cache is wiped the same way.

## Moving v1 data across
In v1: **More › Backup › Export**. In the cloud version, as owner: **Settings › Import v1 backup**, then type `REPLACE`.
This replaces the cloud data with the backup. It was tested with a real v1 export: 420 scores, checklist progress, levels, notes and reviews.

## Tests
| Test | What | Result (Oct 6) |
|---|---|---|
| `node tests/roundtrip_test.js` | state → DB rows → state is lossless (incl. private notes) | PASS (102 rows identical) |
| `psql -f tests/rls_test.sql` | RLS for anon / disabled / staff / head / **administrator** / owner, private notes, leaderboard shape, invite triggers, administrator never linked to staff, last-owner guard, 2-step switch on/off incl. administrators (rolled back; switches 2-step off inside the transaction, so safe on the live project) | **52 PASS on the real project** (Oct 7, 6:52 PM CT; now checks against real data), incl. live under 16 for every role (Oct 7), age eligibility to the month only (no flip on the birthday, no other RPC/view with birth dates), login deletion after 6 months (history md5-identical, owner guard, one audit entry each), foreign-key guard, checklist check-offs (staff refused), data policy for every role (owner, head with one school, unassigned head, administrator, staff, no access), departure/last day, 6-month contact deletion, email queue/kill switch/25-per-hour cap |
| `python3 tests/e2e_test.py` | the whole v1 feature suite, in test mode | 360/360 |
| `python3 tests/cloud_test.py` | roles, offline queue, retries, realtime, invites, v1 import, contrast, public files, change password, idle sign-out, reset links, 2-step login, CAPTCHA (test mode), **administrator role** (invite without staff link, limits, server rules, 2-step setup), **owner audit log viewer** (filters), points rule text, birth dates (no under-16 UI) | 154/154 |
| `python3 tests/smoke_live.py [url]` | deployed site: headers/CSP (no CDN), robots/noindex, pages.dev redirect, no roster in public files, vendor SRI, sign-in renders with the Turnstile widget, server refuses sign-in without a CAPTCHA token, anon blocked | **36/36 on https://staff.example.com** (Oct 6, 3:30 PM CT; + manifest, icons, service worker caching only the shell) |
| `psql -f tests/under16_test.sql` | under 16 live from `staff_birth`, exact birthday for every role (Oct 7): today and 2027-02-18 for owner, head, administrator and each person's own staff login (non-owner date simulated by a rolled-back `wct_today()` override), p_on owner-only, birth-date leak scan (rolled back; prints names + true/false only) | **8 PASS on the real project** (Oct 7, 7:00 PM CT) |
| `python3 tests/under16_ui_test.py` | under 16 in the app (test mode): live true/false/null per role (exact birthday), override owner-only, retired column stores nothing, no under-16 tags | 12/12 |
| `python3 tests/release_oct6_test.py` | Oct 6 afternoon release in test mode: month-only eligibility (owner, administrator, birthday this month, head promote warning), administrator check-offs (+audit) and staff refused, path card, reminders opt-in, owner email card, school-scoped / unassigned head, administrator without contacts/birth dates, last-day prompts; PWA (manifest, icons, worker registered, cache = shell only, offline start) | 50/50 |
| `python3 tests/wrap_test.py` | no cut-off text: every role's screens at 360, 390 and 1280 px — no ellipsis/hidden overflow on tiles, chips, names or checklist previews, and every dropdown wide enough for its current choice | 27/27 |
| `python3 tests/session_test.py` | idle LOCK by role in test mode: owner/head/administrator lock at 12 h (password unlock keeps aal2; wrong password stays locked), staff never lock, full sign-out then 2-step, nothing signs out on close, service worker never caches tokens | 38/38 |
| `DISPLAY=:8 python3 tests/live_session_test.py` | **safe on the live project, no email**: temp staff + head. Staff: relaunch + token refresh + 13 h idle, no token in Cache Storage, password change ends the other device. Head: 2-step kept across relaunch/refresh; 12 h 1 m locks; unlock keeps aal2; full sign-out then 2-step | 26/26 |
| `tests/email_dry_run.sh` | **live, sends nothing**: temp account (`...0000e1`), sender refuses without the cron secret, kill switch OFF sends 0, dry run renders 3 messages with a stub transport (no SMTP), the feedback email is exactly "You have new feedback" + the link, unsubscribe forged 400 / real 200; deletes the temp rows by exact id (audit rows are kept: the log is append-only). Refuses to run if the kill switch is on | 8/8 (Oct 6, 3:25 PM CT) |
| `python3 tests/retention_live_test.py` | **live, committed, sends nothing**: temp accounts `...f1-f3` (@test.invalid) + temp staff with backdated last days; runs the exact pg_cron command; 7-month leaver's login deleted, 5-month leaver and a temp owner kept, owner guard refuses, history and existing audit rows byte-identical, one audit entry; removes everything by exact id (its audit rows stay). Refuses to run if a real staff member is due | 13/13 (Oct 6, 3:24 PM CT) |
| `python3 tests/live_security_test.py setup / run / link URL / forgot / teardown` | **safe on the live project**: temp owner/head/staff only. API access checks, change password, idle sign-out, TOTP enroll/challenge, real invite + reset email to owner@example.com (`run`/`forgot` SEND EMAIL; `setup`/`teardown` don't). With CAPTCHA on it signs in through headed Chrome | 35/35 + invite link 7/7 + reset link 7/7 (before CAPTCHA) |
| `psql -f tests/audit_check.sql` | audit log (incl. `actor_email`), soft deletes, head-instructor score guard, **append-only for postgres/service_role (UPDATE, DELETE, TRUNCATE, replica mode)** (rolled back; safe on the live project) | **21 PASS on the real project** (Oct 7, 6:52 PM CT; incl. under-16 auditing) |
| `python3 tests/live_audit_test.py` | **live**, after `live_security_test.py setup`: head void/undo, can't edit points or hard-delete, staff never see soft-deleted rows, audit append-only, owner full control; removes its own rows | **25/25** |
| `python3 tests/live_mfa_test.py` | **live**, headed Chrome, switch ON: owner/head without 2-step see the setup screen and no data; TOTP enroll with pyotp; owner aal1 refused (no reads, no writes), aal2 full access; staff unaffected | **22/22** |
| `python3 tests/live_captcha_test.py` | **live**, headed Chrome: widget on sign-in + forgot, real-token sign-in (owner/head), server refuses no/forged token, invite-user dry run (no email) | **12/12** |
| `python3 tests/live_admin_test.py` / `cleanup` | **live**, headed Chrome, after `live_security_test.py setup`: administrator routed to 2-step setup, sets up TOTP in the live app (pyotp), adds points in the UI; server rules (add/void/undo yes; edit/hard-delete/notes/reviews/schedule/staff/templates/roles/invites/audit log no; aal1 nothing); never linkable to staff; audit actor/role/email + before/after; owner assigns/revokes, head can't; invite-user dry runs (no email); owner audit viewer; birth date stored exactly; points rule text. `cleanup` removes the temp staff row, temp accounts and their audit rows by exact id | **52/52** (Oct 6) |
| `python3 tests/live_test.py`, `tests/live_import_test.py` | **pre-go-live only**: their cleanup (`live_cleanup.sql`) / import **wipe all activity data**. Never run them against the live project | n/a |

Test mode: `python3 tests/serve.py`, then open `http://127.0.0.1:<port>/index.html?mock=1`.
The test accounts are `owner@wct.test` / `owner-pass-1`, `head@wct.test` / `head-pass-1` and `staff@wct.test` / `staff-pass-1` (2-step code in test mode: `246810`).
Test mode keeps everything in the browser and never contacts Supabase.

`live_security_test.py` creates its temporary users with SQL, keeps their random passwords in `/tmp/wct-sec-users.json` (mode 600), and its `teardown` deletes exactly those accounts (it first demotes its temp owner, because the database never lets an owner account be deleted).
It checks that nothing else changed: data counts, the 2-step switch, and the owner's account.
