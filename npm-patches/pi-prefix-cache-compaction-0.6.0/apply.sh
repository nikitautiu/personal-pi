#!/usr/bin/env bash
# Local patches for the npm package pi-prefix-cache-compaction, which pi installs into ~/.pi/agent/npm/node_modules
# (a reinstall or update silently drops them):
#   0001 /compact focus and ctx.compact customInstructions reach the summary prompt (upstream ignores them)
#   0002 the summary prompts say to leave out [harness:...] notes
#   0003 its post-compaction warm-up runs the harness:finalize step (stubs, tags) -> same prefix as the next request
# Usage: ./apply.sh           check: installed version matches and installed src == pristine + patches
#        ./apply.sh --apply   write pristine + patches over the installed src (after the version check)
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
PKG=${PI_NPM_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/npm/node_modules}/pi-prefix-cache-compaction
VER=0.6.0
TGZ=$H/pi-prefix-cache-compaction-$VER.tgz
WANT_SHA512="sha512-4Ik+jOfU41CFksu9KHFTXGCOh+Qxn9Yjdi3IxTkfspkFOljEpwh+RtT8zP/mgomBYxgiQulNFCpz04FU4duGFg=="
GOT=$(python3 -I -c "import base64,hashlib,sys;print('sha512-'+base64.b64encode(hashlib.sha512(open(sys.argv[1],'rb').read()).digest()).decode())" "$TGZ")
[ "$GOT" = "$WANT_SHA512" ] || { echo "tarball integrity mismatch"; exit 1; }
[ -f "$PKG/package.json" ] || { echo "not installed: $PKG (pi installs it on first start / pi update)"; exit 1; }
INST=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$PKG/package.json")
[ "$INST" = "$VER" ] || { echo "installed version $INST != $VER: update the patches first"; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
tar -xzf "$TGZ" -C "$T"
for p in "$H"/patches/*.patch; do (cd "$T/package" && if command -v patch >/dev/null; then patch -s -p1 < "$p"; else git apply --whitespace=nowarn -p1 "$p"; fi) || { echo "FAILED: $(basename "$p")"; exit 1; }; done
if [ "${1:-}" = "--apply" ]; then rm -rf "$PKG/src"; cp -r "$T/package/src" "$PKG/src"; echo "applied $(ls "$H"/patches/*.patch | wc -l) patches to $PKG"; exit 0; fi
diff -r "$T/package/src" "$PKG/src" >/dev/null && echo "OK: installed pi-prefix-cache-compaction $VER == pristine + $(ls "$H"/patches/*.patch | wc -l) patches" \
  || { echo "DIFFERS: run ./apply.sh --apply (or diff -r against a fresh build)"; exit 1; }
