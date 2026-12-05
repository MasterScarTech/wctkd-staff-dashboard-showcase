# World Class Staff (staff.example.com)

Staff dashboard for World Class Tae Kwon Do (Inverness and Hoover). Owners, head
instructors and administrators use it to track assistant-instructor attendance, points,
levels, checklists, notes and the weekly schedule. Staff see only their own page.

## Stack
- Static HTML, CSS and JavaScript in `site/` (no build step), hosted on Cloudflare Pages.
- `functions/_middleware.js`: Cloudflare Pages Function (redirects `*.pages.dev` to the live domain).
- Supabase: Postgres with Row Level Security, Auth (TOTP 2-step, Turnstile CAPTCHA), Realtime.
  - `supabase/schema.sql`: tables, RLS policies, triggers and RPCs.
  - `supabase/migrations/`: change history.
  - `supabase/functions/`: Edge Functions (invites, reminder emails, unsubscribe).
- `tests/`: Python (Playwright) and SQL tests. `tools/`: helper scripts. `backup/`: backup scripts.
- More detail in `NOTES.md`.

## Deployment
This repository is a copy for version control only. The live site and the Supabase project
are deployed separately; pushing here does not change the live site.

## Secrets
No secrets are stored in this repository. Service keys, the database password, SMTP
password, Turnstile secret, cron secret and API tokens live in environment variables and
in the Supabase and Cloudflare dashboards. The Supabase publishable key in
`site/js/config.js` is public by design; Row Level Security protects the data.
The nightly database backup runs in GitHub Actions; its secrets are listed in
`backup/GITHUB_ACTIONS_BACKUP.md`.

## Not in this repository
- The real staff roster, schedule and any personal data (they live only in Supabase).
- `site/js/vendor/supabase-js-2.117.2.umd.js`: run `tools/fetch_vendor.sh` to download the
  pinned copy (checked against a SHA-256 hash).
- Image assets (icons, logo) and spreadsheet templates, which are kept outside the repo.
