#!/usr/bin/env bash
# Install and activate one exact pi version (pi's own installer and `pi update` only install the latest).
#   tools/pi-pin.sh [version]      default: config/pi-version (the version this repo is tested on)
# Works on pi's managed install (layout releases-v1, ~/.pi/agent/install): the same steps as pi's own self-update
# (package-manager-cli.js runManagedSelfUpdate): the release's package.json + package-lock.json from pi's installer
# API, `npm ci --ignore-scripts` in a staging dir, a `pi --version` smoke test, rename to releases/<version>, then
# current-version. Older releases stay (rollback: write their version into install/current-version).
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
V=${1:-$(tr -d ' \n' < "$HERE/config/pi-version")}
ROOT=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/install
API=${PI_INSTALLER_API_BASE:-https://pi.dev/api/installer/releases}
[[ $V =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "pi-pin: bad version '$V'" >&2; exit 2; }
grep -q '"layout": *"releases-v1"' "$ROOT/managed-install.json" 2>/dev/null \
  || { echo "pi-pin: no managed pi install with layout releases-v1 in $ROOT (install pi first)" >&2; exit 1; }
export PATH=$HOME/.local/share/pi-node/current/bin:$PATH   # the Node.js pi's installer put there
command -v npm >/dev/null || { echo "pi-pin: npm not found" >&2; exit 1; }
cur=$(tr -d ' \n' < "$ROOT/current-version" 2>/dev/null || true)
[ "$cur" = "$V" ] && { echo "pi-pin: pi $V already active"; exit 0; }
smoke() { [ "$("$1/node_modules/.bin/pi" --version 2>/dev/null)" = "$V" ]; }
if [ ! -d "$ROOT/releases/$V" ]; then
  mkdir -p "$ROOT/staging" "$ROOT/releases"
  stage=$(mktemp -d "$ROOT/staging/pin-XXXXXX"); trap 'rm -rf "$stage"' EXIT
  echo "pi-pin: installing pi $V ..."
  for f in package.json package-lock.json; do curl -fsSL -o "$stage/$f" "$API/$V/$f"; done
  ( cd "$stage" && npm ci --ignore-scripts --omit=dev --include=optional --no-fund --no-audit --loglevel=error --progress=false )
  smoke "$stage" || { echo "pi-pin: smoke test failed for $V" >&2; exit 1; }
  mv "$stage" "$ROOT/releases/$V"; trap - EXIT
fi
smoke "$ROOT/releases/$V" || { echo "pi-pin: releases/$V does not run as $V" >&2; exit 1; }
printf '%s\n' "$V" > "$ROOT/current-version.tmp.$$" && mv "$ROOT/current-version.tmp.$$" "$ROOT/current-version"
echo "pi-pin: pi $V active (was ${cur:-none}; rollback: echo $cur > $ROOT/current-version)"
