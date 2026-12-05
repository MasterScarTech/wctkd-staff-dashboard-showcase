#!/usr/bin/env bash
# World Class Staff dashboard - nightly encrypted database backup.
#
# Produces ONE ASCII-armored, AES256-encrypted, gzip-compressed plain-SQL dump:
#   $WCS_BACKUP_DIR/wcs-backup-YYYY-MM-DD.sql.gz.asc   (YYYY-MM-DD = America/Chicago date)
# If the armored file would exceed ~4.8 MB it is split into
#   ...sql.gz.asc.part01, .part02, ...  (concatenate in order to rebuild).
#
# Read-only against the database (pg_dump + SELECTs only). Plaintext is never
# written to a regular file: the dump is streamed through a pipe into gzip | gpg.
#
# Secrets, from the environment (GitHub Actions) or the legacy files on the old box:
#   SUPABASE_DB_PASSWORD   else $WCS_SECRETS_DIR/supabase-db.txt
#   BACKUP_PASSPHRASE      else $WCS_SECRETS_DIR/staff-backup-passphrase.txt
# A missing passphrase is an error. This script does not invent one.
#
# Stdout is one line per produced file: "<path> <size-bytes>". Nothing else.
# Dropbox upload and 30-day retention are backup/upload_dropbox.py
# (.github/workflows/nightly-backup.yml).
set +x
set -euo pipefail
umask 077

SECRETS_DIR=${WCS_SECRETS_DIR:-/path/to/secrets}
DB_PASS_FILE=$SECRETS_DIR/supabase-db.txt
PASS_FILE_DEFAULT=$SECRETS_DIR/staff-backup-passphrase.txt
OUT_DIR=${WCS_BACKUP_DIR:-/path/to/project}
MAX_BYTES=${WCS_MAX_BYTES:-4800000}   # stay under the old 5 MB text cap; parts upload separately

export PGHOST=aws-0-us-east-1.pooler.supabase.com
export PGPORT=5432
export PGUSER=postgres.YOUR_PROJECT_REF
export PGDATABASE=postgres
export PGSSLMODE=require
export PGAPPNAME=wcs-nightly-backup
export PGCONNECT_TIMEOUT=${PGCONNECT_TIMEOUT:-30}
# Read-only guard: the Supabase pooler ignores PGOPTIONS, so every psql session below starts
# with SET default_transaction_read_only = on; pg_dump always runs in a READ ONLY transaction.

GNUPGHOME=
TMP_OUT=
SQL_BYTES_FILE=
FIFO=
PASSPHRASE_TMP=
consumer_pid=

cleanup() {
  set +e
  if [ -n "$consumer_pid" ]; then
    kill "$consumer_pid" 2>/dev/null
    wait "$consumer_pid" 2>/dev/null
    consumer_pid=
  fi
  [ -n "$GNUPGHOME" ] && rm -rf "$GNUPGHOME"
  [ -n "$TMP_OUT" ] && rm -f "$TMP_OUT"
  [ -n "$SQL_BYTES_FILE" ] && rm -f "$SQL_BYTES_FILE"
  [ -n "$FIFO" ] && rm -f "$FIFO"
  [ -n "$PASSPHRASE_TMP" ] && rm -f "$PASSPHRASE_TMP"
  return 0
}
trap cleanup EXIT

# PGDG installs pg_dump/psql in /usr/lib/postgresql/$PG_MAJOR/bin. A GitHub-hosted
# runner also has an older client earlier on PATH, so prefer the versioned binaries.
if [ -n "${PG_MAJOR:-}" ] \
  && [ -x "/usr/lib/postgresql/${PG_MAJOR}/bin/pg_dump" ] \
  && [ -x "/usr/lib/postgresql/${PG_MAJOR}/bin/psql" ]; then
  PG_DUMP="/usr/lib/postgresql/${PG_MAJOR}/bin/pg_dump"
  PSQL_BIN="/usr/lib/postgresql/${PG_MAJOR}/bin/psql"
else
  PG_DUMP=pg_dump
  PSQL_BIN=psql
fi
command -v "$PG_DUMP" >/dev/null || { echo "pg_dump not found" >&2; exit 2; }
command -v "$PSQL_BIN" >/dev/null || { echo "psql not found" >&2; exit 2; }
command -v gpg >/dev/null || { echo "gpg not found" >&2; exit 2; }
if [ -n "${PG_MAJOR:-}" ]; then
  installed=$("$PG_DUMP" --version)
  case "$installed" in
    *" ${PG_MAJOR}."*) ;;
    *)
      echo "expected PostgreSQL client ${PG_MAJOR}, got: ${installed}" >&2
      exit 2
      ;;
  esac
