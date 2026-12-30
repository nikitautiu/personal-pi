#!/usr/bin/env bash
# Install pi with this repo's harness and settings on any machine (docs/spec.md, "pi installer"). Rerun after
# `git pull`. Installs only pi: the LLM server and the web services have their own installers (hosts/*/install.sh).
#
#   ./install.sh [--config FILE] [options] [--yes]    render the config for this machine and apply it
#   ./install.sh [--config FILE] [options] --check    render, compare with this machine, change nothing (exit 1 = drift)
#
# Inputs (flag / environment variable / line in the --config file; precedence in that order, then the default):
#   --tabby-url URL            TABBY_URL            a Tabby endpoint, e.g. http://127.0.0.1:8183/v1    (none)
#   --tabby-key-file F         TABBY_KEY_FILE       bare key or Tabby's api_tokens.yml        (~/.config/pi/tabby.key)
#   --openrouter-key-file F    OPENROUTER_KEY_FILE  OpenRouter models when it exists     (~/.config/pi/openrouter.key)
#   --opencode-key-file F      OPENCODE_KEY_FILE    OpenCode Go models when it exists    (~/.config/pi/opencode.key)
#   --featherless-key-file F   FEATHERLESS_KEY_FILE Featherless models when it exists    (~/.config/pi/featherless.key)
#   --web-search-url URL       WEB_SEARCH_URL       SearXNG, e.g. http://127.0.0.1:18731        (none: Exa)
#   --crawl4ai-url URL         CRAWL4AI_URL         Crawl4AI, e.g. http://127.0.0.1:11235      (none: plain fetch)
#   --crawl4ai-token-file F    CRAWL4AI_TOKEN_FILE  bare token or Crawl4AI's env file    (~/.config/pi/crawl4ai.token)
#   --default-model PRESET     DEFAULT_MODEL        local | deepseek | deepseek-1214 | deepseek-1017 | glm | glm-flash | kimi | mistral-flash | mistral-nano | deepseek-go | deepseek-go-fast | deepseek-go-pro | glm-go | glm-go-flash | kimi-go | kimi-go-fast | kimi-go-flash
# An empty value turns an input off (TABBY_URL= ./install.sh --config machines/desktop.env: no Tabby).
# machines/*.env are example config files; host-role keys in them (WEB_*, LLM_*) are for hosts/*/install.sh.
# Other options: --discard-approvals (replace pi-guard approvals saved on this machine that are not in the repo),
#   --yes (no questions), -h.
#
# What it does: installs pi if missing and switches to config/pi-version (tools/pi-pin.sh); renders settings.json
# (this repo as the first package; pi's own state, per-project approvals and auto mode kept), models.json (providers
# for the given endpoints, key commands via tools/keyfile), web-search.json, keybindings and
# prefix-cache config (tools/render-config.py); backs up what it replaces (~/.pi/agent/backup-<time>, last 5 kept);
# links ~/.pi/agent/AGENTS.md -> config/AGENTS.md and pi-personal into ~/.local/bin; installs
# the pinned packages and applies npm-patches/; tests the endpoints. No key is ever written into this repo.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}
BIN=$HOME/.local/bin
INPUTS="TABBY_URL TABBY_KEY_FILE OPENROUTER_KEY_FILE OPENCODE_KEY_FILE FEATHERLESS_KEY_FILE WEB_SEARCH_URL CRAWL4AI_URL CRAWL4AI_TOKEN_FILE DEFAULT_MODEL"
HOST_KEYS="WEB_LISTEN SEARXNG_IDLE CRAWL4AI_IDLE LLM_LISTEN"   # read by hosts/*/install.sh, ignored here
declare -A DEFAULT=([TABBY_KEY_FILE]="~/.config/pi/tabby.key" [OPENROUTER_KEY_FILE]="~/.config/pi/openrouter.key"
                    [OPENCODE_KEY_FILE]="~/.config/pi/opencode.key" [FEATHERLESS_KEY_FILE]="~/.config/pi/featherless.key"
                    [CRAWL4AI_TOKEN_FILE]="~/.config/pi/crawl4ai.token")
declare -A FLAG=() FILE=()
CONFIG=""; YES=0; CHECK=0; DISCARD=0
while [ $# -gt 0 ]; do
  case $1 in
    --config) CONFIG=$2; shift 2 ;;
    --tabby-url|--tabby-key-file|--openrouter-key-file|--opencode-key-file|--featherless-key-file|--web-search-url|--crawl4ai-url|--crawl4ai-token-file|--default-model)
      [ $# -ge 2 ] || { echo "$1 needs a value" >&2; exit 2; }
      k=${1#--}; k=${k//-/_}; FLAG[${k^^}]=$2; shift 2 ;;
    --check) CHECK=1; YES=1; shift ;;
    --discard-approvals) DISCARD=1; shift ;;
    --yes|-y) YES=1; shift ;;
    -h|--help) sed -n '2,28p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1 (see --help)" >&2; exit 2 ;;
  esac
