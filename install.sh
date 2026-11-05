#!/usr/bin/env bash
# Install the 2026-11-05 overnight tweaks (pi config + local extensions + rules) in one go, so the system
# prompt / tool list changes once. Backups -> ~/.config/llm-serve/old-2026-11-05/overnight2/ ; undo: rollback.sh
set -euo pipefail
A=$HOME/.pi/agent; C=$HOME/.config/llm-serve; X=$HOME/models/pi-ext
BK=$C/old-2026-11-05/overnight2
if [ -e "$BK/.installed" ]; then echo "already installed (rollback.sh first)"; exit 1; fi
mkdir -p "$BK"
cp -a "$A/settings.json" "$A/models.json" "$A/interactive-shell.json" "$BK/"
cp -a "$C/local-agent-rules.md" "$BK/"
cp -a "$HOME/bin/pi-local" "$HOME/bin/claude-local" "$BK/"
[ -e "$A/web-search.json" ] && cp -a "$A/web-search.json" "$BK/" || true

# 1. web: cap inline content (default 30K chars), no images/video frames, no source_check tool
cat > "$A/web-search.json" <<'EOF'
{
  "maxInlineContentChars": 6000,
  "image": { "enabled": false },
  "tools": { "sourceCheck": { "enabled": false } },
  "searxngBaseUrl": "http://127.0.0.1:8888"
}
EOF

# 2. settings.json + models.json
python3 -I - "$A" <<'EOF'
import json, sys, copy
from pathlib import Path
A = Path(sys.argv[1])
s = json.loads((A/"settings.json").read_text())
s["shellCommandPrefix"] = "export NO_COLOR=1 TQDM_DISABLE=1 PIP_PROGRESS_BAR=off PAGER=cat GIT_PAGER=cat"
s["showCacheMissNotices"] = True                     # UI-only: see re-reads / compaction cost (0 prompt tokens)
if "guard" not in s:                                  # pi-guard permission rules (pi-guard/local/README.md)
    s["guard"] = json.loads((A.parent.parent/"models/pi-ext/pi-guard/local/guard-config.json").read_text())
mo = s.setdefault("compaction", {}).setdefault("modelOverrides", {})
for k in ("local-152k/qwen3.8-27b", "local-180k/qwen3.8-27b"):
    mo.pop(k, None)                                   # retired tiers
mo["local-128k-nothink/qwen3.8-27b"] = dict(mo.get("local-128k/qwen3.8-27b", {"reserveTokens": 31072}))
(A/"settings.json").write_text(json.dumps(s, indent=2) + "\n")
m = json.loads((A/"models.json").read_text())
P = m["providers"]
for k in ("local-152k", "local-180k"):
    P.pop(k, None)
for k in ("local-192k", "local-256k"):              # card's agent setting; reserve on these windows has room
    if k in P:
        P[k]["models"][0]["maxTokens"] = 32768
nt = copy.deepcopy(P["local-128k"])                   # A/B only: drop old turns' thinking from the prompt
nt["name"] = "Local TabbyAPI 128k, preserve_thinking off (A/B)"
nt["compat"]["chatTemplateKwargs"]["preserve_thinking"] = False
nt["models"][0]["name"] = "Local Qwen3.8 128k (preserve_thinking false, trial)"
P["local-128k-nothink"] = nt
(A/"models.json").write_text(json.dumps(m, indent=2) + "\n")
EOF

# 3. extensions: ONE link to this package; package.json "pi.extensions" sets the load order (pi doesn't sort dirs).
#    Old per-extension links (pre-2026-11-05 layout) are removed. harness-tag: install-wide note tag, created once.
for l in "$A"/extensions/*; do [ -L "$l" ] && case "$(readlink "$l")" in "$X"/*) rm "$l";; esac; done
ln -sfn "$X" "$A/extensions/pi-ext"
# skills: pi loads them from ~/.pi/agent/skills (follows links), not from extension packages
mkdir -p "$A/skills"; for d in "$X"/skills/*/; do ln -sfn "${d%/}" "$A/skills/$(basename "$d")"; done
[ -s "$A/harness-tag" ] || python3 -I -c "import secrets,string;print(''.join(secrets.choice(string.digits+string.ascii_lowercase) for _ in range(4)))" > "$A/harness-tag"

# 3b. local patches of npm packages (pi reinstalls them from npm without our changes)
for d in "$X"/npm-patches/*/; do PI_NPM_DIR="$A/npm/node_modules" "$d/apply.sh" --apply || echo "WARN: $(basename "$d") patches not applied"; done

# 4. rules (AGENTS.md is a symlink to this file; claude-local appends it too)
cp "$X/local-agent-rules.final.md" "$C/local-agent-rules.md"

touch "$BK/.installed"
echo "installed; extensions (load order): $(python3 -I -c "import json;print(' '.join(e.split('/')[1] for e in json.load(open('$X/package.json'))['pi']['extensions']))")"
