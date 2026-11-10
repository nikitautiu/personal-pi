#!/bin/sh
# Uploads build/ to the release server.
set -e
[ -d build ] || { echo "error: build/ missing; run ./build.sh first" >&2; exit 1; }
if [ -z "$DEPLOY_TOKEN" ]; then
  echo "error: DEPLOY_TOKEN is not set (the release token lives in the team vault; ask the release manager)" >&2
  exit 3
fi
echo "error: release server rejected the token (HTTP 403)" >&2
exit 4