done
if [ -n "$CONFIG" ]; then
  [ -f "$CONFIG" ] || { echo "no config file $CONFIG" >&2; exit 2; }
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%%[[:space:]]#*}; [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    [[ $line =~ ^([A-Z0-9_]+)=(.*)$ ]] || { echo "$CONFIG: not KEY=value: $line" >&2; exit 2; }
    k=${BASH_REMATCH[1]}; v=${BASH_REMATCH[2]}; v=${v#\"}; v=${v%\"}
    case " $INPUTS " in *" $k "*) FILE[$k]=$v ;; *) case " $HOST_KEYS " in *" $k "*) ;; *)
      echo "$CONFIG: unknown key $k (inputs: $INPUTS)" >&2; exit 2 ;; esac ;; esac
  done < "$CONFIG"
fi
for k in $INPUTS; do   # flags > environment > config file > default
  if [ -n "${FLAG[$k]+x}" ]; then v=${FLAG[$k]}
  elif [ -n "${!k+x}" ]; then v=${!k}
  elif [ -n "${FILE[$k]+x}" ]; then v=${FILE[$k]}
  else v=${DEFAULT[$k]:-}; fi
  export "$k=$v"
done
REPO_REF=$HERE; case $HERE in "$HOME"/*) REPO_REF="~/${HERE#"$HOME"/}" ;; esac
export PI_AGENT_DIR=$AGENT REPO_REF
confirm() { [ "$YES" = 1 ] && return 0; read -r -p "$1 [y/N] " a; [[ $a =~ ^[Yy] ]]; }
echo "tabby: ${TABBY_URL:-none}; openrouter key: $OPENROUTER_KEY_FILE; opencode key: $OPENCODE_KEY_FILE; featherless key: $FEATHERLESS_KEY_FILE; web search: ${WEB_SEARCH_URL:-none (Exa)}; crawl4ai: ${CRAWL4AI_URL:-none}"

# 1. pi, at the pinned version
export PATH=$BIN:$PATH
DRIFT=0
if ! command -v pi >/dev/null 2>&1; then
  [ "$CHECK" = 1 ] && { echo "DRIFT: pi is not installed"; exit 1; }
  confirm "pi is not installed. Install it now (curl -fsSL https://pi.dev/install.sh | sh)?" || { echo "pi is required" >&2; exit 1; }
  curl -fsSL https://pi.dev/install.sh | sh
  command -v pi >/dev/null || { echo "pi still not on PATH; open a new shell and rerun" >&2; exit 1; }
fi
PIN=$(tr -d ' \n' < "$HERE/config/pi-version")
if [ "$(pi --version)" != "$PIN" ]; then
  if [ "$CHECK" = 1 ]; then echo "DRIFT: pi $(pi --version) != pinned $PIN"; DRIFT=1
  elif confirm "pi $(pi --version) is installed; this repo is tested on $PIN. Switch to $PIN (tools/pi-pin.sh)?"; then
    "$HERE/tools/pi-pin.sh" "$PIN" || echo "warning: could not switch to pi $PIN" >&2
  else echo "warning: pi $(pi --version) != tested $PIN (config/pi-version)" >&2; fi
fi
echo "pi $(pi --version)"

# 2. render (check: into a temp dir, or PI_INSTALL_OUT for tests)
if [ "$CHECK" = 1 ] && [ -n "${PI_INSTALL_OUT:-}" ]; then OUT=$PI_INSTALL_OUT
else OUT=$(mktemp -d); trap 'rm -rf "$OUT"' EXIT; fi
"$HERE/tools/render-config.py" render "$OUT"

# 3. approvals saved through pi-guard on this machine must not be lost
if ! APPROVALS=$("$HERE/tools/render-config.py" approvals); then
  if [ "$CHECK" = 1 ]; then echo "DRIFT: pi-guard approvals saved here are not in the repo:"; echo "$APPROVALS"; DRIFT=1
  elif [ "$DISCARD" = 1 ]; then echo "discarding pi-guard approvals saved here:"; echo "$APPROVALS"
  else
    echo "pi-guard approvals saved on this machine are not in the repo:"; echo "$APPROVALS"
    echo "Run ./sync.sh and commit them first (or rerun with --discard-approvals)." >&2; exit 1
  fi
fi

link_ok() { [ "$(readlink "$1" 2>/dev/null)" = "$2" ]; }
LINKS=("$AGENT/AGENTS.md=$HERE/config/AGENTS.md" "$BIN/pi-personal=$HERE/tools/pi-personal")
packages_off_pin() {   # every package is pinned (npm:name@x.y.z); print the ones missing or at another version
  python3 -I - "$AGENT" "$OUT/settings.json" <<'PY'
import json, os, re, sys
agent, settings = sys.argv[1:3]
for p in json.load(open(settings)).get("packages", []):
    if isinstance(p, str) and p.startswith("npm:"):
        name = re.sub(r"(?<=.)@[^/@]*$", "", p[4:]); pin = p[5 + len(name):]
        f = f"{agent}/npm/node_modules/{name}/package.json"
        if not os.path.exists(f) or json.load(open(f)).get("version") != pin: print(p)
PY
}

if [ "$CHECK" = 1 ]; then
  "$HERE/tools/render-config.py" compare "$OUT" || DRIFT=1
  for l in "${LINKS[@]}"; do link_ok "${l%%=*}" "${l#*=}" || { echo "DRIFT: ${l%%=*} is not a link to ${l#*=}"; DRIFT=1; }; done
  for src in $(packages_off_pin); do echo "DRIFT: package $src missing or not at its pin"; DRIFT=1; done
  for d in "$HERE"/npm-patches/*/; do
    r=$(PI_NPM_DIR="$AGENT/npm/node_modules" "$d/apply.sh" 2>&1 | tail -1 || true)
    case $r in OK:*) ;; *) echo "DRIFT: $(basename "$d"): $r"; DRIFT=1 ;; esac
  done
  [ "$DRIFT" = 0 ] && echo "check: no drift (pi $(pi --version))"
  exit "$DRIFT"
