#!/usr/bin/env bash
# Copy settings changed through pi itself back into this repo (desktop), then review with `git diff` and commit
# (Conventional Commits). install.sh is the other direction.
#   config/   settings.json (minus pi's changelog state, guard.projects approvals and local-path packages such as
#             this repo), models.json.template (address + key command replaced by placeholders), web-search.json,
#             pi-prefix-cache-compaction.json. config/AGENTS.md is the source itself (linked from ~/.pi/agent).
#   desktop/  desktop-only snapshot: llm-serve tiers, ~/bin wrappers, systemd user units, scheduler/bridge scripts,
#             interactive-shell.json.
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
s.get("guard", {}).pop("projects", None)
local = lambda p: isinstance(p, str) and not p.startswith(("npm:", "git:", "github:", "http:", "https:", "ssh:"))
s["packages"] = [p for p in s.get("packages", []) if not local(p)]   # install.sh adds this repo's path per machine
with open(f"{out}/settings.json", "w") as f:
    json.dump(s, f, indent=2); f.write("\n")
m = json.load(open(f"{agent}/models.json"))
for name, p in m["providers"].items():
    if name.startswith("local-"):        # remote-* keep their fixed OpenRouter URL + key-file command
        p["baseUrl"] = "__BASE_URL__"; p["apiKey"] = "__API_KEY_COMMAND__"
with open(f"{out}/models.json.template", "w") as f:
    json.dump(m, f, indent=2); f.write("\n")
PY
for f in web-search.json pi-prefix-cache-compaction.json; do [ -e "$AGENT/$f" ] && cp "$AGENT/$f" "$HERE/config/$f"; done

# ---- desktop/ ---------------------------------------------------------------------------------------------------
D=$HERE/desktop
# only the copied subfolders: desktop/*.md are documents kept in the repo itself
rm -rf "$D"/{llm-serve,bin,systemd,bridge,pi}; mkdir -p "$D"/{llm-serve,bin,systemd,bridge,pi}
cp "$LLM"/tabby-*.yml "$LLM"/sampling-*.yml "$D/llm-serve/"
for f in "$HOME"/bin/llm-serve*.sh "$HOME"/bin/llm-serve-plan.py "$HOME"/bin/pi-local "$HOME"/bin/claude-local "$HOME"/bin/claude-remote; do
  [ -e "$f" ] && cp "$f" "$D/bin/"
done
# ~/bin/pi-agent and pi-child are links into this repo (tools/pi-agent), made by install.sh
for f in llm-serve@.service; do   # searxng/crawl4ai: services/ is their source (linked, not copied)
  [ -e "$HOME/.config/systemd/user/$f" ] && cp "$HOME/.config/systemd/user/$f" "$D/systemd/"
done
for f in sched_proxy.py anthropic_bridge.py warm_tails.py requirements.lock; do
  [ -e "$HOME/models/bridge/$f" ] && cp "$HOME/models/bridge/$f" "$D/bridge/"
done
[ -e "$AGENT/interactive-shell.json" ] && cp "$AGENT/interactive-shell.json" "$D/pi/"

# ---- secret scan ------------------------------------------------------------------------------------------------
"$HERE/tools/secret-scan.sh" "$HERE"

echo "synced from $AGENT and the desktop"; git -C "$HERE" status --short 2>/dev/null || true