fi

if [ -n "${SUPABASE_DB_PASSWORD:-}" ]; then
  PGPASSWORD=$(printf '%s' "$SUPABASE_DB_PASSWORD" | tr -d '\r\n')
elif [ -r "$DB_PASS_FILE" ]; then
  PGPASSWORD=$(tr -d '\r\n' < "$DB_PASS_FILE")
else
  echo "missing database password (set SUPABASE_DB_PASSWORD or provide $DB_PASS_FILE)" >&2
  exit 2
fi
[ -n "$PGPASSWORD" ] || { echo "database password is empty" >&2; exit 2; }
export PGPASSWORD

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  PASSPHRASE_TMP=$(mktemp)
  printf '%s' "$BACKUP_PASSPHRASE" | tr -d '\r\n' > "$PASSPHRASE_TMP"
  chmod 600 "$PASSPHRASE_TMP"
  PASS_FILE=$PASSPHRASE_TMP
elif [ -s "$PASS_FILE_DEFAULT" ]; then
  PASS_FILE=$PASS_FILE_DEFAULT
  chmod 600 "$PASS_FILE"
else
  echo "missing backup passphrase (set BACKUP_PASSPHRASE or provide $PASS_FILE_DEFAULT)" >&2
  exit 2
fi
[ -s "$PASS_FILE" ] || { echo "backup passphrase is empty" >&2; exit 2; }

DATE_CT=$(TZ=America/Chicago date +%F)
NAME="wcs-backup-$DATE_CT.sql.gz.asc"
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"
TMP_OUT=$(mktemp "$OUT_DIR/.partial.XXXXXX")
SQL_BYTES_FILE=$(mktemp "$OUT_DIR/.bytes.XXXXXX")
GNUPGHOME=$(mktemp -d)
export GNUPGHOME
chmod 700 "$GNUPGHOME"

PSQL=("$PSQL_BIN" -X -q -At -v ON_ERROR_STOP=1 -c "SET default_transaction_read_only = on")

# App schemas = every non-system, non-Supabase-managed schema (today: public).
SKIP="'pg_catalog','information_schema','pg_toast','auth','storage','realtime','_realtime','vault','extensions','graphql','graphql_public','pgsodium','pgsodium_masks','supabase_functions','supabase_migrations','net','cron','pgbouncer','_analytics','pgtle','topology','tiger','tiger_data'"
set +e
schemas_raw=$("${PSQL[@]}" -c "select nspname from pg_namespace where nspname not in ($SKIP) and nspname not like 'pg\_%' order by nspname='public' desc, nspname")
schema_status=$?
set -e
if [ "$schema_status" -ne 0 ]; then
  echo "could not list database schemas" >&2
  exit 3
fi
SCHEMAS=()
if [ -n "$schemas_raw" ]; then
  mapfile -t SCHEMAS <<< "$schemas_raw"
fi
[ "${#SCHEMAS[@]}" -gt 0 ] || { echo "no app schemas found" >&2; exit 3; }
NFLAGS=()
for s in "${SCHEMAS[@]}"; do NFLAGS+=(-n "$s"); done
SCHEMA_LIST=$(printf "'%s'," "${SCHEMAS[@]}")
SCHEMA_LIST=${SCHEMA_LIST%,}

