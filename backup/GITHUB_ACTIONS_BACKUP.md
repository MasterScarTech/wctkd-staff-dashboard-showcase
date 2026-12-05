# Nightly database backup on GitHub Actions

The staff database is backed up from GitHub every night. The old computer can no longer
reach Supabase on ports 5432 and 6543, so the job runs on a GitHub-hosted `ubuntu-24.04`
runner instead. The dump is encrypted on the runner and only the encrypted file is sent
to Dropbox. GitHub does not keep a copy.

The file in Dropbox is still `wcs-backup-YYYY-MM-DD.sql.gz.asc` (Chicago date). Pieces
named `.part01`, `.part02`, … are used only if that file would be larger than about 4.8 MB.
Rebuild a split backup with `cat wcs-backup-DATE.sql.gz.asc.part?? > wcs-backup-DATE.sql.gz.asc`.

Dropbox app folder for the app `staff-backup` (on the website:
**Apps → staff-backup**). The job uploads each file as
`/wcs-backup-YYYY-MM-DD.sql.gz.asc` inside that folder. It does not use a team-root
path.

Files in that app folder whose names match a backup and whose date is more than 30 days
before today's Chicago date are deleted. Anything else in the folder is left alone.

## Secrets to add

Someone with admin access to this repository adds five **repository secrets**:

1. Open the repository on GitHub.
2. Click **Settings**.
3. Click **Secrets and variables**, then **Actions**.
4. Under **Repository secrets**, click **New repository secret**.
5. Enter the name exactly as shown below, paste the value, and click **Add secret**.

Put each value only in that screen. Leave the repository files, email, and chat empty of
these values. Paste the value itself, with no quotes and no extra blank line.

| Secret name | What to paste |
|---|---|
| `SUPABASE_DB_PASSWORD` | The Supabase **database password** for project `YOUR_PROJECT_REF` (the session-pooler user `postgres.YOUR_PROJECT_REF`). |
| `BACKUP_PASSPHRASE` | The existing 1Password item **World Class Staff backup passphrase**. |
| `DROPBOX_APP_KEY` | The Dropbox app's **App key**. |
| `DROPBOX_APP_SECRET` | The Dropbox app's **App secret**. |
| `DROPBOX_REFRESH_TOKEN` | The Dropbox **refresh token** from the steps below. |

These are repository secrets on the Actions page. They are separate from Environments,
Dependabot secrets, and Codespaces secrets.

### Database password

In the Supabase dashboard, open project `YOUR_PROJECT_REF`, then
**Project Settings → Database**. The password is the database password on that page.
It is the password for the pooler user `postgres.YOUR_PROJECT_REF`, not the password
you use to sign in to the Supabase website.

Resetting that database password changes it for every program that connects. Update
`SUPABASE_DB_PASSWORD` afterward.

### Passphrase

Use the passphrase already stored in 1Password as **World Class Staff backup passphrase**.
That same passphrase opens the backups already in Dropbox and every new backup this job
creates. A newly invented passphrase cannot open the older files.

## Create a Dropbox app and a refresh token

Do this once, signed in to the World Class Dropbox account that should own the app
folder. The app already in use is the scoped app-folder app `staff-backup`.

A refresh token does not expire every few hours. The nightly job trades it for a
short-lived access token, uploads, and throws the access token away. You will save the
refresh token, not the access token.

### 1. Create the app

1. Open <https://www.dropbox.com/developers/apps>.
2. Click **Create app**.
3. Choose **Scoped access**.
4. Choose **App folder**. The job writes only inside that folder. Paths in the API are
   relative to it (`/wcs-backup-YYYY-MM-DD.sql.gz.asc`), and the job must not send a
   team-root header.
5. Name the app `staff-backup`.
6. Click **Create app**. After you approve it, Dropbox shows the folder as
   **Apps → staff-backup**.

### 2. Turn on permissions

