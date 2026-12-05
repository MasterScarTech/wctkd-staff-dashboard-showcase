#!/usr/bin/env bash
# Downloads the pinned supabase-js UMD build into site/js/vendor/ and checks its SHA-256.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=site/js/vendor/supabase-js-2.117.2.umd.js
WANT=59d39487c3589843b410322d8a3d562ce022aba1e5ccb16898ef3fb2a0da2ecd
mkdir -p site/js/vendor
curl -fsSL https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.2/dist/umd/supabase.js -o "$OUT"
GOT=$(sha256sum "$OUT" | cut -d' ' -f1)
[ "$GOT" = "$WANT" ] || { echo "hash mismatch: $GOT" >&2; rm -f "$OUT"; exit 1; }
echo "ok: $OUT"
