#!/usr/bin/env bash
# Runs the mock-pi tests against a temp copy of ../../ (fake HOME with guard-config.json + "shred": deny).
set -euo pipefail
L=$(cd "$(dirname "$0")/.." && pwd); X=$(dirname "$L"); R=$HOME/.pi/agent/install/releases/1.5.0/node_modules
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/home/.pi/agent" "$T/proj/src" "$T/proj/.git"; cp -r "$X" "$T/pi-guard"; rm -rf "$T/pi-guard/local"
ln -s "$R/typebox" "$T/pi-guard/node_modules/typebox"; ln -s "$R/@earendil-works" "$T/pi-guard/node_modules/@earendil-works"
cp -r "$(dirname "$X")/_lib" "$T/_lib"   # patch 0012: src/auto.ts imports ../../_lib (judge, transcript)
cp "$L/test/run.mjs" "$T/"
python3 -I -c "
import json,sys; g=json.load(open(sys.argv[1])); g['rules']['bash']['shred']='deny'
json.dump({'theme':'x','guard':g}, open(sys.argv[2]+'/home/.pi/agent/settings.json','w'))" "$L/guard-config.json" "$T"
cp "$T/home/.pi/agent/settings.json" "$T/settings.orig"
for f in base proj envallow noask inter inherit-parent inherit-child; do sed "s#@S@#$T/#g" "$L/test/$f.json" > "$T/$f.json"; done
run() { echo "== $1"; shift; (cd "$T" && env -u PI_GUARD_INHERIT HOME="$T/home" XDG_RUNTIME_DIR="$T/run" "$@") | grep -E "FAIL|passed|FAILED"; }
run base node run.mjs base.json
mkdir -p "$T/proj/.pi"; echo '{"guard":{"rules":"allow"}}' > "$T/proj/.pi/settings.json"
run "repo .pi/settings.json blanket allow (untrusted/trusted)" node run.mjs proj.json; rm "$T/proj/.pi/settings.json"
run "PI_GUARD=allow" env PI_GUARD='"allow"' node run.mjs envallow.json
run "PI_GUARD_NO_ASK=1" env PI_GUARD_NO_ASK=1 node run.mjs noask.json
run "interactive choices + saves" node run.mjs inter.json
cp "$T/settings.orig" "$T/home/.pi/agent/settings.json"   # fresh settings: earlier cases saved approvals
run "0011 parent: session approval published" node run.mjs inherit-parent.json
F="$T/run/pi-guard/test-parent.json"; [ -f "$F" ] && [ "$(stat -c %a "$F")" = 600 ] && grep -q '"rm' "$F" && echo "published ok" || echo "FAILED: $F"
run "0011 child: inherits rm, still can't ask for git push" env PI_GUARD_NO_ASK=1 PI_GUARD_INHERIT="$F" node run.mjs inherit-child.json
(cd "$T" && env HOME="$T/home" XDG_RUNTIME_DIR="$T/run" PI_GUARD_NO_ASK=1 PI_GUARD_INHERIT="$F" node run.mjs inherit-child.json | grep -q inherited-allow) && echo "inherited-allow logged" || echo "FAILED: no inherited-allow log"