1. Open the **Permissions** tab.
2. Check these boxes:
   - `files.metadata.read` (so the job can list the folder and decide what is older than 30 days)
   - `files.content.write` (so the job can upload the encrypted file and delete old ones)
3. Scroll to the bottom of the Permissions tab and click **Submit**.

Skipping **Submit** leaves the new permissions off. A refresh token created before you
click Submit does not gain permissions you add later. If you change permissions, repeat
the "Allow" and refresh-token steps and replace `DROPBOX_REFRESH_TOKEN`.

### 3. Copy the app key and app secret

1. Open the **Settings** tab.
2. Copy **App key** into the GitHub secret `DROPBOX_APP_KEY`.
3. Click **Show** beside **App secret**, and copy it into `DROPBOX_APP_SECRET`.
4. On the same Settings tab, find **OAuth 2** → **Redirect URIs**.
5. Type `http://localhost` exactly (no trailing slash) and click **Add**.

### 4. Approve the app

1. In the browser address bar, open this address. Replace `APP_KEY` with the app key
   (there are no spaces):

       https://www.dropbox.com/oauth2/authorize?client_id=APP_KEY&response_type=code&token_access_type=offline

2. When Dropbox asks, click **Allow** / **Continue**.
3. The browser then tries to open `http://localhost` and shows an error such as
   "This site can't be reached." That is the expected page.
4. Click the address bar. The address looks like `http://localhost/?code=A_LONG_CODE`.
5. Copy only the long code after `code=` and before `&`, if there is an `&`.

The code expires in a few minutes and works once. Leave it on the clipboard and do the
next step immediately. If the exchange fails, repeat this step for a new code.

### 5. Exchange the code for a refresh token

On a Mac: open **Terminal** (Applications → Utilities → Terminal), paste the command
below, replace the three placeholders, and press Return.

    curl -s https://api.dropboxapi.com/oauth2/token \
      -d grant_type=authorization_code \
      -d code='PASTE_THE_CODE' \
      -d redirect_uri=http://localhost \
      -d client_id='APP_KEY' \
      -d client_secret='APP_SECRET'

The reply is a block of text. Find `"refresh_token"` and copy its value into the GitHub
secret `DROPBOX_REFRESH_TOKEN`.

Leave `"access_token"` unused. That value stops working after about four hours.
`"refresh_token"` is the one that keeps the nightly job working.

Close the Terminal window when you are done so the reply is not left on screen.
If the reply says `invalid_grant`, the code expired or was already used. Repeat step 4,
then run the command again with the new code.

## When it runs

The workflow file is `.github/workflows/nightly-backup.yml`. GitHub's clock is UTC, so
the schedule is **08:17 UTC**:

- 3:17 AM Chicago time while daylight saving time is in effect (early March through early November)
- 2:17 AM Chicago time during standard time

GitHub sometimes starts a scheduled job a few minutes late. The schedule runs only after
this workflow is on the repository's default branch (`main`).

The job installs PostgreSQL client version `PG_MAJOR` from that workflow file (one line,
currently the same major version as the Supabase database). If Supabase upgrades Postgres,
change that one line to the new major version, and the `postgresql@17` note in
[RESTORE.md](RESTORE.md) along with it.

## Run it by hand

1. Open the repository on GitHub and click **Actions**.
2. Click **Nightly database backup** in the left column.
3. Click **Run workflow**.
4. Leave the branch as **main** and click the green **Run workflow** button.
5. Open the new run. A green check means the encrypted file is in Dropbox. A red X means
   it failed. Open the failed step and read the message. The log shows file names and
   sizes. It does not show the database password, the passphrase, or the Dropbox tokens.

The manual button works after the workflow file is on `main`. Confirm today's file in
**Apps → staff-backup**: `wcs-backup-YYYY-MM-DD.sql.gz.asc`, with today's date
in Chicago.

## Restore

Decrypt and restore with [RESTORE.md](RESTORE.md). You need the 1Password passphrase
(**World Class Staff backup passphrase**), which is the same value as `BACKUP_PASSPHRASE`.
