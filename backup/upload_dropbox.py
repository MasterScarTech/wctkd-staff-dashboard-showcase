#!/usr/bin/env python3
"""Upload encrypted WCS backups to Dropbox and prune files older than 30 days.

Stdin is the manifest from make_backup.sh: one "<path> <size-bytes>" line per file.
Uses the Dropbox HTTP API. A refresh token is exchanged for a short-lived access
token on every run. Secrets and tokens are never printed. Dropbox error bodies are
printed in full; they do not contain those secrets.

The Dropbox app is a scoped app-folder app. Paths are relative to that folder:
upload `/<filename>` and list the root with an empty path. Do not send
Dropbox-API-Path-Root. That header is for full-Dropbox team spaces and makes an
app-folder upload fail.

Only files named wcs-backup-YYYY-MM-DD.sql.gz.asc (or .partNN) are uploaded.
An empty file, a failed upload, or a content-hash mismatch fails the process.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
NAME_RE = re.compile(r"^wcs-backup-(\d{4}-\d{2}-\d{2})\.sql\.gz\.asc(\.part\d{2})?$")
# Dropbox /2/files/upload accepts at most 150 MB. Parts are far smaller.
MAX_UPLOAD = 140 * 1024 * 1024
API = os.environ.get("DROPBOX_API_BASE", "https://api.dropboxapi.com").rstrip("/")
CONTENT = os.environ.get("DROPBOX_CONTENT_API_BASE", "https://content.dropboxapi.com").rstrip("/")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


urllib.request.install_opener(urllib.request.build_opener(_NoRedirect))


def require_env(name):
    value = os.environ.get(name, "")
    if not value.strip():
        raise SystemExit(f"missing GitHub Actions secret {name}")
    return value


def error_body(raw):
    """Full Dropbox response body. Error JSON is not a secret; do not truncate it."""
    if isinstance(raw, bytes):
        text = raw.decode("utf-8", "replace")
    else:
        text = str(raw or "")
    text = text.strip()
    return text or "empty response"


def http_call(url, headers, body, timeout):
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()
    except urllib.error.URLError as err:
        reason = getattr(err, "reason", err)
        raise SystemExit(f"Dropbox request failed: {reason}") from None


def post(url, headers, body, timeout=120):
    status, raw = http_call(url, headers, body, timeout)
    if status in (429, 500, 502, 503):
        time.sleep(2)
        status, raw = http_call(url, headers, body, timeout)
    return status, raw


def fetch_token():
    form = urllib.parse.urlencode({
        "grant_type": "refresh_token",
        "refresh_token": require_env("DROPBOX_REFRESH_TOKEN"),
        "client_id": require_env("DROPBOX_APP_KEY"),
        "client_secret": require_env("DROPBOX_APP_SECRET"),
    }).encode()
    status, raw = post(
        f"{API}/oauth2/token",
        {"Content-Type": "application/x-www-form-urlencoded", "User-Agent": "wcs-nightly-backup"},
        form,
        timeout=30,
    )
    if status != 200:
        raise SystemExit(
            f"Dropbox token refresh failed (HTTP {status}): {error_body(raw)}. "
            "The refresh token, app key, or app secret was rejected."
        )
    try:
        token = json.loads(raw).get("access_token")
    except ValueError:
        token = None
    if not isinstance(token, str) or not token:
        raise SystemExit("Dropbox token refresh did not return an access token")
    return token


def rpc(token, route, payload):
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "User-Agent": "wcs-nightly-backup",
    }
    body = b"null" if payload is None else json.dumps(payload).encode()
    return post(f"{API}{route}", headers, body)


def read_manifest(text):
    files = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            path, size_s = line.rsplit(" ", 1)
        except ValueError:
            raise SystemExit("backup manifest line is not '<path> <size>'")
        name = os.path.basename(path)
        if not NAME_RE.match(name):
            raise SystemExit(f"refusing to upload unexpected file name: {name}")
        if os.path.islink(path) or not os.path.isfile(path):
            raise SystemExit(f"backup file missing: {name}")
        size = os.path.getsize(path)
        if size <= 0:
            raise SystemExit(f"backup file is empty: {name}")
        if size > MAX_UPLOAD:
            raise SystemExit(f"backup file is too large to upload: {name}")
        try:
            declared = int(size_s)
        except ValueError:
            raise SystemExit(f"backup manifest has a bad size for {name}")
        if declared != size:
            raise SystemExit(f"backup file size changed before upload: {name}")
        files.append((path, name, size))
    if not files:
        raise SystemExit("backup produced no files")
    dates = {NAME_RE.match(name).group(1) for _, name, _ in files}
    if len(dates) != 1:
        raise SystemExit("backup files are not all for the same date")
    total = sum(size for _, _, size in files)
    if total <= 1000:
        raise SystemExit(f"backup is empty or suspiciously small ({total} bytes)")
    saw_header = False
    for path, name, _size in files:
        needs_header = name.endswith(".sql.gz.asc") or name.endswith(".part01")
        with open(path, "rb") as fh:
            first = fh.readline().strip()
        if first == b"-----BEGIN PGP MESSAGE-----":
            saw_header = True
        elif needs_header:
            raise SystemExit(f"refusing to upload {name}: not an encrypted PGP message")
    if not saw_header:
        raise SystemExit("refusing to upload: backup is not an encrypted PGP message")
    return files, dates.pop()


def content_hash(path):
    proc = subprocess.run(
        [sys.executable, os.path.join(ROOT, "dropbox_hash.py"), path],
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise SystemExit(f"could not hash {os.path.basename(path)}")
    digest = (proc.stdout.strip().split() or [""])[-1].lower()
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise SystemExit(f"could not hash {os.path.basename(path)}")
    return digest


def delete_path(token, remote):
    status, raw = rpc(token, "/2/files/delete_v2", {"path": remote})
    if status != 200:
        name = remote.rsplit("/", 1)[-1]
        raise SystemExit(f"could not delete {name} (HTTP {status}): {error_body(raw)}")


def upload_one(token, path, name):
    remote = f"/{name}"
    arg = json.dumps({
        "path": remote,
        "mode": "overwrite",
        "autorename": False,
        "mute": True,
        "strict_conflict": False,
    }, separators=(",", ":"))
    if any(ord(ch) < 0x20 or ord(ch) > 0x7e for ch in arg):
        raise SystemExit(f"refusing to upload {name}: path is not usable in a Dropbox header")
    with open(path, "rb") as fh:
        body = fh.read()
    headers = {
        "Authorization": f"Bearer {token}",
        "Dropbox-API-Arg": arg,
        "Content-Type": "application/octet-stream",
        "User-Agent": "wcs-nightly-backup",
    }
    status, raw = post(f"{CONTENT}/2/files/upload", headers, body)
    if status != 200:
        raise SystemExit(f"upload failed for {name} (HTTP {status}): {error_body(raw)}")
    try:
        meta = json.loads(raw)
    except ValueError:
        raise SystemExit(f"upload of {name} returned an unreadable response")
    if meta.get("name") != name or meta.get("size") != len(body):
        delete_path(token, remote)
        raise SystemExit(f"upload of {name} did not match the local file; removed it")
    remote_hash = str(meta.get("content_hash") or "").lower()
    if remote_hash != content_hash(path):
        delete_path(token, remote)
        raise SystemExit(f"upload of {name} failed the Dropbox content hash check; removed it")
    print(f"uploaded {name} ({len(body)} bytes)", flush=True)


def list_folder(token):
    # Empty path is the app-folder root. "/" is rejected by Dropbox.
    status, raw = rpc(token, "/2/files/list_folder", {
        "path": "",
        "recursive": False,
        "include_deleted": False,
        "limit": 2000,
    })
    if status != 200:
        raise SystemExit(
            f"could not list the app folder (HTTP {status}): {error_body(raw)}"
        )
    found = []
    for page in range(1, 51):
        try:
            data = json.loads(raw)
        except ValueError:
            raise SystemExit("Dropbox folder listing returned an unreadable response")
        for entry in data.get("entries") or []:
            tag = entry.get(".tag") or entry.get("object_type")
            if tag != "file":
                continue
            name = entry.get("name") or ""
            path_display = entry.get("path_display") or f"/{name}"
            found.append((name, path_display))
        if not data.get("has_more"):
            return found
        cursor = data.get("cursor")
        if not cursor:
            raise SystemExit("Dropbox folder listing did not finish")
        status, raw = rpc(token, "/2/files/list_folder/continue", {"cursor": cursor})
        if status != 200:
            raise SystemExit(
                f"could not continue listing the app folder (HTTP {status}): {error_body(raw)}"
            )
        if page == 50:
            break
    raise SystemExit("Dropbox folder listing did not finish")


def names_to_prune(file_names):
    payload = json.dumps({
        "entries": [{"name": name, "object_type": "file"} for name in file_names]
    })
    proc = subprocess.run(
        [sys.executable, os.path.join(ROOT, "retention.py"), "30"],
        input=payload,
        text=True,
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        raise SystemExit("retention check failed")
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def prune(token, uploaded_names, backup_date, listed):
    by_name = {}
    for name, path_display in listed:
        by_name.setdefault(name, path_display)
    doomed = []
    for name in names_to_prune(list(by_name)):
        if NAME_RE.match(name) and name not in uploaded_names and name in by_name:
            doomed.append(name)
    for name in by_name:
        match = NAME_RE.match(name)
        if match and match.group(1) == backup_date and name not in uploaded_names:
            doomed.append(name)
    seen = set()
    for name in doomed:
        if name in seen:
            continue
        seen.add(name)
        delete_path(token, by_name[name])
        print(f"pruned {name}", flush=True)
    if not seen:
        print("no backups older than 30 days to prune", flush=True)


def main():
    files, backup_date = read_manifest(sys.stdin.read())
    token = fetch_token()
    print("Uploading into the Dropbox app folder.", flush=True)
    uploaded = []
    for path, name, _size in files:
        upload_one(token, path, name)
        uploaded.append(name)
    listed = list_folder(token)
    listed_names = {name for name, _path in listed}
    missing = [name for name in uploaded if name not in listed_names]
    if missing:
        time.sleep(2)
        listed = list_folder(token)
        listed_names = {name for name, _path in listed}
        missing = [name for name in uploaded if name not in listed_names]
    if missing:
        raise SystemExit("uploaded file is not visible in the app folder: " + ", ".join(missing))
    prune(token, set(uploaded), backup_date, listed)
    print(f"backup complete ({len(uploaded)} file(s) for {backup_date})", flush=True)


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        raise SystemExit(1)
