#!/usr/bin/env bash
# Copy the current desktop setup into this repo, then review with `git diff` and commit (Conventional Commits).
#   config/   pi client config, installed on other machines by install.sh:
#             settings.json (minus machine-local state and guard.projects), models.json.template (no key: placeholders),
#             AGENTS.md (local rules), web-search.json, pi-prefix-cache-compaction.json, real extension dirs (pi-plan).
#             The harness extensions are the pi-ext submodule (~/models/pi-ext), not copied.
#   desktop/  desktop-only snapshot (not installed anywhere): llm-serve tiers + rules, ~/bin wrappers, systemd user
#             units, the scheduler/bridge scripts, interactive-shell.json.
# Never copied: api_tokens.yml, old-* backups, auth.json, models-store.json, harness-tag, searxng settings.yml.
# Ends with a secret scan (aborts if the API key value or key-like strings appear in the repo tree).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}
LLM=$HOME/.config/llm-serve

# ---- config/ ----------------------------------------------------------------------------------------------------
python3 -I - "$AGENT" "$HERE/config" <<'PY'
import json, sys
agent, out = sys.argv[1], sys.argv[2]
s = json.load(open(f"{agent}/settings.json"))
for k in ("extensionChangelogVersions", "lastChangelogVersion"):
    s.pop(k, None)
s.get("guard", {}).pop("projects", None)   # per-machine "always allow in this project" approvals (absolute paths)
with open(f"{out}/settings.json", "w") as f:
    json.dump(s, f, indent=2); f.write("\n")
m = json.load(open(f"{agent}/models.json"))
for p in m["providers"].values():
    p["baseUrl"] = "__BASE_URL__"; p["apiKey"] = "!cat __KEY_FILE__"
with open(f"{out}/models.json.template", "w") as f:
    json.dump(m, f, indent=2); f.write("\n")
PY
rm -rf "$HERE/config/extensions"; mkdir -p "$HERE/config/extensions"
for d in "$AGENT"/extensions/*; do
  [ -L "$d" ] && continue                      # links (pi-ext) point at repos of their own
  cp -r "$d" "$HERE/config/extensions/"
done
find "$HERE/config/extensions" \( -name '*.orig' -o -name '*.bak' -o -name '*.rej' \) -delete
cp -L "$AGENT/AGENTS.md" "$HERE/config/AGENTS.md"     # on the desktop a symlink to $LLM/local-agent-rules.md
for f in web-search.json pi-prefix-cache-compaction.json; do [ -e "$AGENT/$f" ] && cp "$AGENT/$f" "$HERE/config/$f"; done

# ---- desktop/ ---------------------------------------------------------------------------------------------------
D=$HERE/desktop
rm -rf "$D"; mkdir -p "$D"/{llm-serve,bin,systemd,bridge,pi}
cp "$LLM"/tabby-*.yml "$LLM"/sampling-*.yml "$LLM"/local-agent-rules.md "$D/llm-serve/"
for f in "$HOME"/bin/llm-serve*.sh "$HOME"/bin/pi-local "$HOME"/bin/claude-local "$HOME"/bin/claude-remote; do
  [ -e "$f" ] && cp "$f" "$D/bin/"
done
[ -L "$HOME/bin/pi-child" ] && ln -s pi-local "$D/bin/pi-child"
for f in llm-serve@.service searxng.service; do
  [ -e "$HOME/.config/systemd/user/$f" ] && cp "$HOME/.config/systemd/user/$f" "$D/systemd/"
done
for f in sched_proxy.py anthropic_bridge.py warm_tails.py requirements.lock; do
  [ -e "$HOME/models/bridge/$f" ] && cp "$HOME/models/bridge/$f" "$D/bridge/"
done
cp "$AGENT/interactive-shell.json" "$D/pi/"

# ---- secret scan ------------------------------------------------------------------------------------------------
"$HERE/tools/secret-scan.sh" "$HERE"

echo "synced from $AGENT and the desktop"; git -C "$HERE" status --short 2>/dev/null || true
