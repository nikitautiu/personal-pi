#!/usr/bin/env bash
# The one way back from a machine into this repo (docs/spec.md, "Principles"): settings changed in pi's own UI
# (/settings, pi-guard "always allow", ...) go from ~/.pi/agent/settings.json into config/settings.json. Review with
# `git diff`, then commit (Conventional Commits). Everything else flows repo -> machine only (install.sh renders it).
# Left out because it belongs to this machine: pi's changelog state, guard.projects (per-project approvals),
# guard.autoProjects, defaultProvider/defaultModel (an install input), local-path packages (this repo, added per
# machine by install.sh). Ends with a secret scan.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}

python3 -I - "$AGENT/settings.json" "$HERE/config/settings.json" <<'PY'
import json, sys
live, repo = sys.argv[1:3]
s = json.load(open(live))
for k in ("extensionChangelogVersions", "lastChangelogVersion", "defaultProvider", "defaultModel"):
    s.pop(k, None)
for k in ("projects", "autoProjects"):
    s.get("guard", {}).pop(k, None)
local = lambda p: isinstance(p, str) and not p.startswith(("npm:", "git:", "github:", "http:", "https:", "ssh:"))
s["packages"] = [p for p in s.get("packages", []) if not local(p)]
with open(repo, "w") as f:
    json.dump(s, f, indent=2); f.write("\n")
PY
"$HERE/tools/secret-scan.sh" "$HERE"
git -C "$HERE" --no-pager diff --stat -- config/settings.json
