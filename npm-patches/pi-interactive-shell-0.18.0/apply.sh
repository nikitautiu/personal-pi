#!/usr/bin/env bash
# Local patches for the npm package pi-interactive-shell, which pi installs into ~/.pi/agent/npm/node_modules
# (a reinstall or update silently drops them):
#   0001 the spawn.agent field descriptions (full and lean tool schema) no longer list the built-in agents
#        'pi', 'codex', 'claude', 'cursor' (agents-harness blocks all but our agent types, which AGENTS.md lists), and
#        the lean command description no longer says "put an agent's prompt in the command" (a model sent both
#        command and spawn, 2026-11-08). Exception to backlog B62: one-time prefix change, small upkeep.
#   0002 fork works for any spawn key whose command is pi-agent (our agent types), not only key "pi"; the mode
#        descriptions say what a fork is instead of "pi-only".
# Usage: ./apply.sh           check: installed version matches and the patched files == pristine + patches
#        ./apply.sh --apply   write the patched files over the installed package (after the version check)
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
PKG=${PI_NPM_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/npm/node_modules}/pi-interactive-shell
VER=0.18.0
FILES="tool-schema.ts spawn.ts"
TGZ=$H/pi-interactive-shell-$VER.tgz
WANT_SHA512="sha512-aSF1yo3U5q52F1WdKmqHV82DpxgIkoDtgq7aLL6GO+Gv/3yk59XDyjVxnJtMQ75f2CtvOn5SKc/N/3Ps9smo2w=="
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
echo "OK: installed pi-interactive-shell $VER == pristine + $(ls "$H"/patches/*.patch | wc -l) patches"