dump_stream() {
  set -euo pipefail
  echo "-- World Class Staff database backup  (CT date $DATE_CT, taken $(date -u +%FT%TZ))"
  echo "-- Source: Supabase project YOUR_PROJECT_REF. App schemas: ${SCHEMAS[*]}"
  echo "-- Restore order inside this file: 1) auth rows  2) app schemas (schema+data+constraints/RLS)"
  echo "--                                  3) auth.users triggers  4) realtime publication membership"
  echo "-- Row counts at dump time (for restore verification):"
  "${PSQL[@]}" -f - <<SQL | sed 's/^/-- rowcount /'
select format('select %L || '' '' || count(*) from %I.%I;', n.nspname||'.'||c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p') and (n.nspname in ($SCHEMA_LIST)
      or (n.nspname='auth' and c.relname in ('users','identities','mfa_factors')))
order by 1
\gexec
SQL
  echo
  echo "-- ===== 1) auth rows (data only; auth tables already exist in any Supabase project) ====="
  "$PG_DUMP" --data-only --no-owner --no-privileges -t auth.users -t auth.identities -t auth.mfa_factors
  echo
  echo "-- ===== 2) app schemas: ${SCHEMAS[*]} ====="
  # Supabase-specific cleanups so the file replays cleanly as the 'postgres' role:
  #  - public already exists in every project; its comment belongs to the owner
  #  - default privileges for supabase_admin can't be set by postgres (already present in new projects)
  "$PG_DUMP" --no-owner "${NFLAGS[@]}" \
    | sed -e 's/^CREATE SCHEMA public;$/CREATE SCHEMA IF NOT EXISTS public;/' \
          -e '/^COMMENT ON SCHEMA public IS /d' \
          -e '/^ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin /d'
  echo
  echo "-- ===== 3) triggers on auth tables that call app functions ====="
  "${PSQL[@]}" -f - <<'SQL'
set search_path = '';
select format('DROP TRIGGER IF EXISTS %I ON %I.%I;', t.tgname, n.nspname, c.relname) || E'\n' || pg_get_triggerdef(t.oid) || ';'
from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
where n.nspname='auth' and not t.tgisinternal order by 1;
SQL
  echo
  echo "-- ===== 4) realtime publication membership (live sync) ====="
  echo "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN CREATE PUBLICATION supabase_realtime; END IF; END \$\$;"
  "${PSQL[@]}" -f - <<SQL
select format('DO \$\$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE %I.%I; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$;', schemaname, tablename)
from pg_publication_tables where pubname='supabase_realtime' and schemaname in ($SCHEMA_LIST) order by 1;
SQL
  echo
  echo "-- ===== end of backup ====="
}

# The fifo is a pipe. Plaintext passes through it and is not stored as a file.
# The subshell's exit status is the gzip|gpg pipeline status (pipefail).
FIFO=$(mktemp -u "$OUT_DIR/.stream.XXXXXX")
mkfifo -m 600 "$FIFO"
(
  set -o pipefail
  gzip -9 < "$FIFO" | gpg --batch --yes --quiet --pinentry-mode loopback \
      --passphrase-file "$PASS_FILE" --symmetric --cipher-algo AES256 \
      --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 \
      --armor --output - > "$TMP_OUT"
) &
consumer_pid=$!

set +e
dump_stream | tee "$FIFO" | wc -c > "$SQL_BYTES_FILE"
dump_statuses=("${PIPESTATUS[@]}")
set -e
set +e
wait "$consumer_pid"
consumer_status=$?
set -e
consumer_pid=

if [ "${#dump_statuses[@]}" -lt 1 ] || [ "${dump_statuses[0]}" -ne 0 ]; then
  echo "dump failed" >&2
  exit 5
fi
if [ "$consumer_status" -ne 0 ]; then
  echo "compression or encryption failed" >&2
  exit 4
fi

SQL_N=$(tr -d '[:space:]' < "$SQL_BYTES_FILE")
if [ -z "$SQL_N" ] || [ "$SQL_N" -eq 0 ]; then
  echo "dump is empty" >&2
  exit 5
fi

# Sanity: armored PGP message, non-trivial size.
header=$(head -n 1 "$TMP_OUT" || true)
[ "$header" = "-----BEGIN PGP MESSAGE-----" ] || { echo "encryption output invalid" >&2; exit 4; }
[ "$(stat -c %s "$TMP_OUT")" -gt 1000 ] || { echo "backup is empty or suspiciously small" >&2; exit 5; }

rm -f "$OUT_DIR/$NAME" "$OUT_DIR/$NAME".part??
SIZE=$(stat -c %s "$TMP_OUT")
if [ "$SIZE" -le "$MAX_BYTES" ]; then
  mv "$TMP_OUT" "$OUT_DIR/$NAME"
  TMP_OUT=
  echo "$OUT_DIR/$NAME $SIZE"
else
  # Split on line boundaries (armor lines are 64 chars) so every part is plain ASCII text.
  split -C "$MAX_BYTES" -d -a 2 --numeric-suffixes=1 "$TMP_OUT" "$OUT_DIR/$NAME.part"
  rm -f "$TMP_OUT"
  TMP_OUT=
  for f in "$OUT_DIR/$NAME".part??; do echo "$f $(stat -c %s "$f")"; done
fi

# Local housekeeping: encrypted copies older than 7 days are removed (Dropbox keeps 30).
find "$OUT_DIR" -maxdepth 1 -type f -name 'wcs-backup-*' -mtime +7 -delete
