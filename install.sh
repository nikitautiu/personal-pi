#!/usr/bin/env bash
# Set up pi on another Linux machine to use the Qwen3.8-27B TabbyAPI server on the desktop.
#
#   ./install.sh [--host 192.168.10.238] [--port 8183] [--yes]
#
# Steps:
#   1. installs pi (curl https://pi.dev/install.sh | sh) if it is not on PATH (asks first unless --yes)
#   2. asks for the TabbyAPI api_key (or reads $LLM_API_KEY) and stores it in
#      ~/.config/pi-local-llm/api_key (mode 600) - the key is never part of this bundle
#   3. backs up any existing ~/.pi/agent/{settings.json,models.json,AGENTS.md,extensions/pi-plan,extensions/subagent}
#   4. installs settings.json (package list), models.json (pointing at the desktop) and the
#      patched pi-plan extension (extensions/pi-plan, see its LOCAL-PATCH.md)
#   5. installs the packages (pi update --extensions) and tests the connection to the server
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

# 3. backups
mkdir -p "$AGENT/extensions"
for f in settings.json models.json AGENTS.md extensions/pi-plan extensions/subagent; do
  if [ -e "$AGENT/$f" ]; then
    mv "$AGENT/$f" "$AGENT/$f.bak-$STAMP"
    echo "backed up $AGENT/$f -> $f.bak-$STAMP"
  fi
done

# 4. config
cp "$HERE/config/settings.json" "$AGENT/settings.json"
sed -e "s|__BASE_URL__|$BASE_URL|g" -e "s|__KEY_FILE__|$KEYFILE|g" \
  "$HERE/config/models.json.template" > "$AGENT/models.json"
chmod 600 "$AGENT/settings.json" "$AGENT/models.json"
cp -r "$HERE/config/extensions/pi-plan" "$AGENT/extensions/pi-plan"
cp -r "$HERE/config/extensions/subagent" "$AGENT/extensions/subagent"   # pi-subagents: max 2 parallel, fresh context
cp "$HERE/config/AGENTS.md" "$AGENT/AGENTS.md"                          # local-model rules, loaded by every pi session
echo "installed config into $AGENT (server: $BASE_URL)"

# 5. packages + connection test
echo "installing packages (pi update --extensions)..."
pi update --extensions </dev/null || echo "warning: 'pi update' failed; packages will install on first start" >&2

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
  pi                                   # default model
  pi --model local-256k/qwen3.8-27b    # Swift 1.5 or heretic-ara, whichever tier the desktop serves
EOF
