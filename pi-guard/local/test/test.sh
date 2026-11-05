#!/usr/bin/env bash
# Runs the mock-pi tests against a temp copy of ../../ (fake HOME with guard-config.json + "shred": deny).
set -euo pipefail
L=$(cd "$(dirname "$0")/.." && pwd); X=$(dirname "$L"); R=$HOME/.pi/agent/install/releases/1.5.0/node_modules
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/home/.pi/agent" "$T/proj/src" "$T/proj/.git"; cp -r "$X" "$T/pi-guard"; rm -rf "$T/pi-guard/local"
ln -s "$R/typebox" "$T/pi-guard/node_modules/typebox"; ln -s "$R/@earendil-works" "$T/pi-guard/node_modules/@earendil-works"
cp "$L/test/run.mjs" "$T/"
python3 -I -c "
import json,sys; g=json.load(open(sys.argv[1])); g['rules']['bash']['shred']='deny'
json.dump({'theme':'x','guard':g}, open(sys.argv[2]+'/home/.pi/agent/settings.json','w'))" "$L/guard-config.json" "$T"
for f in base proj envallow noask inter; do sed "s#@S@#$T/#g" "$L/test/$f.json" > "$T/$f.json"; done
run() { echo "== $1"; shift; (cd "$T" && env HOME="$T/home" "$@") | grep -E "FAIL|passed|FAILED"; }
run base node run.mjs base.json
mkdir -p "$T/proj/.pi"; echo '{"guard":{"rules":"allow"}}' > "$T/proj/.pi/settings.json"
run "repo .pi/settings.json blanket allow (untrusted/trusted)" node run.mjs proj.json; rm "$T/proj/.pi/settings.json"
run "PI_GUARD=allow" env PI_GUARD='"allow"' node run.mjs envallow.json
run "PI_GUARD_NO_ASK=1" env PI_GUARD_NO_ASK=1 node run.mjs noask.json
run "interactive choices + saves" node run.mjs inter.json
