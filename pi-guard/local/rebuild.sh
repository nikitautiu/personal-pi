#!/usr/bin/env bash
# Rebuild ../src from the pristine npm tarball + local patches, and check it matches what's installed.
#   ./rebuild.sh            check only: pristine + patches == ../src ?
#   ./rebuild.sh --write    replace ../src with pristine + patches
#   ./rebuild.sh --deps     reinstall ../node_modules from deps-lock.json (npm ci --ignore-scripts)
# Updating upstream: put the new pi-guard-<ver>.tgz here (npm pack pi-guard@<ver>, check integrity),
# set TGZ below, run ./rebuild.sh; fix any patch that no longer applies, regenerate it, re-run the tests.
set -euo pipefail
L=$(cd "$(dirname "$0")" && pwd); X=$(dirname "$L")
TGZ=$L/pi-guard-1.6.0.tgz
WANT_SHA512="sha512-/E+voL3To25QVTFh6ykZ1pSuDYWX3VyF+vy43qtwQCirSsj30fWng/4pByzot1g4pVH8vsenHFAAC/xyxST6kQ=="
GOT=$(python3 -I -c "import base64,hashlib,sys;print('sha512-'+base64.b64encode(hashlib.sha512(open(sys.argv[1],'rb').read()).digest()).decode())" "$TGZ")
[ "$GOT" = "$WANT_SHA512" ] || { echo "tarball integrity mismatch"; exit 1; }
if [ "${1:-}" = "--deps" ]; then
  T=$(mktemp -d); cp "$L/deps-lock.json" "$T/package-lock.json"
  printf '{"name":"pg-deps","private":true,"dependencies":{"minimatch":"10.2.6","unbash":"4.0.12"}}\n' > "$T/package.json"
  (cd "$T" && npm ci --ignore-scripts --omit=dev --no-audit --no-fund)
  rm -rf "$X/node_modules"; mv "$T/node_modules" "$X/node_modules"; rm -rf "$T"; echo "deps reinstalled"; exit 0
fi
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
tar -xzf "$TGZ" -C "$T"
for p in "$L"/patches/*.patch; do (cd "$T/package" && patch -s -p1 < "$p") || { echo "FAILED: $(basename "$p")"; exit 1; }; done
if [ "${1:-}" = "--write" ]; then rm -rf "$X/src"; cp -r "$T/package/src" "$X/src"; echo "src rebuilt"; exit 0; fi
diff -r "$T/package/src" "$X/src" >/dev/null && echo "OK: src == pristine 1.6.0 + $(ls "$L"/patches/*.patch | wc -l) patches" || { echo "DIFFERS (diff -r against a fresh rebuild)"; exit 1; }
