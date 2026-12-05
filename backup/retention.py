#!/usr/bin/env python3
"""Read Dropbox file names (one per line, or list_folder JSON) on stdin and print the
names that should be deleted: ONLY files named wcs-backup-YYYY-MM-DD.sql.gz.asc[.partNN]
whose date is more than KEEP_DAYS (default 30) days before today's America/Chicago date.
Anything that does not match that exact pattern is never printed."""
import json, re, sys, datetime
from zoneinfo import ZoneInfo
KEEP_DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 30
PAT = re.compile(r'^wcs-backup-(\d{4}-\d{2}-\d{2})\.sql\.gz\.asc(\.part\d{2})?$')
raw = sys.stdin.read()
try:
    names = [e.get('name', '') for e in json.loads(raw).get('entries', []) if e.get('object_type') == 'file']
except Exception:
    names = [l.strip() for l in raw.splitlines() if l.strip()]
today = datetime.datetime.now(ZoneInfo('America/Chicago')).date()
cutoff = today - datetime.timedelta(days=KEEP_DAYS)
for n in sorted(names):
    m = PAT.match(n)
    if not m:
        continue
    try:
        d = datetime.date.fromisoformat(m.group(1))
    except ValueError:
        continue
    if d < cutoff:
        print(n)
