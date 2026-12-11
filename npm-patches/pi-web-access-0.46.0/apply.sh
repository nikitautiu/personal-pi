#!/usr/bin/env bash
# Local patches for the npm package pi-web-access, which pi installs into ~/.pi/agent/npm/node_modules
# (a reinstall or update silently drops them):
#   0001 answer agent for long pages (fetch.answerWholeTokens / answerWindowTokens in web-search.json): a page over the
#        "whole" size is saved to $TMPDIR/pi-web/ (web-harness's naming); the answer model sees an outline + the first
#        window and reads the rest itself with find_in_page / read_page (<= 4 calls). Upstream sent up to 60% of the
#        window as one cold request: 69K tokens blocked every session ~80 s on the single local GPU (2026-11-08).
#   0002 the same answer agent in dist/index.js, the bundle pi actually loads (generated from 0001 by
#        gen-dist-patch.mjs: run it after changing 0001).
#   0003 HTTP 404 / 410 are final (extract.ts and dist/index.js): no fallback providers, so a headless fallback
#        (Crawl4AI) can't render the site's "not found" page as content and hide the 404 (2026-11-09).
# Usage: ./apply.sh           check: installed version matches and the patched files == pristine + patches
#        ./apply.sh --apply   write the patched files over the installed package (after the version check)
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
PKG=${PI_NPM_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/npm/node_modules}/pi-web-access
VER=0.46.0
FILES="page-query.ts extract.ts dist/index.js"
TGZ=$H/pi-web-access-$VER.tgz
WANT_SHA512="sha512-UfeJKU0TPmQU/3hmfAC5Ot/e5Ib0uHkg2+VHM7Ae4kVilLZf7ocGqHFzBzOkYuGLZ87LobzkrhwTAq8lO/N7cQ=="
GOT=$(python3 -I -c "import base64,hashlib,sys;print('sha512-'+base64.b64encode(hashlib.sha512(open(sys.argv[1],'rb').read()).digest()).decode())" "$TGZ")
[ "$GOT" = "$WANT_SHA512" ] || { echo "tarball integrity mismatch"; exit 1; }
[ -f "$PKG/package.json" ] || { echo "not installed: $PKG (pi installs it on first start / pi update)"; exit 1; }
INST=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$PKG/package.json")
[ "$INST" = "$VER" ] || { echo "installed version $INST != $VER: update the patches first"; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
tar -xzf "$TGZ" -C "$T"
for p in "$H"/patches/*.patch; do (cd "$T/package" && if command -v patch >/dev/null; then patch -s -p1 < "$p"; else git apply --whitespace=nowarn -p1 "$p"; fi) || { echo "FAILED: $(basename "$p")"; exit 1; }; done
if [ "${1:-}" = "--apply" ]; then for f in $FILES; do cp "$T/package/$f" "$PKG/$f"; done; echo "applied $(ls "$H"/patches/*.patch | wc -l) patches to $PKG"; exit 0; fi
for f in $FILES; do cmp -s "$T/package/$f" "$PKG/$f" || { echo "DIFFERS ($f): run ./apply.sh --apply"; exit 1; }; done
echo "OK: installed pi-web-access $VER == pristine + $(ls "$H"/patches/*.patch | wc -l) patches"
