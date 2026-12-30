#!/usr/bin/env bash
# Local patches for the npm package pi-btw, which pi installs into ~/.pi/agent/npm/node_modules
# (a reinstall or update silently drops them):
#   0001 prefix cache: /btw contextual and readonly sub-sessions keep the parent's request prefix
#        byte-identical so the provider prefix cache hits on the inherited conversation:
#        - the child system prompt is forced to the parent's last rendered system prompt
#          (no appended BTW/capabilities system sections);
#        - the child declares the parent's exact active tool list (extension tools are stubbed and
#          blocked), with a tool_call guard limiting execution to the mode's allowed tools;
#        - the BTW instructions + capabilities are sent as the trailing user message, after the
#          inherited parent messages, so only the new tokens are cold.
# Usage: ./apply.sh           check: installed version matches and installed file == pristine + patch
#        ./apply.sh --apply   write pristine + patch over the installed file (after the version check)
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
PKG=${PI_NPM_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/npm/node_modules}/pi-btw
VER=0.11.0
FILES="extensions/btw.ts"
TGZ=$H/pi-btw-$VER.tgz
WANT_SHA512="sha512-Y833FA+zv/GRlbaCsMORc0zV1RWssgg7vzMHKd69FQnaCmVlbA63r3KXcnbw6vWIt19N1yt5slXI+cLUfaPG+A=="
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
echo "OK: installed pi-btw $VER == pristine + $(ls "$H"/patches/*.patch | wc -l) patches"