fi

# 4. apply: backup, config files, links
mkdir -p "$AGENT/.pi-config" "$BIN"
BK=$AGENT/backup-$(date +%Y%m%dT%H%M%S); mkdir -p "$BK"
for f in "$OUT"/*.json AGENTS.md; do
  f=$(basename "$f"); [ -e "$AGENT/$f" ] || [ -L "$AGENT/$f" ] && cp -P "$AGENT/$f" "$BK/" || true
done
ls -d "$AGENT"/backup-* 2>/dev/null | sort | head -n -5 | xargs -r rm -rf
cp -p "$OUT"/*.json "$AGENT/"
cp -p "$OUT/settings.json" "$AGENT/.pi-config/rendered-settings.json"
for l in "${LINKS[@]}"; do ln -sfn "${l#*=}" "${l%%=*}"; done
[ -s "$AGENT/harness-tag" ] || python3 -I -c "import secrets,string;print(''.join(secrets.choice(string.digits+string.ascii_lowercase) for _ in range(4)))" > "$AGENT/harness-tag"
[ -d "$HERE/.git" ] && git -C "$HERE" config core.hooksPath .githooks
echo "config: written (backup $BK)"

# 5. packages at their pins (pi install one by one: pi update skips pinned versions), then the npm patches
MISSING=$(packages_off_pin)
if [ -n "$MISSING" ]; then
  echo "installing packages (missing or not at their pin): $(echo $MISSING)"
  for src in $MISSING; do pi install "$src" </dev/null >/dev/null || echo "warning: pi install $src failed" >&2; done
else
  echo "packages: all at their pins (to move one: change its pin in config/settings.json, rerun)"
fi
for d in "$HERE"/npm-patches/*/; do
  PI_NPM_DIR="$AGENT/npm/node_modules" "$d/apply.sh" --apply || echo "warning: $(basename "$d") patches not applied" >&2
done

# 6. endpoints
key() { "$HERE/tools/keyfile" "${1/#\~/$HOME}" ${2:-} 2>/dev/null; }
if [ -n "$TABBY_URL" ]; then
  if printf "Authorization: Bearer %s\n" "$(key "$TABBY_KEY_FILE" api_key)" | curl -fsS -m 5 -H @- "$TABBY_URL/models" >/dev/null 2>&1
  then echo "OK: Tabby reachable at $TABBY_URL, key accepted"
  else echo "note: Tabby not reachable at $TABBY_URL with that key (server stopped? start it on its machine: systemctl --user start llm-serve@<spec>)"; fi
fi
if [ -s "${OPENROUTER_KEY_FILE/#\~/$HOME}" ]; then
  if printf "Authorization: Bearer %s\n" "$(key "$OPENROUTER_KEY_FILE")" | curl -fsS -m 10 -H @- https://openrouter.ai/api/v1/key >/dev/null 2>&1
  then echo "OK: OpenRouter key accepted"
  else echo "WARNING: OpenRouter did not accept $OPENROUTER_KEY_FILE (or is unreachable)" >&2; fi
fi
if [ -s "${OPENCODE_KEY_FILE/#\~/$HOME}" ]; then
  if printf "Authorization: Bearer %s\n" "$(key "$OPENCODE_KEY_FILE")" | curl -fsS -m 10 -H @- https://opencode.ai/inference/go/v1/models >/dev/null 2>&1
  then echo "OK: OpenCode Go key accepted"
  else echo "WARNING: OpenCode Go did not accept $OPENCODE_KEY_FILE (or is unreachable)" >&2; fi
fi
if [ -s "${FEATHERLESS_KEY_FILE/#\~/$HOME}" ]; then
  if printf "Authorization: Bearer %s\n" "$(key "$FEATHERLESS_KEY_FILE")" | curl -fsS -m 10 -H @- https://api.featherless.ai/v1/models >/dev/null 2>&1
  then echo "OK: Featherless key accepted"
  else echo "WARNING: Featherless did not accept $FEATHERLESS_KEY_FILE (or is unreachable)" >&2; fi
fi
cat <<EOF

Done. Start pi with: pi-personal   (default model from settings; /model or Ctrl+P switches)
Update: git -C $REPO_REF pull && $REPO_REF/install.sh ${CONFIG:+--config $CONFIG}
EOF
