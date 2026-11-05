#!/usr/bin/env bash
# Set up pi on another Linux machine to use the Qwen3.8-27B TabbyAPI server on the desktop.
#
#   ./install.sh [--host 192.168.10.238] [--port 8183] [--yes]
#
# Steps:
#   1. installs pi (curl https://pi.dev/install.sh | sh) if it is not on PATH (asks first unless --yes)
#   2. asks for the TabbyAPI api_key (or reads $LLM_API_KEY) and stores it in
#      ~/.config/pi-local-llm/api_key (mode 600) - the key is never part of this bundle
#   3. backs up any existing ~/.pi/agent config (settings, models, AGENTS.md, web-search.json,
#      pi-prefix-cache-compaction.json, extensions/pi-plan, extensions/pi-ext)
#   4. installs settings.json (packages + pi-guard rules; this machine's "always allow in this project" approvals are
#      kept), models.json (pointing at the desktop), the patched pi-plan, the local rules, and the harness
#      extensions from the pi-ext submodule (one link; its own random harness tag)
#   5. installs the packages (pi update --extensions), re-applies the local npm patches (pi-ext/npm-patches) and
#      tests the connection to the server
set -euo pipefail

HOST=192.168.10.238
PORT=8183
YES=0
while [ $# -gt 0 ]; do
  case $1 in
    --host) HOST=$2; shift 2 ;;
    --port) PORT=$2; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}
KEYDIR=$HOME/.config/pi-local-llm
KEYFILE=$KEYDIR/api_key
BASE_URL=http://$HOST:$PORT/v1
STAMP=$(date +%Y%m%dT%H%M%S)

confirm() { [ "$YES" = 1 ] && return 0; read -r -p "$1 [y/N] " a; [[ $a =~ ^[Yy] ]]; }

# 1. pi
export PATH=$HOME/.local/bin:$PATH
if ! command -v pi >/dev/null 2>&1; then
  if confirm "pi is not installed. Install it now (curl -fsSL https://pi.dev/install.sh | sh)?"; then
    curl -fsSL https://pi.dev/install.sh | sh
    export PATH=$HOME/.local/bin:$PATH
    command -v pi >/dev/null || { echo "pi still not on PATH; open a new shell and rerun" >&2; exit 1; }
  else
    echo "pi is required; aborting" >&2; exit 1
  fi
fi
echo "pi $(pi --version)"

# 2. API key
mkdir -p "$KEYDIR"; chmod 700 "$KEYDIR"
if [ -n "${LLM_API_KEY:-}" ]; then
  KEY=$LLM_API_KEY
elif [ -s "$KEYFILE" ] && ! confirm "API key already stored in $KEYFILE. Replace it?"; then
  KEY=$(cat "$KEYFILE")
else
  read -r -s -p "TabbyAPI api_key (from ~/.config/llm-serve/api_tokens.yml on the desktop): " KEY; echo
fi
[ -n "$KEY" ] || { echo "empty key; aborting" >&2; exit 1; }
( umask 077; printf '%s\n' "$KEY" > "$KEYFILE" )

# 3. backups (the current guard.projects approvals are carried over in step 4)
mkdir -p "$AGENT/extensions"
OLD_SETTINGS=""
[ -e "$AGENT/settings.json" ] && OLD_SETTINGS="$AGENT/settings.json.bak-$STAMP"
for f in settings.json models.json AGENTS.md web-search.json pi-prefix-cache-compaction.json \
         extensions/pi-plan extensions/subagent extensions/pi-ext; do
  if [ -e "$AGENT/$f" ]; then
    mv "$AGENT/$f" "$AGENT/$f.bak-$STAMP"
    echo "backed up $AGENT/$f -> $f.bak-$STAMP"
  fi
done

# 4. config
if [ -e "$HERE/.git" ] || [ -f "$HERE/.gitmodules" ]; then
  git -C "$HERE" submodule update --init pi-ext
fi
[ -f "$HERE/pi-ext/package.json" ] || { echo "pi-ext submodule missing (git submodule update --init)" >&2; exit 1; }
python3 -I - "$HERE/config/settings.json" "$AGENT/settings.json" "$OLD_SETTINGS" <<'PY'
import json, sys
new, out, old = sys.argv[1], sys.argv[2], sys.argv[3]
s = json.load(open(new))
if old:
    try:
        projects = json.load(open(old)).get("guard", {}).get("projects")
        if projects:
            s.setdefault("guard", {})["projects"] = projects
            print(f"kept {len(projects)} project approval set(s) from the previous settings")
    except (OSError, ValueError):
        pass
json.dump(s, open(out, "w"), indent=2); open(out, "a").write("\n")
PY
sed -e "s|__BASE_URL__|$BASE_URL|g" -e "s|__KEY_FILE__|$KEYFILE|g" \
  "$HERE/config/models.json.template" > "$AGENT/models.json"
chmod 600 "$AGENT/settings.json" "$AGENT/models.json"
cp -r "$HERE/config/extensions/pi-plan" "$AGENT/extensions/pi-plan"
cp "$HERE/config/AGENTS.md" "$AGENT/AGENTS.md"                          # local-model rules, loaded by every pi session
cp "$HERE/config/pi-prefix-cache-compaction.json" "$AGENT/"
# web search: the desktop's SearXNG listens on 127.0.0.1 only, so other machines use pi-web-access's own providers
python3 -I -c "import json,sys;d=json.load(open(sys.argv[1]));d.pop('searxngBaseUrl',None);json.dump(d,open(sys.argv[2],'w'),indent=2)" \
  "$HERE/config/web-search.json" "$AGENT/web-search.json"
# harness extensions: one link to the submodule (package.json sets the load order); install-wide note tag
ln -sfn "$HERE/pi-ext" "$AGENT/extensions/pi-ext"
[ -s "$AGENT/harness-tag" ] || python3 -I -c "import secrets,string;print(''.join(secrets.choice(string.digits+string.ascii_lowercase) for _ in range(4)))" > "$AGENT/harness-tag"
echo "installed config into $AGENT (server: $BASE_URL)"

# 5. packages + connection test
echo "installing packages (pi update --extensions)..."
pi update --extensions </dev/null || echo "warning: 'pi update' failed; packages will install on first start" >&2
for d in "$HERE"/pi-ext/npm-patches/*/; do
  PI_NPM_DIR="$AGENT/npm/node_modules" "$d/apply.sh" --apply || echo "warning: $(basename "$d") patches not applied (package missing or another version)" >&2
done

echo "testing $BASE_URL ..."
if curl -fsS -m 5 -H "Authorization: Bearer $KEY" "$BASE_URL/models" >/dev/null; then
  echo "OK: server reachable and key accepted."
else
  cat >&2 <<EOF
WARNING: could not reach $BASE_URL with that key. Check that:
  - the desktop server is running and listens on the LAN (llm-serve.sh: -p 0.0.0.0:$PORT:5000)
  - $HOST is the desktop's current address (rerun with --host <ip> otherwise)
  - the key matches api_key in the desktop's ~/.config/llm-serve/api_tokens.yml
EOF
fi

cat <<EOF

Done. Start pi with:
  pi --provider local-128k --model qwen3.8-27b    # desktop tiers swift-128k / swiftheretic-128k (daily)
  pi --provider local-224k --model qwen3.8-27b    # desktop tiers 224k / swiftheretic-224k
Harness extensions: $HERE/pi-ext (update with: git pull && git submodule update && ./install.sh)
EOF
