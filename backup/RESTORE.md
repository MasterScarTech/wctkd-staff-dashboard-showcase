# World Class Staff – database backups & restore

## What gets backed up
Nightly, `make_backup.sh` takes a **read-only** snapshot of the Supabase project
`YOUR_PROJECT_REF` and writes ONE file:

    wcs-backup-YYYY-MM-DD.sql.gz.asc        (date = America/Chicago)

It is a plain-SQL dump → `gzip -9` → `gpg --symmetric --cipher-algo AES256 --armor`.
Plaintext never touches disk. Inside (in replay order):

1. `auth.users`, `auth.identities`, `auth.mfa_factors` rows (data only – logins, password
   hashes, 2-step authenticator secrets).
2. Every app schema (today: `public`) – tables, functions, RLS policies, triggers, grants, and all data.
3. The `wct_on_auth_user_created` trigger on `auth.users` (re-created last so it does not fire during restore).
4. `supabase_realtime` publication membership (live sync between devices).

The top of the decrypted file lists `-- rowcount <table> <n>` for every table at dump time.

If a backup ever exceeds ~4.8 MB it is split into `...sql.gz.asc.part01`, `.part02`, …
Rebuild with `cat wcs-backup-DATE.sql.gz.asc.part?? > wcs-backup-DATE.sql.gz.asc`.

**Where:** the Dropbox app folder **Apps → staff-backup** (30 days kept). The nightly
job uploads `/wcs-backup-YYYY-MM-DD.sql.gz.asc` inside that folder. See `GITHUB_ACTIONS_BACKUP.md`.  
**Passphrase:** GitHub Actions secret `BACKUP_PASSPHRASE`. the owner keeps the same value in
1Password as "World Class Staff backup passphrase". Without it the backups cannot be opened.

## 1. Decrypt and inspect (no restore yet)
Needs `gpg` (macOS: `brew install gnupg`) and `psql`/`pg_dump` 17 (`brew install postgresql@17`).

    # you'll be prompted for the passphrase
    gpg --decrypt wcs-backup-2026-10-06.sql.gz.asc | gunzip | head -40     # shows row counts

Avoid writing the decrypted SQL to disk; stream it (below). If you must, delete it afterwards.

## 2. Restore into a Supabase project (recommended: a NEW, empty project)
1. Create a new Supabase project (Postgres 17). Its `auth`, `storage`, `realtime`, and roles
   (`anon`, `authenticated`, `service_role`) already exist – the backup relies on them.
2. Dashboard → Connect → **Session pooler** connection string, e.g.
   `postgresql://postgres.<NEWREF>:<DBPASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres`
3. Replay the backup in one transaction (stops at the first error, so nothing half-applies):

       gpg --decrypt wcs-backup-YYYY-MM-DD.sql.gz.asc | gunzip | \
         psql "postgresql://postgres.<NEWREF>@aws-0-<region>.pooler.supabase.com:5432/postgres" \
              -v ON_ERROR_STOP=1 --single-transaction -X -q -o /dev/null

   (psql prompts for the database password; gpg for the backup passphrase. To avoid two prompts
   colliding, `export PGPASSWORD=...` first or use `--passphrase-file` with `gpg --batch --pinentry-mode loopback`.)
4. Verify: compare the `-- rowcount` lines with

       select 'public.staff', count(*) from public.staff;   -- etc., or run tests/ checks

5. Re-apply project **settings** that live outside the database (not in the dump): Auth → URL
   configuration (site URL `https://staff.example.com`, redirect URLs), SMTP (school Gmail app
   password), email templates (`supabase/email-templates/`), rate limits, password policy, CAPTCHA
   (Turnstile secret), MFA settings, and `supabase/auth-config.toml`. Re-deploy edge functions
   from `supabase/functions/`. Point the site at the new project (URL + publishable key in the site
   config) and redeploy (`tools/deploy_pages.sh`).
6. Users keep their passwords and authenticator apps (hashes and TOTP secrets are restored). Sessions
   are not restored, so everyone signs in again.

### Restoring into the SAME (existing) project
Only after a real disaster, and take a fresh backup first. The file assumes empty app tables and no
existing auth users with the same ids. Before replaying, in the SQL editor:

    drop trigger if exists wct_on_auth_user_created on auth.users;
    drop schema public cascade;           -- removes ALL app tables/functions/policies
    create schema public;
    grant usage on schema public to postgres, anon, authenticated, service_role;
    delete from auth.users;               -- cascades to identities / mfa_factors / sessions

then run step 3. (If `delete from auth.users` is refused, delete users in Dashboard → Authentication.)

### Restoring a single table / looking up old values
Restore into a scratch local Postgres instead and copy what you need:

    createdb wcs_scratch
    # minimal Supabase shims for a local server
    psql -d wcs_scratch -c "create role anon; create role authenticated; create role service_role; create schema extensions; create extension pgcrypto schema extensions;"
    pg_dump "<prod or new project URL>" --schema-only -n auth --no-owner --no-privileges \
       | grep -v '^CREATE TRIGGER wct_on_auth_user_created' | psql -d wcs_scratch -q
    psql -d wcs_scratch -c "create publication supabase_realtime"
    gpg --decrypt wcs-backup-DATE.sql.gz.asc | gunzip | psql -d wcs_scratch -v ON_ERROR_STOP=1 --single-transaction -q -o /dev/null

This exact procedure is how the backup was tested on 2026-10-06 (all 20 tables: row counts and
row-content hashes identical to production; 58 policies, 45 triggers, 17 functions, 15 FKs,
29 indexes, 13 realtime tables, audit_log sequence all matched).

## Nightly routine
GitHub Actions runs `backup/make_backup.sh`, uploads the encrypted file to Dropbox, checks the
Dropbox content hash, and deletes backups older than 30 days. Secrets, the Dropbox app, and
the manual run button are in `GITHUB_ACTIONS_BACKUP.md`.
