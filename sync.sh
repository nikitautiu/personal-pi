#!/usr/bin/env bash
# Copy the current local pi setup (~/.pi/agent) into this repo, then review with `git diff`.
# Takes settings.json (minus machine-local state) and extensions/; models.json stays a
# template with __BASE_URL__ / __KEY_FILE__ placeholders, and no API key is ever copied.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}
python3 -I - "$AGENT" "$HERE/config" <<'PY'
import json, sys
agent, out = sys.argv[1], sys.argv[2]
s = json.load(open(f"{agent}/settings.json"))
for k in ("extensionChangelogVersions", "lastChangelogVersion"):
    s.pop(k, None)
with open(f"{out}/settings.json", "w") as f:
    json.dump(s, f, indent=2); f.write("\n")
m = json.load(open(f"{agent}/models.json"))
for p in m["providers"].values():
    p["baseUrl"] = "__BASE_URL__"; p["apiKey"] = "!cat __KEY_FILE__"
with open(f"{out}/models.json.template", "w") as f:
    json.dump(m, f, indent=2); f.write("\n")
PY
rm -rf "$HERE/config/extensions"; mkdir -p "$HERE/config/extensions"
cp -r "$AGENT/extensions/." "$HERE/config/extensions/"
find "$HERE/config/extensions" -name '*.orig' -delete
# global pi instructions (on the desktop a symlink to ~/.config/llm-serve/local-agent-rules.md): copy the content
cp -L "$AGENT/AGENTS.md" "$HERE/config/AGENTS.md"
echo "synced from $AGENT"; git -C "$HERE" status --short 2>/dev/null || true
