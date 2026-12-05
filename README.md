# WCTKD Staff Dashboard (showcase copy)

A private, invite-only web app that runs the **assistant-instructor program** at a two-location martial arts school (Hoover and Inverness, Alabama). Owners, head instructors and administrators track attendance, points, levels, checklists, reviews and the weekly shift schedule; each staff member sees only their own page.

> Built with Grok Bot. This is a sanitized showcase copy: no keys, no real roster, no personal data, fresh git history. Every hostname, key and ID is a placeholder (see `.env.example`).

## The problem
A school with two locations and a few dozen part-time assistant instructors was running staff accountability out of spreadsheets, texts and memory: who showed up, who was late, who is ready to move up a level, who still owes a checklist, who is working Saturday. The owner needed one place that is fast on a phone, shows each location separately, and keeps staff contact details and notes private.

## What it does
- **Points and attendance log** per staff member and per school: made-meeting, late, no-show, special event, with month, year and all-time leaderboards.
- **Levels and checklists:** assistant-instructor development levels, milestones, head-instructor promotion warnings (for example a staffer about to turn 15).
- **Notes and monthly reviews** (teaching, energy, leadership) with an append-only, audited history.
- **Weekly shift schedule** by school, with CSV/XLSX import and optional day-before / two-hours-before email reminders (opt-in, master kill switch).
- **Roles:** owner, head instructor, administrator, staff. What each can see is enforced by the database (Row Level Security), not just the UI.
- **Security:** TOTP 2-step sign-in, Cloudflare Turnstile on sign-in, idle lock screen for privileged roles, audit log, soft delete, and automatic deletion of a departed staffer's phone and email after 6 months.
- **Realtime sync** across devices, installable as a phone app (PWA, service worker).
- **Nightly encrypted database backup** via GitHub Actions to cloud storage, with a restore runbook.

## Stack
| Layer | Tech |
|---|---|
| Front end | Static HTML, CSS and vanilla JavaScript in `site/` (no build step), PWA |
| Hosting | Cloudflare Pages, plus a Pages Function (`functions/_middleware.js`) |
| Data / auth | Supabase: Postgres + RLS, Auth with TOTP MFA, Realtime, pg_cron, Vault |
| Server code | Supabase Edge Functions in TypeScript (`supabase/functions/`): invites, reminder emails, unsubscribe |
| Tests | Python + Playwright, SQL checks (`tests/`) |
| Ops | Bash/Python backup and restore (`backup/`), GitHub Actions nightly workflow |

## Layout
```
site/        the web app (index.html, css/, js/)
supabase/    schema.sql, migrations/, cron.sql, edge functions, email templates
backup/      encrypted backup scripts and restore runbook
tests/       integration and security tests (reference; they need your own Supabase project)
docs/        NOTES.md (design notes) and OPERATIONS.md (original operations README)
```

## Run it yourself
1. Create a Supabase project, run `supabase/schema.sql` then `supabase/cron.sql`.
2. Put your project URL and publishable key in `site/js/config.js`.
3. `tools/fetch_vendor.sh` downloads the pinned, checksum-verified Supabase JS library.
4. Serve `site/` locally (`tests/serve.py`) or deploy it to Cloudflare Pages.

## What was removed for this copy
Real roster and schedule data, Supabase project URL and keys, Turnstile key, domain names, owner/staff names and emails, curriculum documents, screenshots and the old git history. Hostnames use `example.com`.

## Provenance
Built by the school owner (6th degree black belt, 28 years teaching) with Grok Bot.

## Note on the backup workflow
The nightly GitHub Actions workflow is stored as `backup/github-workflow/nightly-backup.yml.example`. To use it, copy it to `.github/workflows/nightly-backup.yml` in your own repo and add the secrets listed in `backup/GITHUB_ACTIONS_BACKUP.md`.
